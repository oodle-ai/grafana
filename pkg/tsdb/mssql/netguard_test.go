package mssql

import (
	"context"
	"net"
	"testing"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
	mssql "github.com/microsoft/go-mssqldb"
	"github.com/stretchr/testify/require"

	"github.com/grafana/grafana/pkg/setting"
	"github.com/grafana/grafana/pkg/tsdb/mssql/sqleng"
	"github.com/grafana/grafana/pkg/tsdb/netguard"
	"github.com/grafana/grafana/pkg/tsdb/netguard/netguardtest"
)

func TestInternalAddressGuard(t *testing.T) {
	netguardtest.Run(t, func(ctx context.Context, addr string) {
		inst, err := NewInstanceSettings(setting.NewCfg(), backend.NewLoggerWith("logger", "test"))(ctx, backend.DataSourceInstanceSettings{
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

// The driver must give the dialer the host name, or a datasource in the list
// of allowed UIDs cannot reach its allowed host.
func TestInternalAddressGuardAllowedHost(t *testing.T) {
	guard := netguard.New(true, []string{"allowed"}, []string{"localhost"})
	for uid, connects := range map[string]bool{"allowed": true, "other": false} {
		l := netguardtest.Listen(t)
		_, port, err := net.SplitHostPort(l.Addr)
		require.NoError(t, err)
		connector, err := mssql.NewConnector("server=localhost;port=" + port + ";user id=u;password=p;encrypt=disable;dial timeout=5")
		require.NoError(t, err)
		connector.Dialer = guardedDialer{guard.Dialer(uid, 0, 0)}

		_, err = connector.Connect(context.Background())
		require.Error(t, err)
		if connects {
			require.NotErrorIs(t, err, netguard.ErrInternalAddress)
			require.Positive(t, l.Count.Load())
		} else {
			require.ErrorIs(t, err, netguard.ErrInternalAddress)
			require.Zero(t, l.Count.Load())
		}
	}
}
