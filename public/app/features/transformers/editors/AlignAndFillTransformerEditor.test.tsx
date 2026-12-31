import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';

import { AlignAndFillOptions } from '@grafana/data';

import { AlignAndFillTransformerEditor } from './AlignAndFillTransformerEditor';

function Editor() {
  const [options, setOptions] = useState<AlignAndFillOptions>({});
  return (
    <>
      <AlignAndFillTransformerEditor input={[]} options={options} onChange={setOptions} />
      <output>{JSON.stringify(options)}</output>
    </>
  );
}

it('defaults to observed timestamps and linear interpolation over at most five minutes', () => {
  render(<Editor />);
  expect(screen.getByRole('radio', { name: 'Observed timestamps' })).toBeChecked();
  expect(screen.getByRole('radio', { name: 'Linear' })).toBeChecked();
  expect(screen.getByRole('textbox', { name: 'Maximum gap' })).toHaveValue('5m');
  expect(screen.queryByRole('textbox', { name: 'Interval' })).not.toBeInTheDocument();
});

it('retains the selected fill method and interval when the alignment changes', async () => {
  const user = userEvent.setup();
  render(<Editor />);
  await user.click(screen.getByRole('radio', { name: 'Fixed interval' }));
  const interval = screen.getByRole('textbox', { name: 'Interval' });
  await user.clear(interval);
  await user.type(interval, '30s');
  await user.click(screen.getByRole('radio', { name: 'Previous' }));
  await user.click(screen.getByRole('radio', { name: 'Observed timestamps' }));
  await user.click(screen.getByRole('radio', { name: 'Fixed interval' }));
  expect(screen.getByRole('radio', { name: 'Previous' })).toBeChecked();
  expect(screen.getByRole('textbox', { name: 'Interval' })).toHaveValue('30s');
});

it('keeps the last valid maximum gap until the new duration is valid', async () => {
  const user = userEvent.setup();
  render(<Editor />);
  const gap = screen.getByRole('textbox', { name: 'Maximum gap' });
  await user.clear(gap);
  await user.type(gap, '2m');
  await user.clear(gap);
  await user.type(gap, '0s');
  expect(screen.getByText(/Enter a positive duration/)).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('{"maxGap":"2m"}');
  await user.clear(gap);
  await user.type(gap, '10s');
  expect(screen.getByRole('status')).toHaveTextContent('{"maxGap":"10s"}');
  expect(screen.queryByText(/Enter a positive duration/)).not.toBeInTheDocument();
});
