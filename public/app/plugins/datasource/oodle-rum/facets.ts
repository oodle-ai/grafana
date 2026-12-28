/**
 * RUM fields that the Oodle API reads, by the names of the RUM page's
 * filters. Any other name is a tag or a custom event property.
 */
export const TEXT_FACETS = [
  'event_type',
  'service',
  'environment',
  'version',
  'session_id',
  'view_url_path_group',
  'view_url_path',
  'view_url_host',
  'view_name',
  'view_loading_type',
  'user_id',
  'user_email',
  'user_name',
  'device_type',
  'browser_name',
  'os_name',
  'geo_country',
  'geo_city',
  'error_message',
  'error_type',
  'error_source',
  'resource_url_host',
  'resource_url_path',
  'resource_method',
  'resource_type',
  'action_type',
  'action_name',
  'action_target_name',
  'custom_event_name',
  'frustration_type',
];

/** Fields with numbers. Durations are in ms. */
export const NUMBER_FACETS = [
  'view_loading_time_ms',
  'view_time_spent_ms',
  'lcp_ms',
  'fcp_ms',
  'inp_ms',
  'cls',
  'view_error_count',
  'view_action_count',
  'resource_duration_ms',
  'resource_size',
  'resource_status_code',
];

export const AGGREGATIONS = [
  { value: 'count', label: 'Count' },
  { value: 'unique_count', label: 'Unique count' },
  { value: 'avg', label: 'Avg' },
  { value: 'sum', label: 'Sum' },
  { value: 'min', label: 'Min' },
  { value: 'max', label: 'Max' },
  { value: 'p50', label: 'p50' },
  { value: 'p75', label: 'p75' },
  { value: 'p90', label: 'p90' },
  { value: 'p95', label: 'p95' },
  { value: 'p98', label: 'p98' },
  { value: 'p99', label: 'p99' },
];
