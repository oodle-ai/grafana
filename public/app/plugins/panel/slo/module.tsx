import { PanelPlugin } from '@grafana/data';

import { SloPanel } from './SloPanel';
import { SloPicker } from './SloPicker';
import { windowName } from './slos';
import { defaultOptions, Options, SLO_WINDOWS } from './types';

const isOne = (options: Options) => options.show === 'one';
const isList = (options: Options) => options.show === 'list';

export const plugin = new PanelPlugin<Options>(SloPanel).setPanelOptions((builder) => {
  builder
    .addRadio({
      path: 'show',
      name: 'Widget',
      defaultValue: defaultOptions.show,
      settings: {
        options: [
          { value: 'one', label: 'SLO' },
          { value: 'list', label: 'SLO list' },
        ],
      },
    })
    .addCustomEditor({
      id: 'sloId',
      path: 'sloId',
      name: 'Select an SLO',
      editor: SloPicker,
      showIf: isOne,
    })
    .addMultiSelect({
      path: 'windows',
      name: 'Time windows',
      description: 'Up to 3. Empty: all windows of the SLO',
      settings: { options: SLO_WINDOWS.map((value) => ({ value, label: windowName(value) })) },
      showIf: isOne,
    })
    .addBooleanSwitch({
      path: 'showErrorBudget',
      name: 'Show error budget',
      defaultValue: defaultOptions.showErrorBudget,
    })
    .addRadio({
      path: 'view',
      name: 'View mode',
      defaultValue: defaultOptions.view,
      settings: {
        options: [
          { value: 'overall', label: 'Overall' },
          { value: 'groups', label: 'Groups' },
          { value: 'both', label: 'Both' },
        ],
      },
      showIf: isOne,
    })
    .addTextInput({
      path: 'search',
      name: 'Filter SLOs',
      description: 'Tags and names, such as env:prod -team:payments service:(web-* OR api). Empty: all SLOs',
      defaultValue: defaultOptions.search,
      showIf: isList,
    })
    .addSelect({
      path: 'sortBy',
      name: 'Sort by',
      defaultValue: defaultOptions.sortBy,
      settings: {
        options: [
          { value: 'status', label: 'Status' },
          { value: 'budget', label: 'Error budget left' },
          { value: 'target', label: 'Target' },
          { value: 'name', label: 'Name' },
        ],
      },
      showIf: isList,
    })
    .addRadio({
      path: 'sortDesc',
      name: 'Order',
      defaultValue: defaultOptions.sortDesc,
      settings: {
        options: [
          { value: true, label: 'Descending' },
          { value: false, label: 'Ascending' },
        ],
      },
      showIf: isList,
    })
    .addNumberInput({
      path: 'limit',
      name: 'Limit results to',
      defaultValue: defaultOptions.limit,
      settings: { min: 1, max: 1000, integer: true },
      showIf: isList,
    });
});
