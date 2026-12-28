package clientmiddleware

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strings"

	"github.com/grafana/grafana-plugin-sdk-go/backend"

	"github.com/grafana/grafana/pkg/tsdb/netguard"
)

// connectGuardedPlugins are the core datasources that connect to their URL
// through the netguard dialer. The dialer is the stronger check, so the
// middleware does not resolve their URL again on each request.
var connectGuardedPlugins = map[string]struct{}{
	"elasticsearch":                    {},
	"grafana-azure-monitor-datasource": {},
	"grafana-postgresql-datasource":    {},
	"grafana-pyroscope-datasource":     {},
	"graphite":                         {},
	"influxdb":                         {},
	"jaeger":                           {},
	"loki":                             {},
	"mssql":                            {},
	"mysql":                            {},
	"opentsdb":                         {},
	"parca":                            {},
	"prometheus":                       {},
	"stackdriver":                      {},
	"tempo":                            {},
	"zipkin":                           {},
}

// cloudPlugins are the AWS and Google datasources, with the host names that
// their address settings can have. Their clients do not connect through the
// netguard dialer. A name whose owner changes its DNS answer after a check
// could reach an internal address, so these are names that only the provider
// controls. The name of a bucket, a load balancer or an instance does not
// match, because it belongs to a customer of the provider.
var cloudPlugins = map[string]*regexp.Regexp{
	"cloudwatch":                  awsHosts,
	"grafana-athena-datasource":   awsHosts,
	"grafana-bigquery-datasource": googleHosts,
	"stackdriver":                 googleHosts,
}

var (
	awsHosts    = regexp.MustCompile(`^[a-z0-9-]+\.[a-z]{2,}(-[a-z]+)+-\d+\.(amazonaws\.com(\.cn)?|api\.aws)$`)
	googleHosts = regexp.MustCompile(`^([a-z0-9-]+\.googleapis\.com|accounts\.google\.com)$`)
)

// NewInternalAddressMiddleware returns a middleware that refuses a request of
// a datasource whose address is internal. It is for the datasources that do
// not connect through the netguard dialer: a plugin that runs in its own
// process, and the AWS and Google datasources, which can have more addresses
// in their settings.
func NewInternalAddressMiddleware(guard *netguard.Guard) backend.HandlerMiddleware {
	return backend.HandlerMiddlewareFunc(func(next backend.Handler) backend.Handler {
		return &InternalAddressMiddleware{BaseHandler: backend.NewBaseHandler(next), guard: guard}
	})
}

type InternalAddressMiddleware struct {
	backend.BaseHandler
	guard *netguard.Guard
}

func (m *InternalAddressMiddleware) check(ctx context.Context, pCtx backend.PluginContext) error {
	ds := pCtx.DataSourceInstanceSettings
	if ds == nil {
		return nil
	}
	if _, ok := connectGuardedPlugins[pCtx.PluginID]; !ok {
		if err := m.guard.CheckURL(ctx, ds.UID, ds.URL); err != nil {
			return err
		}
	}
	// Any type, because the plugin and not this check reports a value that
	// it cannot read. One bad value must not hide the others.
	var settings struct {
		Endpoint        any `json:"endpoint"`
		ProxyURL        any `json:"proxyUrl"`
		ServiceEndpoint any `json:"serviceEndpoint"`
		TokenURI        any `json:"tokenUri"`
	}
	if m.guard == nil || len(ds.JSONData) == 0 {
		return nil
	}
	_ = json.Unmarshal(ds.JSONData, &settings)
	names, isCloud := cloudPlugins[pCtx.PluginID]
	for _, v := range []any{settings.Endpoint, settings.ProxyURL, settings.ServiceEndpoint, settings.TokenURI} {
		address, _ := v.(string)
		if address = strings.TrimSpace(address); address == "" {
			continue
		}
		if !isCloud {
			if err := m.guard.CheckURL(ctx, ds.UID, address); err != nil {
				return err
			}
		} else if !names.MatchString(hostname(address)) {
			return fmt.Errorf("%w: only an API address of the cloud provider is allowed", netguard.ErrInternalAddress)
		}
	}
	return nil
}

// hostname returns the host of a URL that can have no scheme, or an empty
// string.
func hostname(address string) string {
	if !strings.Contains(address, "://") {
		address = "https://" + address
	}
	u, err := url.Parse(address)
	if err != nil {
		return ""
	}
	return strings.ToLower(u.Hostname())
}

func (m *InternalAddressMiddleware) QueryData(ctx context.Context, req *backend.QueryDataRequest) (*backend.QueryDataResponse, error) {
	if req == nil {
		return m.BaseHandler.QueryData(ctx, req)
	}
	if err := m.check(ctx, req.PluginContext); err != nil {
		resp := backend.NewQueryDataResponse()
		for _, q := range req.Queries {
			r := backend.ErrorResponseWithErrorSource(backend.DownstreamError(err))
			r.Status = backend.StatusForbidden
			resp.Responses[q.RefID] = r
		}
		return resp, nil
	}
	return m.BaseHandler.QueryData(ctx, req)
}

func (m *InternalAddressMiddleware) CallResource(ctx context.Context, req *backend.CallResourceRequest, sender backend.CallResourceResponseSender) error {
	if req == nil {
		return m.BaseHandler.CallResource(ctx, req, sender)
	}
	if err := m.check(ctx, req.PluginContext); err != nil {
		body, _ := json.Marshal(map[string]string{"message": err.Error()})
		return sender.Send(&backend.CallResourceResponse{
			Status:  http.StatusForbidden,
			Headers: map[string][]string{"Content-Type": {"application/json"}},
			Body:    body,
		})
	}
	return m.BaseHandler.CallResource(ctx, req, sender)
}

func (m *InternalAddressMiddleware) CheckHealth(ctx context.Context, req *backend.CheckHealthRequest) (*backend.CheckHealthResult, error) {
	if req == nil {
		return m.BaseHandler.CheckHealth(ctx, req)
	}
	if err := m.check(ctx, req.PluginContext); err != nil {
		return &backend.CheckHealthResult{Status: backend.HealthStatusError, Message: err.Error()}, nil
	}
	return m.BaseHandler.CheckHealth(ctx, req)
}

func (m *InternalAddressMiddleware) SubscribeStream(ctx context.Context, req *backend.SubscribeStreamRequest) (*backend.SubscribeStreamResponse, error) {
	if req == nil {
		return m.BaseHandler.SubscribeStream(ctx, req)
	}
	if err := m.check(ctx, req.PluginContext); err != nil {
		return nil, err
	}
	return m.BaseHandler.SubscribeStream(ctx, req)
}

func (m *InternalAddressMiddleware) PublishStream(ctx context.Context, req *backend.PublishStreamRequest) (*backend.PublishStreamResponse, error) {
	if req == nil {
		return m.BaseHandler.PublishStream(ctx, req)
	}
	if err := m.check(ctx, req.PluginContext); err != nil {
		return nil, err
	}
	return m.BaseHandler.PublishStream(ctx, req)
}

func (m *InternalAddressMiddleware) RunStream(ctx context.Context, req *backend.RunStreamRequest, sender *backend.StreamSender) error {
	if req == nil {
		return m.BaseHandler.RunStream(ctx, req, sender)
	}
	if err := m.check(ctx, req.PluginContext); err != nil {
		return err
	}
	return m.BaseHandler.RunStream(ctx, req, sender)
}
