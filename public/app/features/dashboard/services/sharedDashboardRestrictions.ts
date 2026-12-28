import { PanelPluginMeta } from '@grafana/data';
import { config, updateConfig } from 'app/core/config';

const CORE_PLUGIN_MODULE_PREFIX = 'core:plugin/';

let restricted = false;

/**
 * Call this before the app loads a public dashboard or a snapshot.
 *
 * The author of a shared dashboard can be in a different organization from the
 * person who opens it. Code from that dashboard would run in the session of
 * the person who opens it.
 *
 * The restrictions stay on until the page loads again. A reset on navigation
 * could come before the last render of the shared dashboard.
 */
export function restrictSharedDashboard() {
  if (!config.restrictSharedDashboards || restricted) {
    return;
  }

  restricted = true;

  // The code that sanitizes reads the setting from three objects: the
  // runtime config, the copy that updateConfig makes, and the boot data that
  // locationUtil holds.
  config.disableSanitizeHtml = false;
  updateConfig({ disableSanitizeHtml: false });
  if (window.grafanaBootData?.settings) {
    window.grafanaBootData.settings.disableSanitizeHtml = false;
  }
}

/** Reports whether the page has opened a shared dashboard with restrictions. */
export function isSharedDashboardRestricted(): boolean {
  return restricted;
}

/**
 * Reports whether the page can show this panel. An external panel can run code
 * from its options, so a shared dashboard gets only the panels that the server
 * settings allow.
 */
export function isPanelAllowed(meta: PanelPluginMeta): boolean {
  if (!restricted || meta.module?.startsWith(CORE_PLUGIN_MODULE_PREFIX)) {
    return true;
  }

  return (config.sharedDashboardsAllowedPanels ?? []).includes(meta.id);
}

/** Used for tests only */
export function resetSharedDashboardRestrictions() {
  restricted = false;
}
