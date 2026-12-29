package mysql

import (
	"context"
	"testing"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"github.com/stretchr/testify/require"

	"github.com/grafana/grafana/pkg/tsdb/mysql/sqleng"
	"github.com/grafana/grafana/pkg/tsdb/netguard/netguardtest"
)

func TestInternalAddressGuard(t *testing.T) {
	netguardtest.Run(t, func(ctx context.Context, addr string) {
		inst, err := NewInstanceSettings(backend.NewLoggerWith("logger", "test"))(ctx, backend.DataSourceInstanceSettings{
			UID: "ds", URL: addr, User: "u", JSONData: []byte(`{"database":"d"}`),
		})
		require.NoError(t, err)
		res, err := inst.(*sqleng.DataSourceHandler).CheckHealth(ctx, &backend.CheckHealthRequest{
			PluginContext: backend.PluginContext{User: &backend.User{}, DataSourceInstanceSettings: &backend.DataSourceInstanceSettings{JSONData: []byte("{}")}},
		})
		require.NoError(t, err)
		require.Equal(t, backend.HealthStatusError, res.Status)
	})
}

func TestWithDefaultPort(t *testing.T) {
	require.Equal(t, "db.example.com:3306", withDefaultPort("db.example.com"))
	require.Equal(t, "db.example.com:3307", withDefaultPort("db.example.com:3307"))
}
