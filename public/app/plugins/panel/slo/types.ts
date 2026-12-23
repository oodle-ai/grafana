export const SLO_WINDOWS = ['7d', '30d', '90d'] as const;

export type SloSort = 'status' | 'budget' | 'target' | 'name';

export interface Options {
  /** One SLO, or all SLOs that a search finds. */
  show: 'one' | 'list';
  /** The ID of the SLO. It can be a dashboard variable. */
  sloId?: string;
  /** The windows of the SLO to show. Empty: all of them. */
  windows?: string[];
  /** The whole SLO, its groups, or the two. */
  view: 'overall' | 'groups' | 'both';
  showErrorBudget: boolean;
  /** A search on the tags and the names, such as `env:prod team:web`. */
  search: string;
  sortBy: SloSort;
  sortDesc: boolean;
  limit: number;
}

export const defaultOptions: Options = {
  show: 'one',
  view: 'overall',
  showErrorBudget: true,
  search: '',
  sortBy: 'status',
  sortDesc: false,
  limit: 100,
};
