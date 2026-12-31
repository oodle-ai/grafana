import { firstValueFrom } from 'rxjs';

import { toDataFrame } from '../../dataframe/processDataFrame';
import { DataFrame, FieldType } from '../../types/dataFrame';
import { DataTransformerConfig } from '../../types/transformations';
import { mockTransformationsRegistry } from '../../utils/tests/mockTransformationsRegistry';
import { transformDataFrame } from '../transformDataFrame';

import { alignAndFillTransformer, AlignAndFillOptions } from './alignAndFill';
import { calculateFieldTransformer } from './calculateField';
import { filterByValueTransformer } from './filterByValue';
import { DataTransformerID } from './ids';
import { reduceTransformer } from './reduce';

function series(name: string, times: number[], values: Array<number | null>, refId = 'A') {
  return toDataFrame({
    refId,
    fields: [
      { name: 'Time', type: FieldType.time, values: times },
      { name, type: FieldType.number, values, labels: { service: name }, config: { unit: 'ms' } },
    ],
  });
}

const align = (options: AlignAndFillOptions = {}): DataTransformerConfig => ({
  id: DataTransformerID.alignAndFill,
  options,
});

function run(data: DataFrame[], ...transforms: DataTransformerConfig[]) {
  return firstValueFrom(transformDataFrame(transforms, data));
}

beforeAll(() =>
  mockTransformationsRegistry([
    alignAndFillTransformer,
    calculateFieldTransformer,
    filterByValueTransformer,
    reduceTransformer,
  ])
);

describe('Align and fill time series', () => {
  it('uses elapsed time for consecutive gaps and does not extrapolate', async () => {
    const a = series('A', [1000, 5000], [0, 80]);
    const b = series('B', [0, 2000, 4000, 6000], [10, 20, 0, 40]);
    const [first, second] = await run([a, b], align());

    expect(first.fields[0].values).toEqual([0, 1000, 2000, 4000, 5000, 6000]);
    expect(first.fields[1].values).toEqual([null, 0, 20, 60, 80, null]);
    expect(second.fields[1].values).toEqual([10, 15, 20, 0, 20, 40]);
  });

  it('fills only gaps within the limit, including the exact boundary', async () => {
    const a = series('A', [0, 1000, 300000, 301000, 601000], [0, null, 300, NaN, 601]);
    const [result] = await run([a], align());
    expect(result.fields[1].values).toEqual([0, 1, 300, null, 601]);
  });

  it('interpolates through the age limit without extending it from a filled value', async () => {
    const a = series('A', [0, 600000], [10, 30]);
    const [result] = await run([a], align({ alignment: 'fixed', interval: '1m', maxPreviousSampleAge: '5m' }));

    expect(result.fields[1].values).toEqual([10, 12, 14, 16, 18, 20, null, null, null, null, 30]);
  });

  it('uses the age instead of the gap and requires a measurement on each side', async () => {
    const a = series('A', [1000, 9000, 13000], [8, 0, 12]);
    const b = series('B', [0, 3000, 3001, 10000, 14000], [1, 2, 3, 4, 5]);
    const [result] = await run([a, b], align({ maxGap: '1s', maxPreviousSampleAge: '2s' }));

    expect(result.fields[1].values).toEqual([null, 8, 6, null, 0, 3, 12, null]);
  });

  it('uses measurements outside the selected range without including them in the mean', async () => {
    const a = series('A', [0, 10000], [10, 30]);
    const [result] = await run(
      [a],
      align({ alignment: 'fixed', interval: '1s', maxPreviousSampleAge: '2s' }),
      {
        id: DataTransformerID.filterByValue,
        options: {
          type: 'include',
          match: 'all',
          filters: [
            { fieldName: 'Time', config: { id: 'greaterOrEqual', options: { value: 1000 } } },
            { fieldName: 'Time', config: { id: 'lower', options: { value: 10000 } } },
          ],
        },
      },
      { id: DataTransformerID.reduce, options: { reducers: ['mean'] } }
    );

    expect(result.fields[1].values).toEqual([13]);
  });

  it('rejects an invalid previous sample age for linear interpolation', async () => {
    await expect(run([series('A', [0, 1000], [1, 2])], align({ maxPreviousSampleAge: '0s' }))).rejects.toThrow(
      /positive duration/
    );
  });

  it.each(['previous', 'next', 'zero'] as const)('keeps the maximum gap for %s fill', async (method) => {
    const a = series('A', [0, 2000, 4000], [10, null, 30]);
    const [result] = await run([a], align({ method, maxGap: '1s', maxPreviousSampleAge: '5s' }));
    expect(result.fields[1].values).toEqual([10, null, 30]);
  });

  it.each([
    ['previous', [null, 10, 10, null, 20, 20]],
    ['next', [10, 10, null, 20, 20, null]],
    ['linear', [null, 10, null, null, 20, null]],
    ['zero', [null, 10, null, null, 20, null]],
  ] as const)('limits %s fill to the original observations', async (method, expected) => {
    const a = series('A', [0, 1000, 2000, 3000, 4000, 5000], [null, 10, null, null, 20, null]);
    const [result] = await run([a], align({ method, maxGap: '1s' }));
    expect(result.fields[1].values).toEqual(expected);
  });

  it('fills numeric fields independently without modifying the input or caching an old reduction', async () => {
    const wide = series('A', [0, 2000, 3000], [2, null, 5]);
    wide.fields.push({ name: 'B', type: FieldType.number, values: [null, 4, 6], config: {} });
    wide.fields[1].state = { calcs: { mean: 3.5 } };
    const [result] = await run([wide], align({ method: 'zero' }));
    expect(result.fields[1]).toMatchObject({ values: [2, 0, 5], labels: { service: 'A' }, config: { unit: 'ms' } });
    expect(result.fields[1].state?.calcs).toBeUndefined();
    expect(result.fields[2].values).toEqual([null, 4, 6]);
    expect(wide.fields[1].values).toEqual([2, null, 5]);
    expect(wide.fields[1].state.calcs).toEqual({ mean: 3.5 });
  });

  it('adds fixed ticks without moving or dropping off-grid observations', async () => {
    const a = series('A', [500, 2000, 3500], [0, 15, 30]);
    const [result] = await run([a], align({ alignment: 'fixed', interval: '1s' }));
    expect(result.length).toBe(5);
    expect(result.fields[0].values).toEqual([500, 1500, 2000, 2500, 3500]);
    expect(result.fields[1].values).toEqual([0, 10, 15, 20, 30]);
  });

  it('does not add ticks for one series in observed mode', async () => {
    const a = series('A', [0, 4000], [2, 6]);
    expect(await run([a], align())).toEqual([a]);
  });

  it('keeps empty frames and tables out of the time grid', async () => {
    const table = toDataFrame({
      fields: [
        { name: 'Time', type: FieldType.time, values: [500] },
        { name: 'message', values: ['OK'] },
      ],
    });
    const empty = series('Empty', [], []);
    const a = series('A', [0, 1000], [3, 5]);
    expect(await run([empty, table, a], align())).toEqual([empty, table, a]);
    expect(await run([], align())).toEqual([]);
  });

  it('applies the query filter before collecting timestamps', async () => {
    const a = series('A', [0, 2000], [0, 8]);
    const b = series('B', [1000], [25], 'B');
    const c = series('C', [1500], [10]);
    const [first, second, third] = await run([a, b, c], { ...align(), filter: { id: 'byRefId', options: '/^A$/' } });
    expect(first.fields[1].values).toEqual([0, 6, 8]);
    expect(second).toBe(b);
    expect(third.fields[0].values).toEqual([0, 1500, 2000]);
  });

  it('fills before the byte totals are calculated and restores measured totals when disabled', async () => {
    const frames = [series('A', [0, 240000], [12, 68]), series('B', [120000], [12])];
    const sum = { id: DataTransformerID.reduce, options: { reducers: ['sum'] } };
    const [filled] = await run(frames, align(), sum);
    const [measured] = await run(frames, { ...align(), disabled: true }, sum);
    expect(filled.fields[1].values).toEqual([120, 12]);
    expect(measured.fields[1].values).toEqual([80, 12]);
  });

  it('carries a missing endpoint reading forward before averaging across endpoints and time', async () => {
    const frames = [series('A', [0], [10]), series('B', [0, 60000], [90, 50])];
    const [result] = await run(
      frames,
      align({ method: 'previous' }),
      {
        id: DataTransformerID.calculateField,
        options: { mode: 'reduceRow', reduce: { reducer: 'mean' }, replaceFields: true },
      },
      { id: DataTransformerID.reduce, options: { reducers: ['mean'] } }
    );
    expect(result.fields[1].values).toEqual([40]);
  });

  it('keeps a field with no measurements empty even for zero fill', async () => {
    const [result] = await run([series('A', [0, 1000], [null, null])], align({ method: 'zero' }));
    expect(result.fields[1].values).toEqual([null, null]);
  });

  it('does not combine two series from a long table', async () => {
    const table = series('Value', [0, 0, 1000], [2, 3, 4]);
    table.fields.push({ name: 'Host', type: FieldType.string, values: ['A', 'B', 'B'], config: {} });
    expect(await run([table], align())).toEqual([table]);
  });

  it('rejects duplicate timestamps instead of dropping a sample', async () => {
    await expect(run([series('A', [0, 0], [2, 3])], align())).rejects.toThrow(/unique timestamps/);
  });

  it.each(['0s', '-1m', '2m10s', '2', '0.1m', 'bad'])('rejects an invalid fixed interval: %s', async (interval) => {
    await expect(run([series('A', [0, 1], [2, 3])], align({ alignment: 'fixed', interval }))).rejects.toThrow(
      /positive duration/
    );
  });

  it('rejects an unsafe expansion before allocating the output', async () => {
    await expect(
      run([series('A', [0, 86400000], [1, 2])], align({ alignment: 'fixed', interval: '1ms' }))
    ).rejects.toThrow(/too many/i);
  });
});
