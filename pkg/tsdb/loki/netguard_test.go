package loki

import (
	"context"
	"testing"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"github.com/stretchr/testify/require"

	"github.com/grafana/grafana/pkg/infra/httpclient"
	"github.com/grafana/grafana/pkg/tsdb/netguard/netguardtest"
)

func TestInternalAddressGuardStreaming(t *testing.T) {
	netguardtest.Run(t, func(ctx context.Context, addr string) {
		inst, err := newInstanceSettings(httpclient.NewProvider())(ctx, backend.DataSourceInstanceSettings{
			UID: "ds", URL: "http://" + addr, JSONData: []byte(`{}`),
		})
		require.NoError(t, err)
		_, resp, err := websocketDialer(inst.(*datasourceInfo)).DialContext(ctx, "ws://"+addr+"/loki/api/v2alpha/tail", nil)
		if resp != nil {
			_ = resp.Body.Close()
		}
		require.Error(t, err)
	})
}
