import { advanceTo, clear } from 'jest-date-mock';

import { dateTime } from '@grafana/data';
import {
  SceneCanvasText,
  SceneFlexItem,
  SceneFlexLayout,
  SceneTimeRange,
  SceneVariableSet,
  TestVariable,
} from '@grafana/scenes';

import { activateFullSceneTree } from '../../utils/test-utils';

import { PanelTimeRange } from './PanelTimeRange';

describe('PanelTimeRange', () => {
  const fakeCurrentDate = dateTime('2019-02-11T19:00:00.000Z').toDate();

  beforeAll(() => {
    advanceTo(fakeCurrentDate);
  });

  afterAll(() => {
    clear();
  });

  it('should apply relative time override', () => {
    const panelTime = new PanelTimeRange({ timeFrom: '2h' });

    buildAndActivateSceneFor(panelTime);

    expect(panelTime.state.value.from.toISOString()).toBe('2019-02-11T17:00:00.000Z');
    expect(panelTime.state.value.to.toISOString()).toBe(fakeCurrentDate.toISOString());
    expect(panelTime.state.value.raw.from).toBe('now-2h');
    expect(panelTime.state.timeInfo).toBe('Last 2 hours');
  });

  it('uses the selected end when the relative range ends in the past', () => {
    const panel = new PanelTimeRange({ timeFrom: 'end-4h' });
    buildAndActivateSceneFor(panel, new SceneTimeRange({ from: 'now-12h', to: 'now-6h' }));

    expect(panel.state.value.from.toISOString()).toBe('2019-02-11T09:00:00.000Z');
    expect(panel.state.value.to.toISOString()).toBe('2019-02-11T13:00:00.000Z');
    expect(panel.state.timeInfo).toBe('4 hours to time range end');
  });

  it('uses the full panel duration after a zoom into a shorter absolute range', () => {
    const parent = new SceneTimeRange({ timeZone: 'utc' });
    const panel = new PanelTimeRange({ timeFrom: 'end-4h' });
    buildAndActivateSceneFor(panel, parent);
    const from = dateTime('2025-04-16T05:00:00Z');
    const to = dateTime('2025-04-16T06:00:00Z');
    parent.onTimeRangeChange({ from, to, raw: { from, to } });

    expect(panel.state.value.from.toISOString()).toBe('2025-04-16T02:00:00.000Z');
    expect(panel.state.value.to.toISOString()).toBe('2025-04-16T06:00:00.000Z');
    expect(panel.state.value.raw.from).toBe(panel.state.value.from);
    expect(panel.state.value.raw.to).toBe(panel.state.value.to);
  });

  it('keeps the existing absolute selection for an ordinary relative override', () => {
    const panel = new PanelTimeRange({ timeFrom: '4h' });
    const parent = new SceneTimeRange({ from: '2025-04-16T00:00:00Z', to: '2025-04-16T06:00:00Z' });
    buildAndActivateSceneFor(panel, parent);

    expect(panel.state.value).toEqual(parent.state.value);
    expect(panel.state.timeInfo).toBe('');
  });

  it('applies the shift after the override and compares the shifted range', () => {
    const panel = new PanelTimeRange({ timeFrom: 'end-1h', timeShift: '1d', compareWith: '1w' });
    buildAndActivateSceneFor(panel, new SceneTimeRange({ from: 'now-12h', to: 'now-6h' }));

    expect(panel.state.value.from.toISOString()).toBe('2019-02-10T12:00:00.000Z');
    expect(panel.state.value.to.toISOString()).toBe('2019-02-10T13:00:00.000Z');
    expect(panel.state.timeInfo).toBe('1 hour to time range end + timeshift -1d + compared to week before');
  });

  it('resolves variables before it selects the end of the range', () => {
    const interval = new TestVariable({ name: 'interval', value: 'end-1h' });
    const panel = new PanelTimeRange({ timeFrom: '$interval' });
    const scene = new SceneFlexLayout({
      $variables: new SceneVariableSet({ variables: [interval] }),
      $timeRange: new SceneTimeRange({ from: 'now-12h', to: 'now-6h' }),
      children: [new SceneFlexItem({ body: new SceneCanvasText({ text: 'test', $timeRange: panel }) })],
    });
    activateFullSceneTree(scene);
    expect(panel.state.value.from.toISOString()).toBe('2019-02-11T12:00:00.000Z');
    interval.setState({ value: 'end-4h' });
    panel.forceRender();
    expect(panel.state.value.from.toISOString()).toBe('2019-02-11T09:00:00.000Z');
    expect(panel.state.timeInfo).toBe('4 hours to time range end');
  });

  it('should apply time shift', () => {
    const panelTime = new PanelTimeRange({ timeShift: '2h' });

    buildAndActivateSceneFor(panelTime);

    expect(panelTime.state.value.from.toISOString()).toBe('2019-02-11T11:00:00.000Z');
    expect(panelTime.state.value.to.toISOString()).toBe('2019-02-11T17:00:00.000Z');
    expect(panelTime.state.timeInfo).toBe('Timeshift -2h');
  });

  it('should apply both relative time and time shift', () => {
    const panelTime = new PanelTimeRange({ timeFrom: '2h', timeShift: '2h' });

    buildAndActivateSceneFor(panelTime);

    expect(panelTime.state.value.from.toISOString()).toBe('2019-02-11T15:00:00.000Z');
    expect(panelTime.state.timeInfo).toBe('Last 2 hours + timeshift -2h');
  });

  it('should add time comparison to timeInfo', () => {
    const panelTime = new PanelTimeRange({ compareWith: '1d' });

    buildAndActivateSceneFor(panelTime);

    expect(panelTime.state.timeInfo).toBe('Compared to day before');
  });

  it('should add time override and time comparison to timeInfo', () => {
    const panelTime = new PanelTimeRange({ timeFrom: '1h', compareWith: '1d' });

    buildAndActivateSceneFor(panelTime);

    expect(panelTime.state.timeInfo).toBe('Last 1 hour + compared to day before');
  });

  it('should update timeInfo when timeShift and timeFrom are variable expressions', async () => {
    const customTimeFrom = new TestVariable({
      name: 'testFrom',
      value: '10s',
    });
    const customTimeShift = new TestVariable({
      name: 'testShift',
      value: '20s',
    });
    const panelTime = new PanelTimeRange({ timeFrom: '$testFrom', timeShift: '$testShift' });
    const panel = new SceneCanvasText({ text: 'Hello', $timeRange: panelTime });
    const scene = new SceneFlexLayout({
      $variables: new SceneVariableSet({
        variables: [customTimeFrom, customTimeShift],
      }),
      $timeRange: new SceneTimeRange({ from: 'now-6h', to: 'now' }),
      children: [new SceneFlexItem({ body: panel })],
    });
    activateFullSceneTree(scene);

    expect(panelTime.state.timeInfo).toBe('Last 10 seconds + timeshift -20s');

    customTimeFrom.setState({ value: '15s' });
    customTimeShift.setState({ value: '25s' });

    panelTime.forceRender();

    expect(panelTime.state.timeInfo).toBe('Last 15 seconds + timeshift -25s');
  });

  it('should update panelTimeRange from/to based on scene timeRange on activate', () => {
    const panelTime = new PanelTimeRange({});
    const panel = new SceneCanvasText({ text: 'Hello', $timeRange: panelTime });
    const scene = new SceneFlexLayout({
      $timeRange: new SceneTimeRange({ from: 'now-12h', to: 'now-2h' }),
      children: [new SceneFlexItem({ body: panel })],
    });
    activateFullSceneTree(scene);

    expect(panelTime.state.from).toBe('now-12h');
    expect(panelTime.state.to).toBe('now-2h');
  });

  it('should properly apply timeZone', () => {
    const panelTime = new PanelTimeRange({ timeFrom: '2h' });

    const panel = new SceneCanvasText({ text: 'Hello', $timeRange: panelTime });
    const scene = new SceneFlexLayout({
      $timeRange: new SceneTimeRange({ from: 'now-6h', to: 'now', timeZone: 'utc' }),
      children: [new SceneFlexItem({ body: panel })],
    });
    activateFullSceneTree(scene);

    expect(panelTime.state.value.from.format('Z')).toBe('+00:00'); // UTC
    expect(panelTime.state.value.to.format('Z')).toBe('+00:00'); // UTC
  });

  it('should handle invalid time reference in timeShift', () => {
    const panelTime = new PanelTimeRange({ timeShift: 'now-1d' });

    buildAndActivateSceneFor(panelTime);

    expect(panelTime.state.timeInfo).toBe('invalid timeshift');
    // Should not be affected by invalid timeShift
    expect(panelTime.state.from).toBe('now-6h');
    expect(panelTime.state.to).toBe('now');
  });

  it('should handle invalid time reference in timeShift combined with timeFrom', () => {
    const panelTime = new PanelTimeRange({
      timeFrom: 'now-2h',
      timeShift: 'now-1d',
    });

    buildAndActivateSceneFor(panelTime);

    expect(panelTime.state.timeInfo).toBe('invalid timeshift');
    // Should not be affected by invalid timeShift
    expect(panelTime.state.from).toBe('now-2h');
    expect(panelTime.state.to).toBe('now');
  });
});

function buildAndActivateSceneFor(
  panelTime: PanelTimeRange,
  parent = new SceneTimeRange({ from: 'now-6h', to: 'now' })
) {
  const panel = new SceneCanvasText({ text: 'Hello', $timeRange: panelTime });
  const scene = new SceneFlexLayout({
    $timeRange: parent,
    children: [new SceneFlexItem({ body: panel })],
  });
  activateFullSceneTree(scene);
}
