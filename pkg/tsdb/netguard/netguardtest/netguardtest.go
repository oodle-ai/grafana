// Package netguardtest helps a datasource test that its connections use the
// internal address guard.
package netguardtest

import (
	"context"
	"net"
	"sync/atomic"
	"testing"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"github.com/stretchr/testify/require"

	"github.com/grafana/grafana/pkg/tsdb/netguard"
)

// Listener counts the connections to a local address. It closes each one, so
// a client that connects gets an error of its own protocol.
type Listener struct {
	Addr  string
	Count atomic.Int32
}

// Listen starts a listener on 127.0.0.1, which the guard refuses.
func Listen(t *testing.T) *Listener {
	t.Helper()
	l, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	t.Cleanup(func() { _ = l.Close() })
	out := &Listener{Addr: l.Addr().String()}
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			out.Count.Add(1)
			_ = c.Close()
		}
	}()
	return out
}

// Context returns a context with the configuration of a plugin request.
func Context(guarded bool) context.Context {
	return ContextWithGateway(guarded, "")
}

// ContextWithGateway is Context with the address of the agent gateway.
func ContextWithGateway(guarded bool, agentGateway string) context.Context {
	m := map[string]string{
		backend.SQLRowLimit:                      "100",
		backend.SQLMaxOpenConnsDefault:           "1",
		backend.SQLMaxIdleConnsDefault:           "1",
		backend.SQLMaxConnLifetimeSecondsDefault: "60",
		backend.UserFacingDefaultError:           "error",
	}
	netguard.ToConfig(m, guarded, nil, nil, agentGateway)
	return backend.WithGrafanaConfig(context.Background(), backend.NewGrafanaCfg(m))
}

// Run calls connect with the guard off and on, and checks that the datasource
// reaches the listener only with the guard off. The first case shows that the
// second one tests a real connection.
func Run(t *testing.T, connect func(ctx context.Context, addr string)) {
	t.Helper()
	for _, guarded := range []bool{false, true} {
		l := Listen(t)
		connect(Context(guarded), l.Addr)
		if guarded {
			require.Zero(t, l.Count.Load(), "the guard is on, but the datasource connected")
		} else {
			require.NotZero(t, l.Count.Load(), "the datasource did not try to connect")
		}
	}
}
