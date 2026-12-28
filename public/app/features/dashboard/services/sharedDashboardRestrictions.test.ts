import {
  ActionType,
  Field,
  FieldType,
  HttpRequestMethod,
  PanelPlugin,
  PanelPluginMeta,
  toDataFrame,
} from '@grafana/data';
import { locationService, setBackendSrv } from '@grafana/runtime';
import config, { getConfig } from 'app/core/config';
import { backendSrv } from 'app/core/services/backend_srv';
import { getActions } from 'app/features/actions/utils';
import {
  importPanelPlugin,
  importPanelPluginFromMeta,
  syncGetPanelPlugin,
} from 'app/features/plugins/importPanelPlugin';
import { pluginImporter } from 'app/features/plugins/importer/pluginImporter';
import { callApi } from 'app/plugins/panel/canvas/editor/element/utils';

import { DashboardLoaderSrv } from './DashboardLoaderSrv';
import { getDashboardSnapshotSrv } from './SnapshotSrv';
import {
  isPanelAllowed,
  isSharedDashboardRestricted,
  page,
  resetSharedDashboardRestrictions,
  restrictSharedDashboard,
} from './sharedDashboardRestrictions';

const meta = (id: string, module: string) => ({ id, module }) as PanelPluginMeta;
const core = meta('text', 'core:plugin/text');
const external = meta('script-panel', 'public/plugins/script-panel/module.js');
const approved = meta('approved-panel', 'public/plugins/approved-panel/module.js');

const field: Field = { name: 'v', type: FieldType.number, config: {}, values: [1] };
const actions = [
  {
    title: 'run',
    type: ActionType.Fetch,
    [ActionType.Fetch]: { url: '/api/test', method: HttpRequestMethod.POST },
  },
];
const modelsOfActions = () =>
  getActions(toDataFrame({ fields: [field] }), field, {}, (v) => v, actions, { valueRowIndex: 0 });

describe('sharedDashboardRestrictions', () => {
  const panels = config.panels;

  beforeEach(() => {
    setBackendSrv(backendSrv);
    resetSharedDashboardRestrictions();
    config.restrictSharedDashboards = true;
    config.sharedDashboardsAllowedPanels = ['approved-panel'];
    config.disableSanitizeHtml = true;
    config.panels = { text: core, 'script-panel': external, 'approved-panel': approved };
    window.grafanaBootData!.settings.disableSanitizeHtml = true;
    jest.spyOn(pluginImporter, 'importPanel').mockImplementation(async () => new PanelPlugin(null));
    jest.spyOn(pluginImporter, 'getPanel').mockReturnValue(new PanelPlugin(null));
  });

  afterEach(() => {
    jest.restoreAllMocks();
    config.panels = panels;
  });

  it('changes nothing for a normal dashboard', async () => {
    expect(isSharedDashboardRestricted()).toBe(false);
    expect(config.disableSanitizeHtml).toBe(true);
    expect(isPanelAllowed(external)).toBe(true);
    expect(modelsOfActions()).toHaveLength(1);
    await expect(importPanelPlugin('script-panel')).resolves.toBeDefined();
  });

  it('changes nothing when the setting is off', () => {
    config.restrictSharedDashboards = false;
    restrictSharedDashboard();

    expect(config.disableSanitizeHtml).toBe(true);
    expect(isPanelAllowed(external)).toBe(true);
  });

  it('sanitizes HTML in each copy of the config', () => {
    restrictSharedDashboard();

    expect(config.disableSanitizeHtml).toBe(false);
    expect(getConfig().disableSanitizeHtml).toBe(false);
    expect(window.grafanaBootData?.settings.disableSanitizeHtml).toBe(false);
  });

  it('refuses an external panel, also one that is in the cache', async () => {
    await importPanelPlugin('script-panel');
    restrictSharedDashboard();

    expect(() => importPanelPlugin('script-panel')).toThrow('not available in a shared dashboard');
    expect(() => importPanelPluginFromMeta(external)).toThrow('not available in a shared dashboard');
    expect(syncGetPanelPlugin('script-panel')).toBeUndefined();
  });

  it('shows the built-in panels and the approved panels', async () => {
    restrictSharedDashboard();

    await expect(importPanelPlugin('text')).resolves.toBeDefined();
    await expect(importPanelPlugin('approved-panel')).resolves.toBeDefined();
    expect(syncGetPanelPlugin('text')).toBeDefined();
  });

  it('sends no request from a button', () => {
    const fetch = jest.spyOn(backendSrv, 'fetch');
    restrictSharedDashboard();

    expect(modelsOfActions()).toEqual([]);
    callApi({ endpoint: '/api/test', method: HttpRequestMethod.POST } as Parameters<typeof callApi>[0]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['/dashboard/snapshot/other', false],
    ['/dashboard/snapshot/key?viewPanel=1', false],
    ['/public-dashboards/token', false],
    ['/d/token', true],
    ['/dashboard/snapshots', true],
    ['/', true],
  ])('navigation to %s loads the page again: %s', (url, reloads) => {
    const reload = jest.spyOn(page, 'reload').mockImplementation(() => {});
    locationService.push('/dashboard/snapshot/key');
    restrictSharedDashboard();
    locationService.push(url);

    expect(reload).toHaveBeenCalledTimes(reloads ? 1 : 0);
    // Only the page load ends the restrictions.
    expect(isSharedDashboardRestricted()).toBe(true);
    expect(isPanelAllowed(external)).toBe(false);
  });

  it('does not load the page again after a normal dashboard', () => {
    const reload = jest.spyOn(page, 'reload').mockImplementation(() => {});
    locationService.push('/d/a');
    locationService.push('/d/b');

    expect(reload).not.toHaveBeenCalled();
  });

  it.each([
    ['public dashboard', () => new DashboardLoaderSrv().loadDashboard('public', undefined, 'token')],
    ['snapshot', () => getDashboardSnapshotSrv().getSnapshot('key')],
  ])('restricts the page before it loads a %s', async (_, load) => {
    jest.spyOn(backendSrv, 'get').mockImplementation(async () => {
      expect(isSharedDashboardRestricted()).toBe(true);
      return { dashboard: { uid: 'a' }, meta: {} };
    });

    await load();
    expect(backendSrv.get).toHaveBeenCalled();
  });
});
