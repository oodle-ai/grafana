import { DataFrame, FieldType, Labels, toDataFrame } from '@grafana/data';

import { formatBudget, formatPercent, listQueries, oneSloQueries, sortSlos, toSlos } from './slos';

const frame = (refId: string, labels: Labels, value: number): DataFrame =>
  toDataFrame({
    refId,
    fields: [
      { name: 'Time', type: FieldType.time, values: [1] },
      { name: 'Value', type: FieldType.number, labels, values: [value] },
    ],
  });

const A = { slo_id: 'a' };

describe('toSlos', () => {
  it('reads the windows and the groups of an SLO', () => {
    const [slo] = toSlos([
      frame('info', { ...A, slo_name: 'Checkout', slo_primary_window: '30d', env: 'prod' }, 1),
      frame('current', A, 0.995),
      frame('targets', A, 0.99),
      frame('targets', { ...A, slo_window: '90d' }, 0.99),
      frame('targets', { ...A, slo_window: '7d' }, 0.99),
      frame('targets', { ...A, slo_window: '7d', slo_level: 'warning' }, 0.995),
      frame('targets', { ...A, slo_window: '7d', slo_name: 'Old name' }, 0.99),
      frame('windowCurrent', { ...A, slo_window: '7d' }, 0.98),
      frame('groups', { ...A, slo_name: 'Checkout', region: 'eu' }, 0.999),
      frame('groups', { ...A, slo_name: 'Checkout', region: 'us' }, 0.985),
    ]);
    expect(slo.name).toBe('Checkout');
    expect(slo.windows.map(({ window, state }) => [window, state])).toEqual([
      ['30d', 'OK'],
      ['7d', 'Breached'],
      ['90d', 'No data'],
    ]);
    expect(slo.windows[0].budgetLeft).toBeCloseTo(0.5);
    expect(slo.windows[1].budgetLeft).toBeCloseTo(-1);
    expect(slo.groups.map(({ name, state }) => [name, state])).toEqual([
      ['region:us', 'Breached'],
      ['region:eu', 'OK'],
    ]);
  });

  it('shows the budget that is left as events, or as time for a share of time', () => {
    const values = [
      frame('info', { ...A, slo_primary_window: '7d' }, 1),
      frame('current', A, 0.995),
      frame('targets', A, 0.99),
      frame('targets', { ...A, slo_window: '30d' }, 0.99),
      frame('windowCurrent', { ...A, slo_window: '30d' }, 0.99),
    ];
    const amounts = (frames: DataFrame[]) => toSlos(frames)[0].windows.map((w) => w.budgetAmount);
    // Oodle has no count of the events in the other windows.
    expect(amounts([...values, frame('total', A, 24000)])).toEqual(['120 events', undefined]);
    // Half of 1% of 7 days.
    expect(amounts(values)).toEqual(['50.4 min', '0.0 min']);
  });

  it('shows a warning above the target', () => {
    const [slo] = toSlos([
      frame('info', A, 1),
      frame('current', A, 0.995),
      frame('targets', A, 0.99),
      frame('targets', { ...A, slo_level: 'warning' }, 0.999),
    ]);
    expect(slo.windows[0].state).toBe('Warning');
  });

  it('shows an SLO one time after its name changed', () => {
    expect(toSlos([frame('info', { ...A, slo_name: 'x' }, 1), frame('info', { ...A, slo_name: 'y' }, 1)])).toHaveLength(
      1
    );
  });

  it('has no value when the SLO had no events', () => {
    const [slo] = toSlos([frame('info', A, 1), frame('current', A, NaN), frame('targets', A, 0.99)]);
    expect(slo.windows[0]).toMatchObject({ current: null, budgetLeft: null, state: 'No data' });
  });
});

it('keeps SLOs without a value at the end in both directions', () => {
  const slos = toSlos(
    ['a', 'b', 'c']
      .map((id) => frame('info', { slo_id: id }, 1))
      .concat([
        ...['a', 'c'].map((id) => frame('targets', { slo_id: id }, 0.9)),
        frame('current', { slo_id: 'a' }, 0.95),
        frame('current', { slo_id: 'c' }, 0.8),
      ])
  );
  expect(sortSlos(slos, 'status', false).map((s) => s.id)).toEqual(['c', 'a', 'b']);
  expect(sortSlos(slos, 'status', true).map((s) => s.id)).toEqual(['a', 'c', 'b']);
});

it('rounds down, so a missed target does not read as met', () => {
  expect(formatPercent(0.9989999)).toBe('99.899%');
  expect(formatPercent(1)).toBe('100%');
  expect(formatPercent(null)).toBe('—');
  expect(formatBudget(-10.523)).toBe('-1,053%');
});

it('reads the groups only when the panel shows them', () => {
  expect(oneSloQueries('a"b', false).map((q) => q.refId)).not.toContain('groups');
  expect(oneSloQueries('a"b', true).at(-1)?.expr).toContain(
    'last_over_time(oodle_slo_group_sli_ratio{slo_id="a\\"b"}[15m])'
  );
});

it('joins the values of a list to the SLOs that the search selects', () => {
  const [info, current] = listQueries(['env="prod"']).map((q) => q.expr);
  expect(info).toContain('slo_primary_window!="", env="prod"}');
  expect(current).toBe(`last_over_time(oodle_slo_sli_ratio{}[15m]) and on (slo_id) ${info}`);
});
