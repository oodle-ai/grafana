// Oodle shows its own pages and panels in English only.
/* eslint-disable @grafana/i18n/no-untranslated-strings */
import { useMemo } from 'react';

import { getDefaultTimeRange, StandardEditorProps } from '@grafana/data';
import { Combobox } from '@grafana/ui';

import { infoQueries, sortSlos } from './slos';
import { useSlos } from './useSlos';

const QUERIES = infoQueries();

/** Selects an SLO by its name. A custom value can be a dashboard variable. */
export function SloPicker({ value, onChange }: StandardEditorProps<string | undefined>) {
  const timeRange = useMemo(() => getDefaultTimeRange(), []);
  const { slos, error } = useSlos(QUERIES, timeRange);
  const options = useMemo(
    () =>
      sortSlos(slos ?? [], 'name', false).map(({ id, name, windows }) => ({
        value: id,
        label: name,
        description: windows[0].window,
      })),
    [slos]
  );
  return (
    <Combobox
      aria-label="SLO"
      placeholder={error ?? 'Select an SLO'}
      loading={!slos && !error}
      createCustomValue
      options={options}
      value={value || null}
      onChange={(option) => onChange(option.value)}
    />
  );
}
