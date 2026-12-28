import { QueryEditorProps, SelectableValue } from '@grafana/data';
import { InlineField, InlineFieldRow, Input, RadioButtonGroup, Select, Button, Stack } from '@grafana/ui';

import { RumDatasource } from './datasource';
import { AGGREGATIONS, NUMBER_FACETS, TEXT_FACETS } from './facets';
import { RumGroupBy, RumOptions, RumQuery, RumResultType } from './types';

type Props = QueryEditorProps<RumDatasource, RumQuery, RumOptions>;

const options = (names: string[]): Array<SelectableValue<string>> => names.map((n) => ({ value: n, label: n }));
const KINDS: Array<SelectableValue<NonNullable<RumQuery['kind']>>> = [
  { value: 'query', label: 'Query' },
  { value: 'formula', label: 'Formula' },
];
const RESULT_TYPES: Array<SelectableValue<RumResultType>> = [
  { value: 'timeseries', label: 'Time series' },
  { value: 'value', label: 'One value' },
];
const ORDERS: Array<SelectableValue<NonNullable<RumGroupBy['order']>>> = [
  { value: 'desc', label: 'Top' },
  { value: 'asc', label: 'Bottom' },
];

export function QueryEditor({ query, onChange, onRunQuery }: Props) {
  const update = (patch: Partial<RumQuery>, run = true) => {
    onChange({ ...query, ...patch });
    if (run) {
      onRunQuery();
    }
  };
  const kind = query.kind ?? 'query';
  const aggregation = query.aggregation ?? 'count';
  const groupBy = query.groupBy ?? [];
  const setGroup = (i: number, patch: Partial<RumGroupBy>, run = true) =>
    update({ groupBy: groupBy.map((g, j) => (j === i ? { ...g, ...patch } : g)) }, run);

  return (
    <Stack direction="column" gap={0.5}>
      <InlineFieldRow>
        <InlineField label="Kind" labelWidth={14}>
          <RadioButtonGroup options={KINDS} value={kind} onChange={(kind) => update({ kind })} />
        </InlineField>
        <InlineField label="Alias" tooltip="The name of the values">
          <Input
            width={24}
            value={query.alias ?? ''}
            onChange={(e) => update({ alias: e.currentTarget.value }, false)}
            onBlur={onRunQuery}
          />
        </InlineField>
      </InlineFieldRow>
      {kind === 'formula' ? (
        <InlineField
          label="Formula"
          labelWidth={14}
          grow
          tooltip="Arithmetic over the other queries of this panel, by their letters, such as A / B * 100. Hide the queries that only feed it."
        >
          <Input
            value={query.expression ?? ''}
            placeholder="A / B * 100"
            onChange={(e) => update({ expression: e.currentTarget.value }, false)}
            onBlur={onRunQuery}
          />
        </InlineField>
      ) : (
        <>
          <InlineField
            label="Search"
            labelWidth={14}
            grow
            tooltip='The syntax of the RUM page filter in Code mode: label operator value, with = != =~ !~ > < in (a, b) and not in (a, b), joined with AND, OR and parentheses. label = "" is a label that is not set.'
          >
            <Input
              value={query.query ?? ''}
              placeholder="event_type = view AND service = web"
              onChange={(e) => update({ query: e.currentTarget.value }, false)}
              onBlur={onRunQuery}
            />
          </InlineField>
          <InlineFieldRow>
            <InlineField label="Measure" labelWidth={14}>
              <Select
                width={20}
                options={AGGREGATIONS}
                value={aggregation}
                onChange={(v) => update({ aggregation: v.value })}
              />
            </InlineField>
            {aggregation !== 'count' && (
              <InlineField label="of">
                <Select
                  width={36}
                  allowCustomValue
                  options={options(aggregation === 'unique_count' ? [...TEXT_FACETS, ...NUMBER_FACETS] : NUMBER_FACETS)}
                  value={query.metric ? { value: query.metric, label: query.metric } : null}
                  onChange={(v) => update({ metric: v?.value })}
                  placeholder="view_loading_time_ms"
                />
              </InlineField>
            )}
            <InlineField label="Result">
              <RadioButtonGroup
                options={RESULT_TYPES}
                value={query.resultType ?? 'timeseries'}
                onChange={(resultType) => update({ resultType })}
              />
            </InlineField>
          </InlineFieldRow>
          {groupBy.map((g, i) => (
            <InlineFieldRow key={i}>
              <InlineField label={i === 0 ? 'Group by' : 'then by'} labelWidth={14}>
                <Select
                  width={36}
                  allowCustomValue
                  options={options(TEXT_FACETS)}
                  value={g.facet ? { value: g.facet, label: g.facet } : null}
                  onChange={(v) => setGroup(i, { facet: v?.value ?? '' })}
                  placeholder="view_url_path_group"
                />
              </InlineField>
              <InlineField label="Top">
                <Input
                  type="number"
                  width={8}
                  min={1}
                  placeholder="10"
                  value={g.limit ?? ''}
                  onChange={(e) => setGroup(i, { limit: Number(e.currentTarget.value) || undefined }, false)}
                  onBlur={onRunQuery}
                />
              </InlineField>
              <InlineField label="Order">
                <RadioButtonGroup
                  options={ORDERS}
                  value={g.order ?? 'desc'}
                  onChange={(order) => setGroup(i, { order })}
                />
              </InlineField>
              <Button
                variant="secondary"
                icon="times"
                aria-label="Remove group"
                onClick={() => update({ groupBy: groupBy.filter((_, j) => j !== i) })}
              />
            </InlineFieldRow>
          ))}
          {groupBy.length < 3 && (
            <div>
              <Button
                variant="secondary"
                size="sm"
                icon="plus"
                onClick={() => update({ groupBy: [...groupBy, { facet: '', limit: 10 }] }, false)}
              >
                Group by
              </Button>
            </div>
          )}
        </>
      )}
    </Stack>
  );
}
