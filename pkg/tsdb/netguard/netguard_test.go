package netguard

import (
	"context"
	"net"
	"net/netip"
	"testing"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"github.com/stretchr/testify/require"
)

func TestIsBlockedAddr(t *testing.T) {
	for _, a := range []string{
		"10.1.2.3", "172.16.0.1", "192.168.1.1", "127.0.0.1", "169.254.169.254",
		"100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "64:ff9b::a00:1",
		"2002:a00:1::", "2001::1", "192.88.99.1", "fec0::1",
	} {
		require.True(t, IsBlockedAddr(netip.MustParseAddr(a)), a)
	}
	for _, a := range []string{"8.8.8.8", "172.32.0.1", "2606:4700::1111"} {
		require.False(t, IsBlockedAddr(netip.MustParseAddr(a)), a)
	}
}

func TestDialer(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	t.Cleanup(func() { _ = l.Close() })
	_, port, err := net.SplitHostPort(l.Addr().String())
	require.NoError(t, err)

	g := New(true, []string{"allowed"}, []string{"LocalHost"})

	for name, tc := range map[string]struct {
		uid, host string
		ok        bool
	}{
		"other datasource, IP address":           {"other", "127.0.0.1", false},
		"other datasource, name that resolves":   {"other", "localhost", false},
		"allowed datasource, host not allowed":   {"allowed", "127.0.0.1", false},
		"allowed datasource and host":            {"allowed", "localhost", true},
		"other datasource, host name is allowed": {"", "localhost", false},
	} {
		t.Run(name, func(t *testing.T) {
			conn, err := g.Dialer(tc.uid, 0, 0).Dial("tcp", net.JoinHostPort(tc.host, port))
			if tc.ok {
				require.NoError(t, err)
				require.NoError(t, conn.Close())
				return
			}
			require.ErrorIs(t, err, ErrInternalAddress)
		})
	}

	t.Run("a Unix socket is refused", func(t *testing.T) {
		_, err := g.Dialer("other", 0, 0).Dial("unix", "/tmp/some.sock")
		require.ErrorIs(t, err, ErrInternalAddress)
	})
}

func TestFromContext(t *testing.T) {
	require.Nil(t, FromContext(context.Background()))
	require.Nil(t, FromContext(context.Background()).Dialer("x", 0, 0))

	m := map[string]string{}
	ToConfig(m, false, []string{"a"}, []string{"h"}, "gw:1")
	require.Empty(t, m)

	ToConfig(m, true, []string{"a", "b"}, []string{"h"}, "gw:1")
	g := FromContext(backend.WithGrafanaConfig(context.Background(), backend.NewGrafanaCfg(m)))
	require.Equal(t, "gw:1", g.agentGateway)
	require.NoError(t, g.CheckURL(context.Background(), "b", "http://H"))
	require.Error(t, g.CheckURL(context.Background(), "b", "http://127.0.0.1"))
	require.Error(t, g.CheckURL(context.Background(), "c", "http://127.0.0.1"))
}

func TestCheckURL(t *testing.T) {
	g := New(true, []string{"allowed"}, []string{"allowed.internal"})
	ctx := context.Background()
	for _, u := range []string{
		"http://127.0.0.1:9200", "https://[::1]/x", "10.0.0.1:5432", "localhost:80",
		"http://user:pw@169.254.169.254/", "http://%zz", "https://:443",
	} {
		require.ErrorIs(t, g.CheckURL(ctx, "other", u), ErrInternalAddress, u)
	}
	for _, u := range []string{"", "  ", "https://8.8.8.8", "8.8.8.8:443"} {
		require.NoError(t, g.CheckURL(ctx, "other", u), u)
	}
	require.NoError(t, g.CheckURL(ctx, "allowed", "http://allowed.internal:8080"))
	require.ErrorIs(t, g.CheckURL(ctx, "allowed", "http://127.0.0.1:8080"), ErrInternalAddress)
	// It can hold a credential of the operator, so a public host is refused too.
	require.ErrorIs(t, g.CheckURL(ctx, "allowed", "https://8.8.8.8"), ErrInternalAddress)
	_, err := g.Dialer("allowed", 0, 0).Dial("tcp", "8.8.8.8:443")
	require.ErrorIs(t, err, ErrInternalAddress)
	var off *Guard
	require.NoError(t, off.CheckURL(ctx, "other", "http://127.0.0.1"))
}
