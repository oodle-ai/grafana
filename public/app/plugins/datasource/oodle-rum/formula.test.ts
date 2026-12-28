import { FieldType } from '@grafana/data';

import { quoteValue, toFrames } from './datasource';
import { applyFormula, parseFormula, Series } from './formula';

const series = (labels: Record<string, string>, points: Array<[number, number | null]>): Series => ({
  labels,
  points: new Map(points),
});

describe('parseFormula', () => {
  it('follows the order of operations', () => {
    const f = parseFormula('100 - A / B * 100');
    expect(f.refs.sort()).toEqual(['A', 'B']);
    expect(f.evaluate({ A: 1, B: 4 })).toBe(75);
  });

  it('gives no value for a division by zero or a missing ref', () => {
    expect(parseFormula('A / B').evaluate({ A: 1, B: 0 })).toBeNull();
    expect(parseFormula('A + 1').evaluate({ A: null })).toBeNull();
  });

  it('refuses text that is not a formula', () => {
    expect(() => parseFormula('A +')).toThrow();
    expect(() => parseFormula('A ; B')).toThrow();
  });
});

describe('applyFormula', () => {
  it('pairs series by group and gives a ref with no group to every group', () => {
    const out = applyFormula(parseFormula('A / B * 100'), {
      A: [
        series({ page: '/a' }, [
          [0, 1],
          [60, 2],
        ]),
        series({ page: '/b' }, [[0, 3]]),
      ],
      B: [
        series({}, [
          [0, 10],
          [60, 20],
        ]),
      ],
    });
    expect(out.map((s) => s.labels.page)).toEqual(['/a', '/b']);
    expect([...out[0].points.values()]).toEqual([10, 10]);
    expect(out[1].points.get(0)).toBe(30);
    expect(out[1].points.get(60)).toBeNull();
  });

  it('names a missing query', () => {
    expect(() => applyFormula(parseFormula('A / C'), { A: [] })).toThrow(/no query C/);
  });
});

describe('toFrames', () => {
  it('gives a table for one value per group', () => {
    const [frame] = toFrames(
      { refId: 'A' },
      [series({ user_email: 'a@example.com' }, [[0, 4]]), series({ user_email: 'b@example.com' }, [[0, 2]])],
      'value',
      ['@application.name is not applied']
    );
    expect(frame.fields.map((f) => [f.name, f.type])).toEqual([
      ['user_email', FieldType.string],
      ['A', FieldType.number],
    ]);
    expect(frame.fields[1].values).toEqual([4, 2]);
    expect(frame.meta?.notices?.[0].text).toContain('@application.name');
  });

  it('gives a frame for each group of a time series', () => {
    const frames = toFrames(
      { refId: 'A' },
      [series({ page: '/a' }, [[0, 1]]), series({ page: '/b' }, [[0, 2]])],
      'timeseries',
      []
    );
    expect(frames).toHaveLength(2);
    expect(frames[1].fields[1].config.displayNameFromDS).toBe('/b');
  });
});

describe('applyFormula with groups', () => {
  it('reads a missing group of a count as 0', () => {
    const errors = [series({ page: '/a' }, [[0, 2]])];
    const views = [series({ page: '/a' }, [[0, 4]]), series({ page: '/b' }, [[0, 5]])];
    const out = applyFormula(parseFormula('100 - A / B * 100'), { A: errors, B: views }, new Set(['A', 'B']));
    expect(out.map((s) => [s.labels.page, s.points.get(0)])).toEqual([
      ['/a', 50],
      ['/b', 100],
    ]);
  });

  it('refuses queries that group by different facets', () => {
    const a = [series({ page: '/a' }, [[0, 1]])];
    const b = [series({ browser: 'Chrome' }, [[0, 1]])];
    expect(() => applyFormula(parseFormula('A / B'), { A: a, B: b })).toThrow(/same facets/);
  });
});

describe('quoteValue', () => {
  it.each([
    ['', '""'],
    ['/shop/cart', '/shop/cart'],
    ['plain', 'plain'],
    ['-1', '-1'],
    ['a b', '"a b"'],
    ['$.ajax is not a function', '"$.ajax is not a function"'],
    ['<anonymous>', '"<anonymous>"'],
    ['a=b', '"a=b"'],
    ['f(x)', '"f(x)"'],
    ["it's", '"it\'s"'],
    ['C:\\temp', '"C:\\\\temp"'],
    ['say "hi"', '"say \\"hi\\""'],
    ['OR', '"OR"'],
    ['in', '"in"'],
  ])('writes %p as %p', (value, want) => {
    expect(quoteValue(value)).toBe(want);
  });
});
