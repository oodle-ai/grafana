import { uniq } from 'lodash';

import { DataFrame, FieldType, getValueFormat, Labels } from '@grafana/data';

import { quote } from './search';
import { SloSort } from './types';

export type SloState = 'Breached' | 'Warning' | 'No data' | 'OK';

const STATES: SloState[] = ['Breached', 'Warning', 'No data', 'OK'];

/** How an SLO, or one group of it, is in one window. All values are ratios. */
export interface SloStatus {
  window: string;
  current: number | null;
  target: number | null;
  /** The part of the error budget that is left. Below 0 when it is spent. */
  budgetLeft: number | null;
  /** The same as an amount, such as `120 events` or `4.5 min`. */
  budgetAmount?: string;
  state: SloState;
}

export interface SloGroup extends SloStatus {
  name: string;
}

export interface Slo {
  id: string;
  name: string;
  /** The primary window first, then the others from the shortest. */
  windows: SloStatus[];
  /** The groups have only the primary window. */
  groups: SloGroup[];
}

export interface SloQuery {
  refId: string;
  expr: string;
}

// The names that the recording rules of an SLO write. They are a contract
// with the Oodle API server (`sloContract.json` in its repository).
// The rules run each few minutes, and a run can be late. The default
// lookback of an instant query would then show a gap.
const LOOKBACK = '15m';

const last = (metric: string, matchers: string[]) => `last_over_time(${metric}{${matchers.join(', ')}}[${LOOKBACK}])`;

// One metric has all targets of an SLO. Only a target in one of the other
// windows has slo_window, and only a warning has slo_level. The series of the
// first target also has the name, the first window and the tags.
const FIRST_TARGET = ['slo_window=""', 'slo_level=""'];

// An SLO has the metrics oodle_slo_info, oodle_slo_warning and
// oodle_slo_window_* targets until its first change after one rule writes all
// targets. The queries give them the labels of today.
const infoOf = (matchers: string[]) =>
  `(${last('oodle_slo_target', [...FIRST_TARGET, 'slo_primary_window!=""', ...matchers])}` +
  ` or label_replace(${last('oodle_slo_info', matchers)}, "slo_primary_window", "$1", "slo_window", "(.+)"))`;

const targetsOf = (matchers: string[]) =>
  `${last('oodle_slo_target', matchers)} or ${last('oodle_slo_window_target', matchers)}` +
  ` or label_replace(${last('oodle_slo_warning', matchers)}` +
  ` or ${last('oodle_slo_window_warning', matchers)}, "slo_level", "warning", "", "")`;

// The ratio of a group is recorded for a share of time only. A group with
// only bad events has no series of good ones.
const groupsOf = (matchers: string[]) => {
  const total = last('oodle_slo_group_total_events', matchers);
  return (
    `${last('oodle_slo_group_sli_ratio', matchers)}` +
    ` or (${last('oodle_slo_group_good_events', matchers)} or 0 * ${total}) / (${total} > 0)`
  );
};

/** All values of one SLO. */
export function oneSloQueries(id: string, withGroups: boolean): SloQuery[] {
  const slo = [`slo_id=${quote(id)}`];
  return [
    { refId: 'info', expr: infoOf(slo) },
    { refId: 'targets', expr: targetsOf(slo) },
    { refId: 'current', expr: last('oodle_slo_sli_ratio', slo) },
    { refId: 'windowCurrent', expr: last('oodle_slo_window_sli_ratio', slo) },
    {
      refId: 'total',
      expr:
        `${last('oodle_slo_total_events', slo)} or on (slo_id)` +
        ` sum by (slo_id) (${last('oodle_slo_group_total_events', slo)})`,
    },
    ...(withGroups ? [{ refId: 'groups', expr: groupsOf(slo) }] : []),
  ];
}

/**
 * The primary window of the SLOs that the matchers select. Only one series
 * of each SLO has the tags, so the values are joined to it.
 */
export function listQueries(matchers: string[]): SloQuery[] {
  const info = infoOf(matchers);
  return [
    { refId: 'info', expr: info },
    { refId: 'current', expr: `${last('oodle_slo_sli_ratio', [])} and on (slo_id) ${info}` },
    { refId: 'targets', expr: `(${targetsOf(['slo_window=""'])}) and on (slo_id) ${info}` },
  ];
}

export const infoQueries = (): SloQuery[] => [{ refId: 'info', expr: infoOf([]) }];

interface Sample {
  labels: Labels;
  value: number;
}

function samplesOf(frames: DataFrame[], refId: string): Sample[] {
  return frames
    .filter((frame) => frame.refId === refId)
    .flatMap((frame) =>
      frame.fields
        .filter((field) => field.type === FieldType.number && field.values.length > 0)
        .map((field) => ({ labels: field.labels ?? {}, value: Number(field.values[field.values.length - 1]) }))
    );
}

function stateOf(current: number | null, target: number | null, warning: number | null): SloState {
  if (current === null || target === null) {
    return 'No data';
  }
  if (current < target) {
    return 'Breached';
  }
  return warning !== null && current < warning ? 'Warning' : 'OK';
}

export function toStatus(
  window: string,
  current: number | null,
  target: number | null,
  warning: number | null
): SloStatus {
  return {
    window,
    current,
    target,
    budgetLeft: current === null || target === null || target >= 1 ? null : 1 - (1 - current) / (1 - target),
    state: stateOf(current, target, warning),
  };
}

const { compare } = new Intl.Collator();

const NOT_A_GROUP = /^(__name__|slo_.*)$/;

const groupName = (labels: Labels) =>
  Object.entries(labels)
    .filter(([name]) => !NOT_A_GROUP.test(name))
    .map(([name, value]) => `${name}:${value}`)
    .sort()
    .join(', ');

/** `7d` is "Past 7 days". */
export const windowName = (window: string) => window.replace(/^(\d+)d$/, 'Past $1 days');

const days = (window: string) => parseInt(window, 10);

const count = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

/**
 * What the error budget still permits. Oodle counts events in the primary
 * window only, and a time slice or a monitor SLO is a share of time.
 */
export function toBudgetAmount(status: SloStatus, isEvents: boolean, total: number | null): string | undefined {
  const { budgetLeft, target, window } = status;
  if (budgetLeft === null || target === null) {
    return undefined;
  }
  const part = budgetLeft * (1 - target);
  if (!isEvents) {
    const { text, suffix } = getValueFormat('m')(part * days(window) * 24 * 60, 1);
    return `${text}${suffix ?? ''}`;
  }
  return total === null ? undefined : `${count.format(part * total)} events`;
}

/** The SLOs that the answers of the queries describe. */
export function toSlos(frames: DataFrame[]): Slo[] {
  const read = (refId: string, key = (labels: Labels) => labels.slo_id) => {
    const values = new Map(
      samplesOf(frames, refId)
        .filter(({ value }) => Number.isFinite(value))
        .map(({ labels, value }) => [key(labels), value])
    );
    return (at: string) => values.get(at) ?? null;
  };
  const inWindow = ({ slo_id, slo_window = '', slo_level = '' }: Labels) => `${slo_id} ${slo_window} ${slo_level}`;
  const current = read('current');
  const total = read('total');
  const windowCurrent = read('windowCurrent', inWindow);
  const targetIn = read('targets', inWindow);
  const targets = samplesOf(frames, 'targets');
  const groups = samplesOf(frames, 'groups');

  const slos = new Map<string, Slo>();
  for (const { labels } of samplesOf(frames, 'info')) {
    const id = labels.slo_id;
    // After a change of its name, an SLO has two info series for a short time.
    if (!id || slos.has(id)) {
      continue;
    }
    const primary = labels.slo_primary_window ?? '';
    const target = targetIn(`${id}  `);
    const warning = targetIn(`${id}  warning`);
    // After a change of its name, an SLO has each target two times.
    const others = uniq(
      targets
        .filter(({ labels: l }) => l.slo_id === id && l.slo_window && !l.slo_level && l.slo_window !== primary)
        .map((s) => s.labels.slo_window)
    ).sort((a, b) => days(a) - days(b));
    const events = total(id);
    const withAmount = (status: SloStatus, allEvents: number | null): SloStatus => ({
      ...status,
      budgetAmount: toBudgetAmount(status, events !== null, allEvents),
    });
    slos.set(id, {
      id,
      name: labels.slo_name || id,
      windows: [
        withAmount(toStatus(primary, current(id), target, warning), events),
        ...others.map((window) => {
          const at = `${id} ${window}`;
          return withAmount(
            toStatus(window, windowCurrent(`${at} `), targetIn(`${at} `), targetIn(`${at} warning`)),
            null
          );
        }),
      ],
      groups: groups
        .filter((s) => s.labels.slo_id === id)
        .map((s) => ({
          name: groupName(s.labels),
          ...toStatus(primary, Number.isFinite(s.value) ? s.value : null, target, warning),
        }))
        .sort((a, b) => (a.current ?? 2) - (b.current ?? 2) || compare(a.name, b.name)),
    });
  }
  return [...slos.values()];
}

/** Sorts a list. An SLO without a value is at the end in both directions. */
export function sortSlos(slos: Slo[], by: SloSort, desc: boolean): Slo[] {
  const byName = (a: Slo, b: Slo) => compare(a.name, b.name);
  const sign = desc ? -1 : 1;
  if (by === 'name') {
    return [...slos].sort((a, b) => sign * byName(a, b));
  }
  const valueOf = ({ windows: [w] }: Slo) => ({ status: w.current, budget: w.budgetLeft, target: w.target })[by];
  return [...slos].sort((a, b) => {
    const [x, y] = [valueOf(a), valueOf(b)];
    if (x === null || y === null) {
      return Number(x === null) - Number(y === null) || byName(a, b);
    }
    return sign * (x - y) || byName(a, b);
  });
}

export const countStates = (slos: Slo[]) =>
  STATES.map((state) => ({ state, count: slos.filter((slo) => slo.windows[0].state === state).length }));

/**
 * Rounds down, so that a status below its target does not read as the
 * target.
 */
export function formatPercent(ratio: number | null): string {
  if (ratio === null) {
    return '—';
  }
  const parts = ratio >= 0.99 ? 1000 : 100;
  return `${Math.floor(ratio * 100 * parts + 1e-6) / parts}%`;
}

/** Below 0, decimals say nothing. */
export const formatBudget = (left: number | null): string =>
  left !== null && left < 0 ? `${Math.floor(left * 100).toLocaleString('en-US')}%` : formatPercent(left);
