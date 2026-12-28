// Package netguard refuses datasource connections to private and internal
// addresses.
//
// It checks the IP address that the socket connects to, after DNS resolution.
// A check of the saved URL is not sufficient: a public name can resolve to a
// private address, a DNS answer can change after the check, and a redirect can
// point anywhere. A redirect that a client follows dials through the same
// dialer, so the guard checks it too.
//
// Each datasource client that opens its own connections must use the Dialer.
// A client that dials directly is not guarded.
package netguard

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
)

// The keys of the guard settings in the Grafana configuration that each plugin
// request carries. The core datasources read the settings there, because they
// must not depend on the setting package.
const (
	EnabledKey      = "GF_DATAPROXY_BLOCK_INTERNAL_ADDRESSES"
	AllowedUIDsKey  = "GF_DATAPROXY_INTERNAL_ADDRESS_ALLOWED_DATASOURCE_UIDS"
	AllowedHostsKey = "GF_DATAPROXY_INTERNAL_ADDRESS_ALLOWED_HOSTS"
	AgentGatewayKey = "GF_DATAPROXY_INTERNAL_ADDRESS_AGENT_GATEWAY"
)

const (
	defaultDialTimeout = 30 * time.Second
	lookupTimeout      = 5 * time.Second
)

// ErrInternalAddress is the error for a datasource connection that the guard
// refuses.
//
// It holds no address and no DNS answer. A user can enter any name, so a
// message with the answer would show the names and addresses of the network.
// For the same reason a name that does not exist gives this error too. The log
// of the server has the details.
var ErrInternalAddress = errors.New("datasource address does not exist, or is in a private or internal network")

// ErrUnresolved is the error for a DNS failure. The guard cannot check the
// address, so the request must not continue, but a later try can succeed.
var ErrUnresolved = errors.New("cannot resolve the datasource address")

// specialPrefixes are ranges that netip does not count as private but that
// must not be reached: carrier-grade NAT, which cloud networks and Kubernetes
// overlays use; "this network"; the IETF, test and benchmark ranges; the
// reserved IPv4 range; the IPv6 ::/8 block, which holds the IPv4-compatible
// and NAT64 forms that reach an IPv4 host; the 6to4 and Teredo ranges, which
// also hold an IPv4 address, with the 6to4 relays; and the old IPv6 site-local
// range.
var specialPrefixes = []netip.Prefix{
	netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("0.0.0.0/8"),
	netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("192.0.2.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("198.51.100.0/24"),
	netip.MustParsePrefix("203.0.113.0/24"),
	netip.MustParsePrefix("240.0.0.0/4"),
	netip.MustParsePrefix("::/8"),
	netip.MustParsePrefix("64:ff9b:1::/48"),
	netip.MustParsePrefix("100::/64"),
	netip.MustParsePrefix("2001:db8::/32"),
	netip.MustParsePrefix("2002::/16"),
	netip.MustParsePrefix("2001::/32"),
	netip.MustParsePrefix("192.88.99.0/24"),
	netip.MustParsePrefix("fec0::/10"),
}

// IsBlockedAddr reports whether a connection to addr must be refused.
func IsBlockedAddr(addr netip.Addr) bool {
	// An IPv4 address written as IPv6 (::ffff:10.0.0.1) reaches the IPv4
	// host, so check it as IPv4.
	addr = addr.Unmap()
	return !addr.IsValid() ||
		addr.IsLoopback() ||
		addr.IsPrivate() ||
		addr.IsLinkLocalUnicast() ||
		addr.IsLinkLocalMulticast() ||
		addr.IsInterfaceLocalMulticast() ||
		addr.IsMulticast() ||
		addr.IsUnspecified() ||
		slices.ContainsFunc(specialPrefixes, func(p netip.Prefix) bool {
			return p.Contains(addr)
		})
}

// control is a net.Dialer Control function. The dialer calls it after DNS
// resolution and before connect, once for each address it tries. A Unix socket
// path is not an IP address, so it is refused too.
func control(_, address string, _ syscall.RawConn) error {
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return refuse("cannot parse the address", address)
	}
	addr, err := netip.ParseAddr(host)
	if err != nil {
		return refuse("cannot parse the address", address)
	}
	if IsBlockedAddr(addr) {
		return refuse("internal address", addr.String())
	}
	return nil
}

// refuse logs the address that the error does not show.
func refuse(reason, address string) error {
	backend.Logger.Warn("Refused a datasource connection", "reason", reason, "address", address)
	return ErrInternalAddress
}

// hiddenError has the cause for errors.Is and errors.As, but not in its text.
type hiddenError struct{ cause error }

func (e *hiddenError) Error() string {
	const text = "cannot connect to the datasource address"
	var netErr net.Error
	switch {
	case errors.Is(e.cause, syscall.ECONNREFUSED):
		return text + ": connection refused"
	case errors.As(e.cause, &netErr) && netErr.Timeout():
		return text + ": timeout"
	default:
		return text
	}
}

func (e *hiddenError) Unwrap() error { return e.cause }

// hideAddress replaces a dial error, because its text has the IP address of
// the host and of the DNS server.
func hideAddress(err error) error {
	if err == nil {
		return nil
	}
	if errors.Is(err, ErrInternalAddress) {
		return ErrInternalAddress
	}
	backend.Logger.Warn("Cannot connect to a datasource", "error", err)
	var dnsErr *net.DNSError
	if errors.As(err, &dnsErr) && dnsErr.IsNotFound {
		return ErrInternalAddress
	}
	return &hiddenError{cause: err}
}

// Guard holds the datasources that can reach an internal address. A nil Guard
// is off.
type Guard struct {
	uids  map[string]struct{}
	hosts map[string]struct{}
	// agentGateway is the host:port in Dialer.AllowAgentGateway.
	agentGateway string
}

// New returns nil when the guard is off.
//
// An operator can run datasources inside the private network. A datasource in
// allowedUIDs reaches an internal address only through a host name in
// allowedHosts, because a UID alone does not show who made the datasource.
//
// Such a datasource connects to no other host, also not to a public one. It
// can hold a credential of the operator, and a changed URL or a redirect would
// send that credential to another server.
func New(enabled bool, allowedUIDs, allowedHosts []string) *Guard {
	if !enabled {
		return nil
	}
	g := &Guard{uids: map[string]struct{}{}, hosts: map[string]struct{}{}}
	for _, uid := range allowedUIDs {
		if uid = strings.TrimSpace(uid); uid != "" {
			g.uids[uid] = struct{}{}
		}
	}
	for _, host := range allowedHosts {
		if host = strings.TrimSpace(host); host != "" {
			g.hosts[strings.ToLower(host)] = struct{}{}
		}
	}
	return g
}

// ToConfig adds the guard settings to the configuration of a plugin request.
func ToConfig(m map[string]string, enabled bool, allowedUIDs, allowedHosts []string, agentGateway string) {
	if !enabled {
		return
	}
	m[EnabledKey] = strconv.FormatBool(enabled)
	m[AllowedUIDsKey] = strings.Join(allowedUIDs, ",")
	m[AllowedHostsKey] = strings.Join(allowedHosts, ",")
	m[AgentGatewayKey] = agentGateway
}

// isEnabled reads the value of EnabledKey. A value that is not a boolean turns
// the guard on, so that a mistake in the settings does not open the network.
func isEnabled(value string) bool {
	if value = strings.TrimSpace(value); value == "" {
		return false
	}
	enabled, err := strconv.ParseBool(value)
	return err != nil || enabled
}

// FromContext reads the guard from the Grafana configuration of a plugin
// request.
func FromContext(ctx context.Context) *Guard {
	cfg := backend.GrafanaConfigFromContext(ctx)
	g := New(
		isEnabled(cfg.Get(EnabledKey)),
		strings.Split(cfg.Get(AllowedUIDsKey), ","),
		strings.Split(cfg.Get(AllowedHostsKey), ","),
	)
	if g != nil {
		g.agentGateway = strings.TrimSpace(cfg.Get(AgentGatewayKey))
	}
	return g
}

// exempt reports whether the datasource can reach an internal address through
// host. It returns an error for a datasource in the list and any other host.
func (g *Guard) exempt(uid, host string) (bool, error) {
	if _, ok := g.uids[uid]; !ok {
		return false, nil
	}
	if _, ok := g.hosts[strings.ToLower(host)]; !ok {
		return false, fmt.Errorf("%w: this datasource can connect only to the allowed hosts", ErrInternalAddress)
	}
	return true, nil
}

// Dialer opens the connections of one datasource.
type Dialer struct {
	guard   *Guard
	uid     string
	guarded *net.Dialer
	open    *net.Dialer
	gateway string
}

// Dialer returns the dialer for a datasource, or nil when the guard is off. A
// zero timeout means the default one.
func (g *Guard) Dialer(uid string, timeout, keepAlive time.Duration) *Dialer {
	if g == nil {
		return nil
	}
	if timeout == 0 {
		timeout = defaultDialTimeout
	}
	return &Dialer{
		guard:   g,
		uid:     uid,
		guarded: &net.Dialer{Timeout: timeout, KeepAlive: keepAlive, Control: control},
		open:    &net.Dialer{Timeout: timeout, KeepAlive: keepAlive},
	}
}

// AllowAgentGateway lets the datasource reach the agent gateway of the server
// settings. A datasource that goes through an agent connects to the gateway,
// which checks the token of each connection, and not to its own address.
//
// The datasource also stores a gateway address, but its owner can edit that
// one, so the guard does not trust it.
func (d *Dialer) AllowAgentGateway() *Dialer {
	if d != nil {
		d.gateway = d.guard.agentGateway
	}
	return d
}

// DialContext connects to address, or returns ErrInternalAddress. The address
// must have the host name that the datasource has, not an IP address that the
// caller resolved, or the list of allowed hosts does not match.
func (d *Dialer) DialContext(ctx context.Context, network, address string) (net.Conn, error) {
	if d.gateway != "" && strings.EqualFold(address, d.gateway) {
		return dial(ctx, d.open, network, address)
	}
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return nil, fmt.Errorf("%w: cannot parse the address", ErrInternalAddress)
	}
	if exempt, err := d.guard.exempt(d.uid, host); err != nil {
		return nil, err
	} else if exempt {
		return dial(ctx, d.open, network, address)
	}
	return dial(ctx, d.guarded, network, address)
}

func dial(ctx context.Context, d *net.Dialer, network, address string) (net.Conn, error) {
	conn, err := d.DialContext(ctx, network, address)
	if err != nil {
		return nil, hideAddress(err)
	}
	return conn, nil
}

// Dial is DialContext for the drivers that have no context.
func (d *Dialer) Dial(network, address string) (net.Conn, error) {
	return d.DialContext(context.Background(), network, address)
}

// CheckURL resolves the host of a datasource URL and returns
// ErrInternalAddress if one of its addresses is internal, or ErrUnresolved if
// it cannot tell.
//
// Use it only for a datasource whose connections Grafana does not open, such
// as a plugin that runs in its own process. It is weaker than the Dialer: it
// does not see redirects, and the DNS answer can change after the check.
func (g *Guard) CheckURL(ctx context.Context, uid, raw string) error {
	if g == nil {
		return nil
	}
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil
	}
	host, err := hostOf(raw)
	if err != nil || host == "" {
		return fmt.Errorf("%w: cannot parse the address", ErrInternalAddress)
	}
	if exempt, err := g.exempt(uid, host); exempt || err != nil {
		return err
	}
	if addr, err := netip.ParseAddr(host); err == nil {
		if IsBlockedAddr(addr) {
			return refuse("internal address", addr.String())
		}
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, lookupTimeout)
	defer cancel()
	addrs, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	if err != nil {
		if err = hideAddress(err); errors.Is(err, ErrInternalAddress) {
			return err
		}
		return ErrUnresolved
	}
	for _, addr := range addrs {
		if IsBlockedAddr(addr) {
			return refuse("internal address", addr.String())
		}
	}
	return nil
}

// hostOf returns the host of a URL, or of an address with no scheme.
func hostOf(raw string) (string, error) {
	if !strings.Contains(raw, "://") {
		raw = "//" + raw
	}
	u, err := url.Parse(raw)
	if err != nil {
		return "", err
	}
	return u.Hostname(), nil
}
