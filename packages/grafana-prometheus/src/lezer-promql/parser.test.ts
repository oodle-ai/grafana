import { OODLE_FUNCTION_NAMES } from '../oodle_functions';

import { functionNames } from './functionNames.gen';

import { parser } from './index';

function parse(query: string) {
  const tree = parser.parse(query);
  const errors: string[] = [];
  tree.iterate({
    enter: (node) => {
      if (node.type.isError) {
        errors.push(query.slice(node.from, node.to));
      }
    },
  });
  return { tree: tree.toString(), errors };
}

describe('lezer-promql', () => {
  it.each([
    ['xrate(m[5m])', 'FunctionIdentifier(Xrate)'],
    ['xincrease(m[5m])', 'FunctionIdentifier(Xincrease)'],
    ['xdelta(m[5m])', 'FunctionIdentifier(Xdelta)'],
    ['prate(m[5m])', 'FunctionIdentifier(Prate)'],
    ['pincrease(m[5m])', 'FunctionIdentifier(Pincrease)'],
    ['pdelta(m[5m])', 'FunctionIdentifier(Pdelta)'],
    ['fill_zeros(m)', 'FunctionIdentifier(FillZeros)'],
    ['increase_pure(m[5m])', 'FunctionIdentifier(IncreasePure)'],
    ['tlast_change_over_time(m[1h])', 'FunctionIdentifier(TlastChangeOverTime)'],
    ['tlast_over_time(m[1h])', 'FunctionIdentifier(TlastOverTime)'],
    ['label_set(m, "a", "b")', 'FunctionIdentifier(LabelSet)'],
    ['label_match(m, "a", "b.*")', 'FunctionIdentifier(LabelMatch)'],
    ['label_value(m, "a")', 'FunctionIdentifier(LabelValue)'],
    ['count_gt_over_time(m[1h], 3)', 'FunctionIdentifier(CountGtOverTime)'],
    ['count_eq_over_time(m[1h], 3)', 'FunctionIdentifier(CountEqOverTime)'],
    ['histogram_over_time(m[1h])', 'FunctionIdentifier(HistogramOverTime)'],
    ['histogram_share(0.5, m)', 'FunctionIdentifier(HistogramShare)'],
    ['histogram_quantiles(m, "quantile", 0.5, 0.9)', 'FunctionIdentifier(HistogramQuantiles)'],
  ])('parses the Oodle function in %s', (query, identifier) => {
    const { tree, errors } = parse(query);
    expect(errors).toEqual([]);
    expect(tree).toContain(`FunctionCall(${identifier},FunctionCallBody(`);
  });

  it('knows every Oodle function', () => {
    for (const name of OODLE_FUNCTION_NAMES) {
      expect(functionNames.has(name)).toBe(true);
      expect(parse(`${name}(m)`).tree).not.toContain('UnknownFunctionIdentifier');
    }
  });

  it.each(['foo(m)', 'foo (m)', 'Rate(m[5m])', 'constructor(m)', 'sum(new_function(m[5m], 2))'])(
    'parses %s as a call of an unknown function',
    (query) => {
      const { tree, errors } = parse(query);
      expect(errors).toEqual([]);
      expect(tree).toContain('FunctionCall(FunctionIdentifier(UnknownFunctionIdentifier),FunctionCallBody(');
    }
  );

  it.each([
    ['sum by (le) (rate(m[5m]))', 'AggregateExpr(AggregateOp(Sum),AggregateModifier(By,GroupingLabels(LabelName))'],
    ['sum(m) by (le)', 'AggregateExpr(AggregateOp(Sum),FunctionCallBody(VectorSelector(Identifier)),AggregateModifier'],
    ['count_values("x", m)', 'AggregateExpr(AggregateOp(CountValues)'],
    ['a and (b)', 'BinaryExpr(VectorSelector(Identifier),And,ParenExpr'],
    ['a > bool (b)', 'BinaryExpr(VectorSelector(Identifier),Gtr,BoolModifier(Bool),ParenExpr'],
    ['a / on (x) group_left (y) b', 'MatchingModifierClause(On,GroupingLabels(LabelName),GroupLeft,GroupingLabels'],
    ['m @ start()', 'StepInvariantExpr(VectorSelector(Identifier),At,AtModifierPreprocessors(Start))'],
    ['keep_metric_names{a="b"}', 'VectorSelector(Identifier,LabelMatchers'],
  ])('parses the keywords in %s as in PromQL', (query, expected) => {
    const { tree, errors } = parse(query);
    expect(errors).toEqual([]);
    expect(tree).toContain(expected);
    expect(tree).not.toContain('UnknownFunctionIdentifier');
  });

  it('parses keep_metric_names after a function call', () => {
    for (const query of ['rate(m[5m]) keep_metric_names', 'xrate(m[5m]) keep_metric_names + 1']) {
      const { tree, errors } = parse(query);
      expect(errors).toEqual([]);
      expect(tree).toContain('KeepMetricNames');
    }
  });

  it('rejects keep_metric_names after an aggregation, as Oodle does', () => {
    expect(parse('sum(rate(m[5m])) keep_metric_names').errors).toEqual(['keep_metric_names']);
  });

  it('still rejects invalid queries', () => {
    expect(parse('foo:bar(m)').errors).not.toEqual([]);
    expect(parse('rate(m[5m]').errors).not.toEqual([]);
  });
});
