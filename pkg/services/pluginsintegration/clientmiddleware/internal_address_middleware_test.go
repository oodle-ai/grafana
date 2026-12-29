package clientmiddleware

import (
	"context"
	"net/http"
	"testing"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"github.com/grafana/grafana-plugin-sdk-go/backend/handlertest"
	"github.com/stretchr/testify/require"

	"github.com/grafana/grafana/pkg/tsdb/netguard"
)

func TestInternalAddressMiddleware(t *testing.T) {
	guard := netguard.New(true, []string{"allowed"}, []string{"allowed.internal"})
	for name, tc := range map[string]struct {
		plugin, uid, url, json string
		refused                bool
	}{
		"external plugin, internal address":    {"external-datasource", "a", "http://10.0.0.1:9200", `{}`, true},
		"external plugin, public address":      {"external-datasource", "a", "https://8.8.8.8", `{}`, false},
		"external plugin, allowed datasource":  {"external-datasource", "allowed", "http://allowed.internal:8080", `{}`, false},
		"external plugin without a URL":        {"grafana-bigquery-datasource", "a", "", ``, false},
		"AWS endpoint, internal address":       {"cloudwatch", "a", "", `{"endpoint":"http://169.254.169.254"}`, true},
		"AWS endpoint in another case":         {"cloudwatch", "a", "", `{"Endpoint":"http://127.0.0.1"}`, true},
		"AWS without an endpoint":              {"cloudwatch", "a", "", `{"endpoint":""}`, false},
		"AWS proxy, internal address":          {"grafana-athena-datasource", "a", "", `{"proxyUrl":"http://10.0.0.1:3128"}`, true},
		"Google token address, internal":       {"grafana-bigquery-datasource", "a", "", `{"tokenUri":"http://10.0.0.1/token"}`, true},
		"Google token address, core":           {"stackdriver", "a", "", `{"tokenUri":"http://10.0.0.1/token"}`, true},
		"Google token address, other host":     {"stackdriver", "a", "", `{"tokenUri":"https://8.8.8.8/token"}`, true},
		"Google token address":                 {"stackdriver", "a", "", `{"tokenUri":"https://oauth2.googleapis.com/token"}`, false},
		"Google token address, old":            {"grafana-bigquery-datasource", "a", "", `{"tokenUri":"https://accounts.google.com/o/oauth2/token"}`, false},
		"Google name as a user name":           {"grafana-bigquery-datasource", "a", "", `{"tokenUri":"https://oauth2.googleapis.com@8.8.8.8/"}`, true},
		"Google name as a prefix":              {"grafana-bigquery-datasource", "a", "", `{"serviceEndpoint":"https://bigquery.googleapis.com.example.com/"}`, true},
		"AWS API endpoint":                     {"grafana-athena-datasource", "a", "", `{"endpoint":"https://athena.us-west-2.amazonaws.com"}`, false},
		"AWS API endpoint without a scheme":    {"cloudwatch", "a", "", `{"endpoint":"monitoring.eu-central-1.amazonaws.com"}`, false},
		"AWS load balancer":                    {"cloudwatch", "a", "", `{"endpoint":"https://a-1.us-west-2.elb.amazonaws.com"}`, true},
		"AWS bucket":                           {"cloudwatch", "a", "", `{"endpoint":"https://a.s3.us-west-2.amazonaws.com"}`, true},
		"AWS instance":                         {"cloudwatch", "a", "", `{"endpoint":"https://ec2-8-8-8-8.us-west-2.compute.amazonaws.com"}`, true},
		"same setting in another plugin":       {"grafana-opensearch-datasource", "a", "", `{"endpoint":"https://8.8.8.8"}`, false},
		"Google service endpoint, internal":    {"grafana-bigquery-datasource", "a", "", `{"serviceEndpoint":"http://10.0.0.1/"}`, true},
		"a bad value does not hide the next":   {"grafana-bigquery-datasource", "a", "", `{"endpoint":1,"tokenUri":"http://10.0.0.1/"}`, true},
		"external plugin, host setting":        {"external-datasource", "a", "", `{"host":"10.0.0.1"}`, true},
		"external plugin, server setting":      {"external-datasource", "a", "", `{"server":"127.0.0.1:9000"}`, true},
		"external plugin, URL setting":         {"external-datasource", "a", "", `{"url":"http://169.254.169.254/"}`, true},
		"external plugin, public host":         {"external-datasource", "a", "", `{"host":"8.8.8.8"}`, false},
		"external plugin with the socks proxy": {"external-datasource", "a", "http://10.0.0.1", `{"enableSecureSocksProxy":true}`, true},
		// The dialer of the plugin refuses the connection.
		"plugin with its own guard":                {"grafana-opensearch-datasource", "a", "http://10.0.0.1:9200", `{}`, false},
		"plugin with its own guard, other address": {"grafana-opensearch-datasource", "a", "", `{"proxyUrl":"http://10.0.0.1"}`, true},
		// The dialer of the core datasource refuses the connection.
		"core datasource": {"prometheus", "a", "http://10.0.0.1:9090", `{}`, false},
	} {
		t.Run(name, func(t *testing.T) {
			cdt := handlertest.NewHandlerMiddlewareTest(t, handlertest.WithMiddlewares(NewInternalAddressMiddleware(guard)))
			pCtx := backend.PluginContext{PluginID: tc.plugin, DataSourceInstanceSettings: &backend.DataSourceInstanceSettings{
				UID: tc.uid, URL: tc.url, JSONData: []byte(tc.json),
			}}

			resp, err := cdt.MiddlewareHandler.QueryData(context.Background(), &backend.QueryDataRequest{
				PluginContext: pCtx, Queries: []backend.DataQuery{{RefID: "A"}},
			})
			require.NoError(t, err)
			require.Equal(t, tc.refused, cdt.QueryDataReq == nil)
			if tc.refused {
				require.ErrorIs(t, resp.Responses["A"].Error, netguard.ErrInternalAddress)
			}

			var got *backend.CallResourceResponse
			require.NoError(t, cdt.MiddlewareHandler.CallResource(context.Background(), &backend.CallResourceRequest{PluginContext: pCtx},
				backend.CallResourceResponseSenderFunc(func(r *backend.CallResourceResponse) error { got = r; return nil })))
			require.Equal(t, tc.refused, cdt.CallResourceReq == nil)
			if tc.refused {
				require.Equal(t, http.StatusForbidden, got.Status)
			}

			_, err = cdt.MiddlewareHandler.CheckHealth(context.Background(), &backend.CheckHealthRequest{PluginContext: pCtx})
			require.NoError(t, err)
			require.Equal(t, tc.refused, cdt.CheckHealthReq == nil)
		})
	}
}

// The canceled context makes the DNS lookup fail, so the test needs no network.
func TestInternalAddressMiddlewareUnresolved(t *testing.T) {
	guard := netguard.New(true, nil, nil)
	cdt := handlertest.NewHandlerMiddlewareTest(t, handlertest.WithMiddlewares(NewInternalAddressMiddleware(guard)))
	pCtx := backend.PluginContext{PluginID: "external-datasource", DataSourceInstanceSettings: &backend.DataSourceInstanceSettings{
		UID: "a", URL: "http://a.invalid",
	}}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	resp, err := cdt.MiddlewareHandler.QueryData(ctx, &backend.QueryDataRequest{
		PluginContext: pCtx, Queries: []backend.DataQuery{{RefID: "A"}},
	})
	require.NoError(t, err)
	require.Nil(t, cdt.QueryDataReq, "the request must not continue")
	require.ErrorIs(t, resp.Responses["A"].Error, netguard.ErrUnresolved)
	require.Equal(t, backend.StatusBadGateway, resp.Responses["A"].Status)

	var got *backend.CallResourceResponse
	require.NoError(t, cdt.MiddlewareHandler.CallResource(ctx, &backend.CallResourceRequest{PluginContext: pCtx},
		backend.CallResourceResponseSenderFunc(func(r *backend.CallResourceResponse) error { got = r; return nil })))
	require.Nil(t, cdt.CallResourceReq, "the request must not continue")
	require.Equal(t, http.StatusBadGateway, got.Status)
}
