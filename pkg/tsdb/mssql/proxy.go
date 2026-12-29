package mssql

import (
	"context"
	"errors"
	"net"

	mssql "github.com/microsoft/go-mssqldb"
	"golang.org/x/net/proxy"

	"github.com/grafana/grafana/pkg/tsdb/netguard"
)

// guardedDialer is the netguard dialer with the HostName method. The driver
// then gives the dialer the host name of the server. Without the method it
// resolves the name itself and gives an IP address, which never matches the
// list of allowed hosts.
type guardedDialer struct{ *netguard.Dialer }

var _ mssql.HostDialer = guardedDialer{}

// HostName is only a marker. The driver does not read the value.
func (guardedDialer) HostName() string { return "" }

type HostTransportDialer struct {
	Dialer proxy.ContextDialer
	Host   string
}

func (m HostTransportDialer) HostName() string {
	return m.Host
}

func (m HostTransportDialer) DialContext(ctx context.Context, network string, addr string) (conn net.Conn, err error) {
	return m.Dialer.DialContext(ctx, network, addr)
}

// // we wrap the proxy.Dialer to become dialer that the mssql module accepts
func newMSSQLProxyDialer(hostName string, dialer proxy.Dialer) (mssql.Dialer, error) {
	contextDialer, ok := dialer.(proxy.ContextDialer)
	if !ok {
		return nil, errors.New("unable to cast socks proxy dialer to context proxy dialer")
	}

	return &HostTransportDialer{contextDialer, hostName}, nil
}
