/**
 * Formulas over the queries of one panel, such as `A / B * 100`. Grafana's math expressions run on the server and read
 * only backend data sources, so this data source does the arithmetic.
 */

type Node =
  | { kind: 'num'; value: number }
  | { kind: 'ref'; name: string }
  | { kind: 'neg'; arg: Node }
  | { kind: 'bin'; op: string; left: Node; right: Node };

export interface Formula {
  refs: string[];
  /** The value for one value of each ref. Null when a ref has none, or on a division by zero. */
  evaluate: (values: Record<string, number | null>) => number | null;
}

export function parseFormula(text: string): Formula {
  const tokens = text.match(/\d+(\.\d+)?(e[+-]?\d+)?|[A-Za-z_][A-Za-z0-9_]*|[-+*/()]|\S/g) ?? [];
  let pos = 0;
  const refs = new Set<string>();
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];

  const primary = (): Node => {
    const t = next();
    if (t === undefined) {
      throw new Error(`The formula "${text}" ends too early`);
    }
    if (t === '(') {
      const n = sum();
      if (next() !== ')') {
        throw new Error(`Missing ) in the formula "${text}"`);
      }
      return n;
    }
    if (t === '-') {
      return { kind: 'neg', arg: primary() };
    }
    if (/^\d/.test(t)) {
      return { kind: 'num', value: Number(t) };
    }
    if (/^[A-Za-z_]/.test(t)) {
      refs.add(t);
      return { kind: 'ref', name: t };
    }
    throw new Error(`Unexpected "${t}" in the formula "${text}"`);
  };
  const product = (): Node => {
    let left = primary();
    while (peek() === '*' || peek() === '/') {
      const op = next()!;
      left = { kind: 'bin', op, left, right: primary() };
    }
    return left;
  };
  const sum = (): Node => {
    let left = product();
    while (peek() === '+' || peek() === '-') {
      const op = next()!;
      left = { kind: 'bin', op, left, right: product() };
    }
    return left;
  };

  const tree = sum();
  if (pos < tokens.length) {
    throw new Error(`Unexpected "${tokens[pos]}" in the formula "${text}"`);
  }

  const run = (n: Node, values: Record<string, number | null>): number | null => {
    switch (n.kind) {
      case 'num':
        return n.value;
      case 'ref':
        return values[n.name] ?? null;
      case 'neg': {
        const v = run(n.arg, values);
        return v === null ? null : -v;
      }
      case 'bin': {
        const a = run(n.left, values);
        const b = run(n.right, values);
        if (a === null || b === null) {
          return null;
        }
        switch (n.op) {
          case '+':
            return a + b;
          case '-':
            return a - b;
          case '*':
            return a * b;
          default:
            return b === 0 ? null : a / b;
        }
      }
    }
  };
  return { refs: [...refs], evaluate: (values) => run(tree, values) };
}

/** One series of a query: its group and its value at each time. */
export interface Series {
  labels: Record<string, string>;
  points: Map<number, number | null>;
}

const groupKey = (labels: Record<string, string>) =>
  Object.keys(labels)
    .sort()
    .map((k) => `${k}=${labels[k]}`)
    .join('\u0000');

/**
 * Applies a formula to the series of its refs. Series of two refs pair
 * when they have the same group; a ref with one series and no group
 * pairs with every series. A ref in zeroRefs is a count:
 * a group that it does not have had no events, so its value is 0.
 */
export function applyFormula(
  formula: Formula,
  byRef: Record<string, Series[]>,
  zeroRefs: Set<string> = new Set()
): Series[] {
  for (const ref of formula.refs) {
    if (!byRef[ref]) {
      throw new Error(`The formula names ${ref}, and the panel has no query ${ref}`);
    }
  }
  const scalarRefs = formula.refs.filter((r) => byRef[r].length === 1 && Object.keys(byRef[r][0].labels).length === 0);
  const groupedRefs = formula.refs.filter((r) => !scalarRefs.includes(r) && byRef[r].length > 0);
  // Groups by different facets never pair, so every value would be empty.
  const facetSets = new Set(groupedRefs.map((r) => Object.keys(byRef[r][0].labels).sort().join('\u0000')));
  if (facetSets.size > 1) {
    throw new Error(`The queries of the formula ${formula.refs.join(', ')} must group by the same facets`);
  }
  const lookup: Record<string, Map<string, Series>> = {};
  for (const ref of groupedRefs) {
    lookup[ref] = new Map(byRef[ref].map((s) => [groupKey(s.labels), s]));
  }
  // The groups of the result: every group of the grouped refs, in the order they come.
  const groups = new Map<string, Record<string, string>>();
  for (const ref of groupedRefs) {
    for (const s of byRef[ref]) {
      const key = groupKey(s.labels);
      if (!groups.has(key)) {
        groups.set(key, s.labels);
      }
    }
  }
  if (groups.size === 0) {
    groups.set('', {});
  }

  const out: Series[] = [];
  for (const [key, labels] of groups) {
    const inputs: Record<string, Series | undefined> = {};
    for (const ref of scalarRefs) {
      inputs[ref] = byRef[ref][0];
    }
    for (const ref of groupedRefs) {
      inputs[ref] = lookup[ref].get(key);
    }
    const times = new Set<number>();
    for (const s of Object.values(inputs)) {
      s?.points.forEach((_, t) => times.add(t));
    }
    const points = new Map<number, number | null>();
    for (const t of [...times].sort((a, b) => a - b)) {
      const values: Record<string, number | null> = {};
      for (const ref of formula.refs) {
        const s = inputs[ref];
        values[ref] = s ? (s.points.get(t) ?? null) : zeroRefs.has(ref) ? 0 : null;
      }
      points.set(t, formula.evaluate(values));
    }
    out.push({ labels, points });
  }
  return out;
}
