import { map } from 'rxjs/operators';

import { intervalToMs } from '../../datetime/rangeutil';
import { DataFrame, Field, FieldType } from '../../types/dataFrame';
import { DataTransformerInfo } from '../../types/transformations';

import { DataTransformerID } from './ids';

export interface AlignAndFillOptions {
  alignment?: 'observed' | 'fixed';
  interval?: string;
  method?: 'linear' | 'previous' | 'next' | 'zero';
  maxGap?: string;
  /** For linear fill, limit the age of the previous measurement instead of the full gap. */
  maxPreviousSampleAge?: string;
}

const defaults = {
  alignment: 'observed',
  interval: '1m',
  method: 'linear',
  maxGap: '5m',
} satisfies AlignAndFillOptions;

// Sparse series can have disjoint timestamps. Bound the output before allocating the aligned fields.
const MAX_CELLS = 2_000_000;

export function isValidFillDuration(value: string): boolean {
  if (!/^\d+(ms|[smhdw])$/.test(value)) {
    return false;
  }
  const ms = intervalToMs(value);
  return Number.isSafeInteger(ms) && ms > 0;
}

function duration(value: string): number {
  if (!isValidFillDuration(value)) {
    throw new Error('Align and fill time series: use a positive duration such as 30s or 5m.');
  }
  return intervalToMs(value);
}

function fill(
  values: Array<number | null>,
  times: number[],
  method: Required<AlignAndFillOptions>['method'],
  limit: number,
  byAge: boolean
) {
  // Only real observations can bound a gap. Reusing a filled value would extend the limit indefinitely.
  let left = -1;
  for (let right = 0; right <= times.length; right++) {
    if (right < times.length && values[right] === null) {
      continue;
    }
    for (let i = left + 1; i < right; i++) {
      if (method === 'previous') {
        if (left >= 0 && times[i] - times[left] <= limit) {
          values[i] = values[left];
        }
      } else if (method === 'next') {
        if (right < times.length && times[right] - times[i] <= limit) {
          values[i] = values[right];
        }
      } else if (left >= 0 && right < times.length) {
        const gap = times[right] - times[left];
        const age = times[i] - times[left];
        if ((byAge ? age : gap) > limit) {
          break;
        }
        const ratio = age / gap;
        values[i] = method === 'zero' ? 0 : values[left]! + ratio * (values[right]! - values[left]!);
      }
    }
    left = right;
  }
}

function alignAndFill(data: DataFrame[], options: AlignAndFillOptions): DataFrame[] {
  const method = options.method ?? defaults.method;
  const maxAge = method === 'linear' ? options.maxPreviousSampleAge : undefined;
  const limit = duration(maxAge ?? options.maxGap ?? defaults.maxGap);
  const interval = options.alignment === 'fixed' ? duration(options.interval ?? defaults.interval) : undefined;
  const clocks = new Map<DataFrame, Field<number>>();
  let columns = 0;
  for (const frame of data) {
    // A string column can distinguish different series in a long table. Do not interpolate across those rows.
    const time = frame.fields.filter((f) => f.type === FieldType.time);
    const numbers = frame.fields.filter((f) => f.type === FieldType.number);
    if (frame.length && time.length === 1 && numbers.length > 0 && numbers.length + 1 === frame.fields.length) {
      clocks.set(frame, time[0]);
      columns += numbers.length;
    }
  }
  if (!columns) {
    return data;
  }

  const ticks = new Set<number>();
  const maxRows = Math.floor(MAX_CELLS / columns);
  function checkSize(rows: number) {
    if (rows > maxRows) {
      throw new Error('Align and fill time series: too many values. Use fewer series or a larger interval.');
    }
  }

  let first = Infinity;
  let last = -Infinity;
  for (const clock of clocks.values()) {
    // A millisecond grid cannot distinguish two observations at the same time.
    if (clock.nanos?.some((v) => v !== 0)) {
      throw new Error('Align and fill time series does not support sub-millisecond timestamps.');
    }
    checkSize(clock.values.length);
    for (let i = 0; i < clock.values.length; i++) {
      const t = clock.values[i];
      if (!Number.isSafeInteger(t) || (i > 0 && t <= clock.values[i - 1])) {
        throw new Error('Align and fill time series requires unique timestamps in ascending order.');
      }
      ticks.add(t);
      checkSize(ticks.size);
      first = Math.min(first, t);
      last = Math.max(last, t);
    }
  }
  if (interval) {
    checkSize(Math.floor((last - first) / interval) + 1);
    for (let t = first + interval; t < last; t += interval) {
      ticks.add(t);
      checkSize(ticks.size);
    }
  }
  const times = Array.from(ticks).sort((a, b) => a - b);

  return data.map((frame) => {
    const clock = clocks.get(frame);
    if (!clock) {
      return frame;
    }
    const fields = frame.fields.map((field) => {
      if (field === clock) {
        return { ...clock, values: times, state: undefined, nanos: undefined };
      }
      const values = new Array<number | null>(times.length).fill(null);
      // Both arrays are sorted. Each observation has exactly one position on the grid.
      let row = 0;
      for (let i = 0; i < times.length; i++) {
        if (times[i] === clock.values[row]) {
          const value = field.values[row++];
          if (Number.isFinite(value)) {
            values[i] = value;
          }
        }
      }
      fill(values, times, method, limit, maxAge !== undefined);
      return { ...field, values, state: undefined };
    });
    return { ...frame, fields, length: times.length };
  });
}

export const alignAndFillTransformer = {
  id: DataTransformerID.alignAndFill,
  name: 'Align and fill time series',
  description: 'Align time series and fill missing values before calculations.',
  defaultOptions: defaults,
  operator: (options) => (source) => source.pipe(map((data) => alignAndFill(data, options))),
} satisfies DataTransformerInfo<AlignAndFillOptions>;
