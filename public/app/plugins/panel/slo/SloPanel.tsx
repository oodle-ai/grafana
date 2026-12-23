// Oodle shows its own pages and panels in English only.
/* eslint-disable @grafana/i18n/no-untranslated-strings */
import { css, cx } from '@emotion/css';
import { useMemo } from 'react';

import { GrafanaTheme2, PanelProps } from '@grafana/data';
import { LoadingPlaceholder, ScrollContainer, useStyles2 } from '@grafana/ui';

import { readSearch } from './search';
import {
  countStates,
  formatBudget,
  formatPercent,
  listQueries,
  oneSloQueries,
  Slo,
  SloState,
  SloStatus,
  sortSlos,
  windowName,
} from './slos';
import { Options } from './types';
import { useSlos } from './useSlos';

const sloHref = (id: string) => `/metrics/slos?slo=${encodeURIComponent(id)}`;

/** The SLO page is not a part of Grafana, so the link leaves its frame. */
const SloLink = ({ slo }: { slo: Slo }) => {
  const styles = useStyles2(getStyles);
  return (
    <a className={styles.link} href={sloHref(slo.id)} target="_top" title={slo.name}>
      {slo.name}
    </a>
  );
};

const Budget = ({ status }: { status: SloStatus }) => {
  const styles = useStyles2(getStyles);
  const left = status.budgetLeft;
  return (
    <span className={styles.budget}>
      <span className={cx(styles.budgetValue, styles.text[status.state])}>{formatBudget(left)}</span>
      {left !== null && (
        <span aria-hidden className={cx(styles.bar, left < 0 && styles.barSpent)}>
          <span className={styles.fill[status.state]} style={{ width: `${100 * Math.min(1, Math.max(0, left))}%` }} />
        </span>
      )}
    </span>
  );
};

const Status = ({ status }: { status: SloStatus }) => {
  const styles = useStyles2(getStyles);
  return (
    <span className={cx(styles.chip, styles.chipOf[status.state])} title={status.state}>
      {status.current === null ? 'No data' : formatPercent(status.current)}
      <span className="sr-only">, {status.state}</span>
    </span>
  );
};

/** One window of the SLO, as a block with its large status. */
const WindowBlock = ({ status, showErrorBudget }: { status: SloStatus; showErrorBudget: boolean }) => {
  const styles = useStyles2(getStyles);
  return (
    <div className={styles.block}>
      <div className={styles.window}>{windowName(status.window)}</div>
      <div className={cx(styles.large, styles.text[status.state])}>
        {status.current === null ? 'No data' : formatPercent(status.current)}
        <span className="sr-only">, {status.state}</span>
      </div>
      <dl className={styles.facts}>
        {showErrorBudget && (
          <div>
            <dt>Budget left</dt>
            <dd>
              <Budget status={status} />
            </dd>
            {status.budgetAmount && <dd>({status.budgetAmount})</dd>}
          </div>
        )}
        <div>
          <dt>Target</dt>
          <dd>{formatPercent(status.target)}</dd>
        </div>
      </dl>
    </div>
  );
};

const Message = ({ children }: { children: React.ReactNode }) => (
  <div className={useStyles2(getStyles).message}>{children}</div>
);

const OneSlo = ({ slo, options }: { slo: Slo; options: Options }) => {
  const styles = useStyles2(getStyles);
  const asked = options.windows ?? [];
  const windows = asked.length > 0 ? slo.windows.filter(({ window }) => asked.includes(window)) : slo.windows;
  return (
    <div className={styles.one}>
      <SloLink slo={slo} />
      {options.view !== 'groups' &&
        (windows.length > 0 ? (
          <div className={styles.blocks}>
            {windows.map((status) => (
              <WindowBlock key={status.window} status={status} showErrorBudget={options.showErrorBudget} />
            ))}
          </div>
        ) : (
          <Message>The SLO does not have the time window {asked.join(' or ')}.</Message>
        ))}
      {options.view !== 'overall' &&
        (slo.groups.length > 0 ? (
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Group</th>
                <th>Time</th>
                <th>Status</th>
                {options.showErrorBudget && <th>Error budget left</th>}
              </tr>
            </thead>
            <tbody>
              {slo.groups.map((group) => (
                <tr key={group.name}>
                  <td className={styles.name} title={group.name}>
                    {group.name}
                  </td>
                  <td>
                    <span className={styles.pill}>{group.window}</span>
                  </td>
                  <td>
                    <Status status={group} />
                  </td>
                  {options.showErrorBudget && (
                    <td>
                      <Budget status={group} />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Message>The SLO has no groups.</Message>
        ))}
    </div>
  );
};

const SloList = ({ slos, options }: { slos: Slo[]; options: Options }) => {
  const styles = useStyles2(getStyles);
  const shown = useMemo(
    () => sortSlos(slos, options.sortBy, options.sortDesc).slice(0, options.limit),
    [slos, options.sortBy, options.sortDesc, options.limit]
  );
  return (
    <>
      <table className={styles.table}>
        <thead>
          <tr>
            <th>Name</th>
            <th>Time</th>
            <th>Target</th>
            <th>Status</th>
            {options.showErrorBudget && <th>Error budget left</th>}
          </tr>
        </thead>
        <tbody>
          {shown.map((slo) => {
            const [status] = slo.windows;
            return (
              <tr key={slo.id}>
                <td className={styles.name}>
                  <SloLink slo={slo} />
                </td>
                <td>
                  <span className={styles.pill}>{status.window}</span>
                </td>
                <td>{formatPercent(status.target)}</td>
                <td>
                  <Status status={status} />
                </td>
                {options.showErrorBudget && (
                  <td>
                    <Budget status={status} />
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className={styles.counts}>
        {countStates(slos).map(({ state, count }) => (
          <span key={state} className={styles.text[state]}>
            {count} {state}
          </span>
        ))}
        <span>
          Showing {shown.length} of {slos.length} SLOs
        </span>
      </div>
    </>
  );
};

export function SloPanel({ options, timeRange, timeZone, replaceVariables, width, height }: PanelProps<Options>) {
  const isList = options.show === 'list';
  const id = replaceVariables(options.sloId ?? '');
  const search = readSearch(isList ? options.search : '', (text) => replaceVariables(text, undefined, 'regex'));
  const canQuery = isList ? search.unknown.length === 0 : !!id;
  const queries = !canQuery
    ? []
    : isList
      ? listQueries(search.matchers)
      : oneSloQueries(id, options.view !== 'overall');
  const { slos, error } = useSlos(queries, timeRange, timeZone);

  const content = () => {
    if (search.unknown.length > 0) {
      return (
        <Message>
          The search cannot use “{search.unknown.join(' ')}”. Use one key with more values, such as env:(prod OR
          staging).
        </Message>
      );
    }
    if (!canQuery) {
      return <Message>Select an SLO in the panel options.</Message>;
    }
    if (error) {
      return <Message>{error}</Message>;
    }
    if (!slos) {
      return (
        <Message>
          <LoadingPlaceholder text="Loading..." />
        </Message>
      );
    }
    if (isList) {
      return slos.length > 0 ? (
        <SloList slos={slos} options={options} />
      ) : (
        <Message>No SLO matches the search.</Message>
      );
    }
    const slo = slos.find((s) => s.id === id);
    // A new SLO has its first values after some minutes.
    return slo ? <OneSlo slo={slo} options={options} /> : <Message>This SLO has no data in Oodle yet.</Message>;
  };

  return (
    <div style={{ width, height }}>
      <ScrollContainer>{content()}</ScrollContainer>
    </div>
  );
}

const getStyles = (theme: GrafanaTheme2) => {
  const colors: Record<SloState, { text: string; main: string; soft: string }> = {
    Breached: { text: theme.colors.error.text, main: theme.colors.error.main, soft: theme.colors.error.transparent },
    Warning: {
      text: theme.colors.warning.text,
      main: theme.colors.warning.main,
      soft: theme.colors.warning.transparent,
    },
    'No data': {
      text: theme.colors.text.secondary,
      main: theme.colors.text.disabled,
      soft: theme.colors.background.secondary,
    },
    OK: { text: theme.colors.success.text, main: theme.colors.success.main, soft: theme.colors.success.transparent },
  };
  const each = (style: (c: (typeof colors)[SloState]) => string): Record<SloState, string> => ({
    Breached: style(colors.Breached),
    Warning: style(colors.Warning),
    'No data': style(colors['No data']),
    OK: style(colors.OK),
  });
  const radius = theme.shape.radius.default;
  return {
    text: each((c) => css({ color: c.text })),
    chipOf: each((c) => css({ color: c.text, background: c.soft })),
    fill: each((c) => css({ display: 'block', height: '100%', background: c.main })),
    one: css({ display: 'flex', flexDirection: 'column', gap: theme.spacing(1), minHeight: '100%' }),
    link: css({
      color: theme.colors.text.primary,
      fontWeight: theme.typography.fontWeightMedium,
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
      '&:hover': { textDecoration: 'underline' },
    }),
    blocks: css({
      flexGrow: 1,
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
      alignContent: 'center',
      gap: theme.spacing(1),
    }),
    block: css({ textAlign: 'center' }),
    window: css({ color: theme.colors.text.secondary, fontSize: theme.typography.bodySmall.fontSize }),
    large: css({
      fontSize: theme.typography.h2.fontSize,
      fontWeight: theme.typography.fontWeightMedium,
      fontVariantNumeric: 'tabular-nums',
    }),
    facts: css({
      margin: 0,
      fontSize: theme.typography.bodySmall.fontSize,
      // In a narrow block, the amount goes to a line of its own.
      '> div': {
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'center',
        alignItems: 'center',
        columnGap: theme.spacing(0.75),
        whiteSpace: 'nowrap',
      },
      dt: { color: theme.colors.text.secondary, fontWeight: theme.typography.fontWeightRegular },
      dd: { margin: 0, fontVariantNumeric: 'tabular-nums' },
    }),
    budget: css({ display: 'inline-flex', alignItems: 'center', gap: theme.spacing(1), whiteSpace: 'nowrap' }),
    budgetValue: css({ fontVariantNumeric: 'tabular-nums', minWidth: 52 }),
    bar: css({
      width: 64,
      height: 10,
      flexShrink: 0,
      overflow: 'hidden',
      borderRadius: radius,
      background: theme.colors.action.disabledBackground,
    }),
    barSpent: css({ border: `1px solid ${theme.colors.error.main}` }),
    pill: css({
      padding: theme.spacing(0.25, 0.75),
      borderRadius: radius,
      background: theme.colors.background.secondary,
      color: theme.colors.text.secondary,
      fontSize: theme.typography.bodySmall.fontSize,
    }),
    chip: css({
      display: 'inline-block',
      padding: theme.spacing(0.25, 1),
      borderRadius: radius,
      fontSize: theme.typography.bodySmall.fontSize,
      fontWeight: theme.typography.fontWeightMedium,
      fontVariantNumeric: 'tabular-nums',
      whiteSpace: 'nowrap',
    }),
    counts: css({
      display: 'flex',
      flexWrap: 'wrap',
      gap: theme.spacing(0, 2),
      padding: theme.spacing(1),
      color: theme.colors.text.secondary,
      fontSize: theme.typography.bodySmall.fontSize,
    }),
    table: css({
      width: '100%',
      'th, td': {
        padding: theme.spacing(0.5, 1),
        textAlign: 'left',
        whiteSpace: 'nowrap',
        fontVariantNumeric: 'tabular-nums',
        borderBottom: `1px solid ${theme.colors.border.weak}`,
      },
      th: {
        position: 'sticky',
        top: 0,
        zIndex: 1,
        background: theme.colors.background.primary,
        color: theme.colors.text.secondary,
        fontSize: theme.typography.bodySmall.fontSize,
        fontWeight: theme.typography.fontWeightMedium,
      },
    }),
    // The name takes the space that the other columns leave.
    name: css({ width: '100%', maxWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }),
    message: css({
      height: '100%',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      textAlign: 'center',
      color: theme.colors.text.secondary,
      padding: theme.spacing(1),
    }),
  };
};
