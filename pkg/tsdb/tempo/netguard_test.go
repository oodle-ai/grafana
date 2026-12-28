package tempo

import (
	"context"
	"testing"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"github.com/stretchr/testify/require"

	"github.com/grafana/grafana-plugin-sdk-go/backend/httpclient"
	"github.com/grafana/tempo/pkg/tempopb"

	"github.com/grafana/grafana/pkg/tsdb/netguard/netguardtest"
)

func TestInternalAddressGuardStreaming(t *testing.T) {
	netguardtest.Run(t, func(ctx context.Context, addr string) {
		client, err := newGrpcClient(ctx, backend.DataSourceInstanceSettings{UID: "ds", URL: "http://" + addr}, httpclient.Options{})
		require.NoError(t, err)
		stream, err := client.Search(ctx, &tempopb.SearchRequest{})
		if err == nil {
			_, err = stream.Recv()
		}
		require.Error(t, err)
	})
}
