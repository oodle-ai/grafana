import { useId, useState } from 'react';

import {
  AlignAndFillOptions,
  DataTransformerID,
  isValidFillDuration,
  standardTransformers,
  TransformerCategory,
  TransformerRegistryItem,
  TransformerUIProps,
} from '@grafana/data';
import { selectors } from '@grafana/e2e-selectors';
import { t } from '@grafana/i18n';
import { InlineField, InlineFieldRow, Input, RadioButtonGroup, Text } from '@grafana/ui';

import { getTransformationContent } from '../docs/getTransformationContent';
import image from '../images/alignAndFill.svg';

const transform = standardTransformers.alignAndFillTransformer;

interface DurationFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
}

function DurationField({ label, value, onChange }: DurationFieldProps) {
  const id = useId();
  // Do not replace a valid saved duration while the user types a new one.
  const [draft, setDraft] = useState<string>();
  return (
    <InlineField
      label={label}
      invalid={draft !== undefined}
      error={t('transformers.align-and-fill.invalid-duration', 'Enter a positive duration, such as 30s or 5m.')}
    >
      <Input
        id={id}
        width={12}
        value={draft ?? value}
        onChange={({ currentTarget: { value } }) => {
          if (isValidFillDuration(value)) {
            setDraft(undefined);
            onChange(value);
          } else {
            setDraft(value);
          }
        }}
      />
    </InlineField>
  );
}

export function AlignAndFillTransformerEditor({ options, onChange }: TransformerUIProps<AlignAndFillOptions>) {
  const { alignment, method, maxGap, maxPreviousSampleAge, interval } = { ...transform.defaultOptions, ...options };
  const alignmentLabel = t('transformers.align-and-fill.alignment', 'Alignment');
  const methodLabel = t('transformers.align-and-fill.method', 'Fill method');
  const limitLabel = t('transformers.align-and-fill.limit-by', 'Limit by');
  const byAge = method === 'linear' && maxPreviousSampleAge !== undefined;
  const limitKey = byAge ? 'maxPreviousSampleAge' : 'maxGap';
  const hints = {
    linear: byAge
      ? t(
          'transformers.align-and-fill.age-hint',
          'Interpolate up to the maximum age after each measurement. A later measurement is still required.'
        )
      : t(
          'transformers.align-and-fill.linear-hint',
          'Interpolate between measurements only if their time difference does not exceed the maximum gap.'
        ),
    previous: t(
      'transformers.align-and-fill.previous-hint',
      'Carry each measurement forward for up to the maximum gap.'
    ),
    next: t('transformers.align-and-fill.next-hint', 'Use the next measurement only if it is within the maximum gap.'),
    zero: t('transformers.align-and-fill.zero-hint', 'Use zero only between two measurements within the maximum gap.'),
  };
  return (
    <div data-testid={selectors.components.TransformTab.transformationEditor('Align and fill time series')}>
      <InlineFieldRow>
        <InlineField label={alignmentLabel} labelWidth={14}>
          <RadioButtonGroup<NonNullable<AlignAndFillOptions['alignment']>>
            aria-label={alignmentLabel}
            options={[
              { label: t('transformers.align-and-fill.observed', 'Observed timestamps'), value: 'observed' },
              { label: t('transformers.align-and-fill.fixed', 'Fixed interval'), value: 'fixed' },
            ]}
            value={alignment}
            onChange={(alignment) => onChange({ ...options, alignment })}
          />
        </InlineField>
        {alignment === 'fixed' && (
          <DurationField
            label={t('transformers.align-and-fill.interval', 'Interval')}
            value={interval}
            onChange={(interval) => onChange({ ...options, interval })}
          />
        )}
      </InlineFieldRow>
      <InlineFieldRow>
        <InlineField label={methodLabel} labelWidth={14}>
          <RadioButtonGroup<NonNullable<AlignAndFillOptions['method']>>
            aria-label={methodLabel}
            options={[
              { label: t('transformers.align-and-fill.linear', 'Linear'), value: 'linear' },
              { label: t('transformers.align-and-fill.previous', 'Previous'), value: 'previous' },
              { label: t('transformers.align-and-fill.next', 'Next'), value: 'next' },
              { label: t('transformers.align-and-fill.zero', 'Zero'), value: 'zero' },
            ]}
            value={method}
            onChange={(method) => onChange({ ...options, method })}
          />
        </InlineField>
      </InlineFieldRow>
      <InlineFieldRow>
        {method === 'linear' && (
          <InlineField label={limitLabel} labelWidth={14}>
            <RadioButtonGroup<'gap' | 'age'>
              aria-label={limitLabel}
              options={[
                { label: t('transformers.align-and-fill.gap-length', 'Gap length'), value: 'gap' },
                { label: t('transformers.align-and-fill.previous-sample-age', 'Previous sample age'), value: 'age' },
              ]}
              value={byAge ? 'age' : 'gap'}
              onChange={(limit) => onChange({ ...options, maxPreviousSampleAge: limit === 'age' ? maxGap : undefined })}
            />
          </InlineField>
        )}
        <DurationField
          key={limitKey}
          label={
            byAge
              ? t('transformers.align-and-fill.max-age', 'Maximum age')
              : t('transformers.align-and-fill.max-gap', 'Maximum gap')
          }
          value={byAge ? maxPreviousSampleAge : maxGap}
          onChange={(value) => onChange({ ...options, [limitKey]: value })}
        />
      </InlineFieldRow>
      <Text color="secondary" variant="bodySmall">
        {alignment === 'fixed'
          ? t(
              'transformers.align-and-fill.fixed-hint',
              'Add regular timestamps from the first sample. Keep all original timestamps.'
            )
          : t('transformers.align-and-fill.observed-hint', 'Use timestamps from any selected series.')}{' '}
        {hints[method]}
      </Text>
    </div>
  );
}

export const getAlignAndFillTransformRegistryItem = (): TransformerRegistryItem<AlignAndFillOptions> => ({
  id: DataTransformerID.alignAndFill,
  editor: AlignAndFillTransformerEditor,
  transformation: transform,
  name: t('transformers.align-and-fill.name', 'Align and fill time series'),
  description: t(
    'transformers.align-and-fill.description',
    'Align time series and fill missing values before calculations.'
  ),
  help: getTransformationContent(DataTransformerID.alignAndFill).helperDocs,
  categories: new Set([TransformerCategory.Combine, TransformerCategory.Reformat]),
  tags: new Set(['interpolation', 'missing', 'null', 'gap']),
  imageDark: image,
  imageLight: image,
});
