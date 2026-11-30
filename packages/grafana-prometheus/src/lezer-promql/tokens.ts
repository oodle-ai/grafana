// Copyright 2021 The Prometheus Authors
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
// http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

// The tokenizers of @prometheus-io/lezer-promql 0.305.0, with keep_metric_names and the tokenizer
// of UnknownFunctionIdentifier added.

import { ExternalTokenizer, InputStream, Stack } from '@lezer/lr';

import { functionNames } from './functionNames.gen';
import {
  And,
  Avg,
  Atan2,
  Bool,
  Bottomk,
  By,
  Count,
  CountValues,
  End,
  Group,
  GroupLeft,
  GroupRight,
  Ignoring,
  inf,
  KeepMetricNames,
  Max,
  Min,
  nan,
  Offset,
  On,
  Or,
  Quantile,
  LimitK,
  LimitRatio,
  Start,
  Stddev,
  Stdvar,
  Sum,
  Topk,
  UnknownFunctionIdentifier,
  Unless,
  Without,
} from './parser.terms.gen';

// Keyword maps have no prototype, so that names such as `constructor` are not keywords.
const keywordTokens: Record<string, number> = Object.assign(Object.create(null), {
  inf: inf,
  nan: nan,
  bool: Bool,
  ignoring: Ignoring,
  on: On,
  group_left: GroupLeft,
  group_right: GroupRight,
  offset: Offset,
});

export const specializeIdentifier = (value: string, stack: Stack) => {
  return keywordTokens[value.toLowerCase()] || -1;
};

const contextualKeywordTokens: Record<string, number> = Object.assign(Object.create(null), {
  avg: Avg,
  atan2: Atan2,
  bottomk: Bottomk,
  count: Count,
  count_values: CountValues,
  group: Group,
  max: Max,
  min: Min,
  quantile: Quantile,
  limitk: LimitK,
  limit_ratio: LimitRatio,
  stddev: Stddev,
  stdvar: Stdvar,
  sum: Sum,
  topk: Topk,
  by: By,
  without: Without,
  and: And,
  or: Or,
  unless: Unless,
  start: Start,
  end: End,
  keep_metric_names: KeepMetricNames,
});

export const extendIdentifier = (value: string, stack: Stack) => {
  return contextualKeywordTokens[value.toLowerCase()] || -1;
};

const OPEN_PAREN = 40; // (

function isNameStart(ch: number) {
  return (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || ch === 95; // A-Z a-z _
}

function isNameChar(ch: number) {
  return isNameStart(ch) || (ch >= 48 && ch <= 57); // 0-9
}

function isSpace(ch: number) {
  return ch === 32 || ch === 9 || ch === 10 || ch === 13;
}

/**
 * Reads a name followed by "(" where a function call can start, when the name is not a known
 * function or keyword. Such a call is a function the editor does not know, often one that Oodle
 * added after this grammar. Without this token, the name would be read as a metric name and the
 * call as a syntax error, and code that edits the query (such as adding an ad hoc filter) would
 * change the call into an invalid query.
 */
export const unknownFunctionIdentifier = new ExternalTokenizer((input: InputStream, stack: Stack) => {
  if (!isNameStart(input.next) || !stack.canShift(UnknownFunctionIdentifier)) {
    return;
  }
  let len = 0;
  let name = '';
  while (isNameChar(input.peek(len))) {
    name += String.fromCharCode(input.peek(len));
    len++;
  }
  // A colon belongs to metric names, never to function names.
  if (input.peek(len) === 58 /* : */) {
    return;
  }
  let ahead = len;
  while (isSpace(input.peek(ahead))) {
    ahead++;
  }
  if (input.peek(ahead) !== OPEN_PAREN) {
    return;
  }
  const lower = name.toLowerCase();
  if (functionNames.has(name) || keywordTokens[lower] || contextualKeywordTokens[lower]) {
    return;
  }
  input.acceptToken(UnknownFunctionIdentifier, len);
});
