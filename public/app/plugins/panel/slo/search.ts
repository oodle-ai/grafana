import { escapeRegex } from '@grafana/data';

/** Fills in the dashboard variables, each as a regular expression. */
export type FillVariables = (text: string) => string;

export interface SloSearch {
  /** Label matchers for the info series of the SLOs. */
  matchers: string[];
  /** What the search asks for and Oodle cannot apply. */
  unknown: string[];
}

// key:value, key:"a value" or key:(a OR b), with an optional minus sign,
// or text of the name.
const TERM = /(-?)([A-Za-z_][\w./-]*):(?:\(([^()]*)\)|"([^"]*)"|([^\s()"]+))|(-?)"([^"]*)"|(\S+)/g;

export const quote = (value: string) => JSON.stringify(value);

const toRegex = (value: string, fill: FillVariables) =>
  value.includes('$') ? fill(value) : value.split('*').map(escapeRegex).join('.*');

const toLabel = (key: string) => key.replace(/[^A-Za-z0-9_]/g, '_');

/**
 * Reads a search with the syntax of the SLO list in Datadog. A tag of an
 * SLO is a label of its info series, and text without a key is a part of the
 * name. Matchers can only be combined with AND, so an OR between two terms
 * is unknown: to ignore it would show other SLOs.
 */
export function readSearch(search: string, fill: FillVariables): SloSearch {
  const matchers: string[] = [];
  const unknown: string[] = [];
  for (const m of search.matchAll(TERM)) {
    const [term, tagMinus, key, any, quoted, value, minus, phrase, word] = m;
    if (key) {
      const values =
        any !== undefined ? any.split(/\s+OR\s+/).map((v) => v.trim().replace(/^"(.*)"$/, '$1')) : [quoted ?? value];
      const regex = values.map((v) => toRegex(v, fill)).join('|');
      matchers.push(`${toLabel(key)}${tagMinus ? '!~' : '=~'}${quote(`(?i)(${regex})`)}`);
      continue;
    }
    if (word === 'AND' || word === '*') {
      continue;
    }
    if (word && /^(OR|NOT|\(.*|.*\))$/.test(word)) {
      unknown.push(term);
      continue;
    }
    const isNot = !!minus || !!word?.startsWith('-');
    const text = phrase ?? word.replace(/^-/, '');
    matchers.push(`slo_name${isNot ? '!~' : '=~'}${quote(`(?i).*${toRegex(text, fill)}.*`)}`);
  }
  return { matchers, unknown };
}
