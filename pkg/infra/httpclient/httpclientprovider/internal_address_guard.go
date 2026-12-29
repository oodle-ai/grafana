package httpclientprovider

import (
	"net/http"

	sdkhttpclient "github.com/grafana/grafana-plugin-sdk-go/backend/httpclient"

	"github.com/grafana/grafana/pkg/setting"
	"github.com/grafana/grafana/pkg/tsdb/netguard"
)

// ErrInternalAddress is the error for a datasource connection that the guard
// refuses.
var ErrInternalAddress = netguard.ErrInternalAddress

// internalAddressGuard sets a guarded dialer on the transport of each
// datasource.
type internalAddressGuard struct {
	guard *netguard.Guard
}

func newInternalAddressGuard(cfg *setting.Cfg) *internalAddressGuard {
	return &internalAddressGuard{guard: netguard.New(
		cfg.DataProxyBlockInternalAddresses,
		cfg.DataProxyInternalAddressAllowedUIDs,
		cfg.DataProxyInternalAddressAllowedHosts,
	)}
}

// configure changes the transport of a datasource client. A client without a
// datasource UID is not a datasource client, for example a plugin install or
// a usage report, so it keeps its transport.
func (g *internalAddressGuard) configure(opts sdkhttpclient.Options, transport *http.Transport) {
	uid, ok := opts.Labels["datasource_uid"]
	if g.guard == nil || !ok {
		return
	}

	// The guard checks the address that the socket connects to. With a
	// proxy from the environment, that is the proxy and not the datasource,
	// so a guarded datasource does not use one.
	transport.Proxy = nil

	timeouts := sdkhttpclient.DefaultTimeoutOptions
	if opts.Timeouts != nil {
		timeouts = *opts.Timeouts
	}
	transport.DialContext = g.guard.Dialer(uid, timeouts.DialTimeout, timeouts.KeepAlive).DialContext
}
