import { DataSourcePlugin } from '@grafana/data';

import { ConfigEditor } from './ConfigEditor';
import { QueryEditor } from './QueryEditor';
import { RumDatasource } from './datasource';
import { RumOptions, RumQuery } from './types';

export const plugin = new DataSourcePlugin<RumDatasource, RumQuery, RumOptions>(RumDatasource)
  .setConfigEditor(ConfigEditor)
  .setQueryEditor(QueryEditor);
