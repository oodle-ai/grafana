import { advanceTo, clear } from 'jest-date-mock';

import { dateTime, rangeUtil } from '@grafana/data';

import { isAnchoredTimeFrom, resolvePanelTimeFrom } from './panelTimeFrom';

function endingAt(end: string) {
  const to = dateTime(end);
  const from = dateTime(to).subtract(6, 'hours');
  return { from, to, raw: { from, to } };
}

describe('panel time expressions', () => {
  afterEach(() => clear());

  it.each([
    ['end-17m', '2025-03-31T05:43:00.000Z', '17 minutes to time range end'],
    ['end-1w', '2025-03-24T06:00:00.000Z', '1 week to time range end'],
    ['end-1M', '2025-02-28T06:00:00.000Z', '1 month to time range end'],
    ['end/M', '2025-03-01T00:00:00.000Z', 'month to time range end'],
    ['end/y', '2025-01-01T00:00:00.000Z', 'year to time range end'],
  ])('resolves %s without changing the parent', (expression, start, label) => {
    const parent = endingAt('2025-03-31T06:00:00Z');
    const result = resolvePanelTimeFrom(expression, parent, 'utc');
    expect(result?.timeRange.from.toISOString()).toBe(start);
    expect(result?.timeRange.to.toISOString()).toBe('2025-03-31T06:00:00.000Z');
    expect(result?.timeInfo).toBe(label);
    expect(parent.from.toISOString()).toBe('2025-03-31T00:00:00.000Z');
  });

  it('uses local midnight before the daylight saving change', () => {
    const parent = endingAt('2025-03-09T12:00:00Z');
    const result = resolvePanelTimeFrom('end/d', parent, 'America/New_York');
    expect(result?.timeRange.from.toISOString()).toBe('2025-03-09T05:00:00.000Z');
  });

  it('keeps the complete previous month when the selection ends at midnight on the first', () => {
    const result = resolvePanelTimeFrom('end/M', endingAt('2024-03-01T00:00:00Z'), 'utc');
    expect(result?.timeRange.from.toISOString()).toBe('2024-02-01T00:00:00.000Z');
  });

  it('keeps the current billing month independent of a historical selection', () => {
    advanceTo(new Date('2025-04-16T12:00:00Z'));
    const result = resolvePanelTimeFrom('current/M', endingAt('2025-03-08T06:00:00Z'), 'utc');
    expect(result?.timeRange.from.toISOString()).toBe('2025-04-01T00:00:00.000Z');
    expect(result?.timeRange.to.toISOString()).toBe('2025-04-16T12:00:00.000Z');
  });

  it.each(['end', 'end+1h', 'end-0h', 'end-2m junk', 'end-1x', 'end/2d', 'current/unknown'])(
    'rejects an invalid expression: %s',
    (expression) => {
      expect(isAnchoredTimeFrom(expression)).toBe(false);
      expect(resolvePanelTimeFrom(expression, endingAt('2025-04-16T06:00:00Z'))).toBeUndefined();
    }
  );

  it('does not extend the syntax for time shifts', () => {
    expect(isAnchoredTimeFrom('end-1h')).toBe(true);
    expect(rangeUtil.isValidTimeSpan('end-1h')).toBe(false);
  });
});
