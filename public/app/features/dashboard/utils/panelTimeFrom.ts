import { dateMath, dateTimeForTimeZone, rangeUtil, TimeRange, TimeZone } from '@grafana/data';
import { t } from '@grafana/i18n';

import type { TimeOverrideResult } from './panel';

const duration = /^end-([1-9]\d*)([smhdwMy])$/;
const calendar = /^end\/([dwMy])$/;
const units: Record<string, string> = {
  s: 'second',
  m: 'minute',
  h: 'hour',
  d: 'day',
  w: 'week',
  M: 'month',
  y: 'year',
};

export function isAnchoredTimeFrom(value: string): boolean {
  return duration.test(value) || calendar.test(value) || value === 'current/M';
}

export function resolvePanelTimeFrom(
  value: string,
  parent: TimeRange,
  timezone?: TimeZone,
  allowRelative = rangeUtil.isRelativeTimeRange(parent.raw)
): TimeOverrideResult | undefined {
  if (!isAnchoredTimeFrom(value)) {
    const info = rangeUtil.describeTextRange(value);
    if (info.invalid) {
      return undefined;
    }
    if (!allowRelative) {
      return { timeRange: parent, timeInfo: '' };
    }
    const from = dateMath.toDateTime(info.from, { timezone });
    const to = dateMath.toDateTime(info.to, { timezone });
    if (!from || !to) {
      return undefined;
    }
    return { timeInfo: info.display, timeRange: { from, to, raw: { from: info.from, to: info.to } } };
  }

  // A current billing month follows the clock even when the selected range is historical.
  const currentMonth = value === 'current/M';
  const to = currentMonth ? dateTimeForTimeZone(timezone) : parent.to;
  const span = duration.exec(value);
  // At an exclusive end boundary, use the period that just ended instead of an empty range.
  const now = span || currentMonth ? to.valueOf() : to.valueOf() - 1;
  const from = dateMath.toDateTime(currentMonth ? 'now/M' : 'now' + value.slice(3), { now, timezone });
  if (!from?.isValid() || from.valueOf() > to.valueOf()) {
    return undefined;
  }

  const timeInfo = currentMonth
    ? t('dashboard.panel.current-month', 'Current month to now')
    : t('dashboard.panel.range-end', '{{label}} to time range end', {
        label: span
          ? new Intl.NumberFormat(undefined, { style: 'unit', unit: units[span[2]], unitDisplay: 'long' }).format(
              Number(span[1])
            )
          : units[value.slice(4)],
      });
  // The data source must not interpret a panel expression against the wall clock a second time.
  return { timeInfo, timeRange: { from, to, raw: { from, to } } };
}
