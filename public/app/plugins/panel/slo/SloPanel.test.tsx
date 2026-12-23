import { render, screen } from '@testing-library/react';

import { getDefaultTimeRange, PanelProps } from '@grafana/data';

import { SloPanel } from './SloPanel';
import { Slo, toStatus } from './slos';
import { defaultOptions, Options } from './types';
import { SlosResult, useSlos } from './useSlos';

jest.mock('./useSlos', () => ({ useSlos: jest.fn() }));

const slo = (id: string, current: number): Slo => ({
  id,
  name: `SLO ${id}`,
  windows: [toStatus('7d', current, 0.99, null), toStatus('30d', 0.995, 0.99, null)],
  groups: [{ name: 'region:eu', ...toStatus('7d', 0.5, 0.99, null) }],
});

function show(options: Partial<Options>, result: SlosResult) {
  jest.mocked(useSlos).mockReturnValue(result);
  const props = {
    options: { ...defaultOptions, ...options },
    timeRange: getDefaultTimeRange(),
    timeZone: 'utc',
    width: 400,
    height: 300,
    replaceVariables: (text: string) => text.replace('$slo', 'a'),
  } as unknown as PanelProps<Options>;
  return render(<SloPanel {...props} />);
}

describe('SloPanel', () => {
  it('shows each window of the SLO, or only those that the user selects', () => {
    const { unmount } = show({ sloId: '$slo' }, { slos: [slo('a', 0.98)] });
    expect(screen.getByText('Past 7 days')).toBeInTheDocument();
    expect(screen.getByText('98%')).toBeInTheDocument();
    expect(screen.getByText('-100%')).toBeInTheDocument();
    expect(screen.getByText('Past 30 days')).toBeInTheDocument();
    // The SLO page is outside the frame of Grafana.
    expect(screen.getByRole('link', { name: 'SLO a' })).toHaveAttribute('target', '_top');
    unmount();

    show({ sloId: 'a', windows: ['30d'] }, { slos: [slo('a', 0.98)] });
    expect(screen.queryByText('Past 7 days')).not.toBeInTheDocument();
  });

  it('shows the groups', () => {
    show({ sloId: 'a', view: 'groups' }, { slos: [slo('a', 0.98)] });
    expect(screen.getByText('region:eu')).toBeInTheDocument();
    expect(screen.queryByText('Past 30 days')).not.toBeInTheDocument();
  });

  it('shows the worst SLOs of a list first, up to the limit', () => {
    show({ show: 'list', limit: 2 }, { slos: [slo('a', 0.999), slo('b', 0.5), slo('c', 0.98)] });
    expect(screen.getAllByRole('link').map((e) => e.textContent)).toEqual(['SLO b', 'SLO c']);
    expect(screen.getByText('Showing 2 of 3 SLOs')).toBeInTheDocument();
  });

  it('does not read any SLO for a search that it cannot apply', () => {
    show({ show: 'list', search: 'env:a OR env:b' }, { slos: [] });
    expect(screen.getByText(/The search cannot use/)).toBeInTheDocument();
    expect(jest.mocked(useSlos).mock.lastCall?.[0]).toEqual([]);
  });

  it.each([
    [{}, {}, 'Select an SLO in the panel options.'],
    [{ sloId: 'x' }, { slos: [] }, 'This SLO has no data in Oodle yet.'],
    [{ sloId: 'x' }, { error: 'Query failed' }, 'Query failed'],
    [{ show: 'list' }, { slos: [] }, 'No SLO matches the search.'],
  ] satisfies Array<[Partial<Options>, SlosResult, string]>)('says why it is empty', (options, result, text) => {
    show(options, result);
    expect(screen.getByText(text)).toBeInTheDocument();
  });
});
