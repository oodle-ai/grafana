package influxdb

import (
	"context"
	"testing"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"github.com/stretchr/testify/require"

	"github.com/grafana/grafana/pkg/infra/httpclient"
	"github.com/grafana/grafana/pkg/tsdb/influxdb/fsql"
	"github.com/grafana/grafana/pkg/tsdb/influxdb/models"
	"github.com/grafana/grafana/pkg/tsdb/netguard/netguardtest"
)

func TestInternalAddressGuardFlightSQL(t *testing.T) {
	netguardtest.Run(t, func(ctx context.Context, addr string) {
		inst, err := newInstanceSettings(httpclient.NewProvider())(ctx, backend.DataSourceInstanceSettings{
			UID: "ds", URL: "http://" + addr, JSONData: []byte(`{"version":"SQL","insecureGrpc":true}`),
		})
		require.NoError(t, err)
		_, _ = fsql.Query(ctx, inst.(*models.DatasourceInfo), backend.QueryDataRequest{Queries: []backend.DataQuery{
			{RefID: "A", JSON: []byte(`{"rawSql":"select 1","format":"table"}`)},
		}})
	})
}
