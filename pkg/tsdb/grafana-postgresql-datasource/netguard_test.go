package postgres

import (
	"context"
	"testing"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"github.com/stretchr/testify/require"

	sqlengpgx "github.com/grafana/grafana/pkg/tsdb/grafana-postgresql-datasource/pgx"
	"github.com/grafana/grafana/pkg/tsdb/grafana-postgresql-datasource/sqleng"
	"github.com/grafana/grafana/pkg/tsdb/netguard/netguardtest"
)

func guardTestSettings(addr string) backend.DataSourceInstanceSettings {
	return backend.DataSourceInstanceSettings{
		UID: "ds", URL: addr, User: "u", JSONData: []byte(`{"database":"d","sslmode":"disable"}`),
	}
}

func TestInternalAddressGuard(t *testing.T) {
	netguardtest.Run(t, func(ctx context.Context, addr string) {
		inst, err := NewInstanceSettings(backend.NewLoggerWith("logger", "test"), t.TempDir())(ctx, guardTestSettings(addr))
		require.NoError(t, err)
		res, err := inst.(*sqleng.DataSourceHandler).CheckHealth(ctx, &backend.CheckHealthRequest{
			PluginContext: backend.PluginContext{User: &backend.User{}, DataSourceInstanceSettings: &backend.DataSourceInstanceSettings{JSONData: []byte("{}")}},
		})
		require.NoError(t, err)
		require.Equal(t, backend.HealthStatusError, res.Status)
	})
}

func TestInternalAddressGuardPGX(t *testing.T) {
	netguardtest.Run(t, func(ctx context.Context, addr string) {
		logger := backend.NewLoggerWith("logger", "test")
		dsInfo := sqleng.DataSourceInfo{JsonData: sqleng.JsonData{MaxOpenConns: 1, ConnMaxLifetime: 60}}
		var h *sqlengpgx.DataSourceHandler
		_, h, err := newPostgresPGX(ctx, "error", 100, dsInfo, "postgres://u@"+addr+"/d?sslmode=disable", logger, guardTestSettings(addr))
		require.NoError(t, err)
		res, err := h.CheckHealth(ctx, &backend.CheckHealthRequest{
			PluginContext: backend.PluginContext{User: &backend.User{}, DataSourceInstanceSettings: &backend.DataSourceInstanceSettings{JSONData: []byte("{}")}},
		})
		require.NoError(t, err)
		require.Equal(t, backend.HealthStatusError, res.Status)
	})
}

// A datasource that goes through an agent connects to the gateway, not to its
// URL. It must reach the gateway of the server settings and no other internal
// address, because the owner of the datasource can edit the stored one.
func TestInternalAddressGuardAgentGateway(t *testing.T) {
	for name, tc := range map[string]struct {
		agent, trusted bool
	}{
		"agent datasource, gateway of the server": {agent: true, trusted: true},
		"agent datasource, other address":         {agent: true, trusted: false},
		"datasource with no agent":                {agent: false, trusted: true},
	} {
		t.Run(name, func(t *testing.T) {
			l := netguardtest.Listen(t)
			gateway := "gateway.invalid:7000"
			if tc.trusted {
				gateway = l.Addr
			}
			settings := guardTestSettings(l.Addr)
			if tc.agent {
				settings.URL = "db.invalid:5432"
				settings.JSONData = []byte(`{"database":"d","sslmode":"disable","oodleAgentName":"a","oodleInstance":"i","oodlePgHost":"db.invalid:5432","oodleGatewayUrl":"` + l.Addr + `"}`)
			}
			ctx := netguardtest.ContextWithGateway(true, gateway)
			inst, err := NewInstanceSettings(backend.NewLoggerWith("logger", "test"), t.TempDir())(ctx, settings)
			require.NoError(t, err)
			_, err = inst.(*sqleng.DataSourceHandler).CheckHealth(ctx, &backend.CheckHealthRequest{
				PluginContext: backend.PluginContext{User: &backend.User{}, DataSourceInstanceSettings: &settings},
			})
			require.NoError(t, err)
			require.Equal(t, tc.agent && tc.trusted, l.Count.Load() > 0)
		})
	}
}
