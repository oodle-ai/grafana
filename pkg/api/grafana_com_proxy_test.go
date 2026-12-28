package api

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/grafana/grafana/pkg/infra/log"
)

func TestReverseProxyGnetReqHeaders(t *testing.T) {
	var got http.Header
	server := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		got = r.Header
	}))
	defer server.Close()

	req := httptest.NewRequest(http.MethodGet, "/api/gnet/dashboards/1", nil)
	for _, name := range []string{"Cookie", "Authorization", "X-Webauth-User", "X-Grafana-Org-Id", "X-User-Email"} {
		req.Header.Set(name, "private")
	}
	req.Header.Set("Accept", "application/json")

	ReverseProxyGnetReq(log.NewNopLogger(), "dashboards/1", "1.0.0", server.URL, "").ServeHTTP(httptest.NewRecorder(), req)

	require.Equal(t, "application/json", got.Get("Accept"))
	require.Equal(t, "1.0.0", got.Get("grafana-version"))
	for name, values := range got {
		require.NotContains(t, values, "private", name)
	}
}
