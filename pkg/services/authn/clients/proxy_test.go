package clients

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	claims "github.com/grafana/authlib/types"
	"github.com/grafana/grafana/pkg/infra/tracing"
	"github.com/grafana/grafana/pkg/services/authn"
	"github.com/grafana/grafana/pkg/services/authn/authntest"
	"github.com/grafana/grafana/pkg/setting"
)

func TestProxy_Authenticate(t *testing.T) {
	type testCase struct {
		desc               string
		req                *authn.Request
		ips                string
		proxyHeader        string
		proxyHeaders       map[string]string
		expectedErr        error
		expectedUsername   string
		expectedAdditional map[string]string
	}

	tests := []testCase{
		{
			desc: "should authenticate using passed in proxy client",
			ips:  "127.0.0.1",
			req: &authn.Request{
				HTTPRequest: &http.Request{
					Header: map[string][]string{
						"X-Username": {"username"},
						"X-Name":     {"name"},
						"X-Email":    {"email"},
						"X-Login":    {"login"},
						"X-Role":     {"Viewer"},
						"X-Group":    {"grp1,grp2"},
					},
					RemoteAddr: "127.0.0.1:333",
				},
			},
			proxyHeader: "X-Username",
			proxyHeaders: map[string]string{
				proxyFieldName:   "X-Name",
				proxyFieldEmail:  "X-Email",
				proxyFieldLogin:  "X-Login",
				proxyFieldRole:   "X-Role",
				proxyFieldGroups: "X-Group",
			},
			expectedUsername: "username",
			expectedAdditional: map[string]string{
				proxyFieldName:   "name",
				proxyFieldEmail:  "email",
				proxyFieldLogin:  "login",
				proxyFieldRole:   "Viewer",
				proxyFieldGroups: "grp1,grp2",
			},
		},
		{
			desc: "should fail when proxy header is empty",
			req: &authn.Request{
				HTTPRequest: &http.Request{Header: map[string][]string{
					"X-Username": {""},
					"X-Name":     {"name"},
					"X-Email":    {"email"},
					"X-Login":    {"login"},
					"X-Role":     {"Viewer"},
					"X-Group":    {"grp1,grp2"},
				}},
			},
			proxyHeader: "X-Username",
			proxyHeaders: map[string]string{
				proxyFieldName:   "X-Name",
				proxyFieldEmail:  "X-Email",
				proxyFieldLogin:  "X-Login",
				proxyFieldRole:   "X-Role",
				proxyFieldGroups: "X-Group",
			},
			expectedErr: errEmptyProxyHeader,
		},
		{
			desc: "should fail when caller ip is not in accept list",
			req: &authn.Request{
				HTTPRequest: &http.Request{
					Header:     map[string][]string{},
					RemoteAddr: "127.0.0.2:333",
				},
			},
			ips:         "127.0.0.1",
			expectedErr: errNotAcceptedIP,
		},
	}

	for _, tt := range tests {
		t.Run(tt.desc, func(t *testing.T) {
			cfg := setting.NewCfg()
			cfg.AuthProxy.HeaderName = "X-Username"
			cfg.AuthProxy.Headers = tt.proxyHeaders
			cfg.AuthProxy.Whitelist = tt.ips

			calledUsername := ""
			var calledAdditional map[string]string

			proxyClient := authntest.MockProxyClient{AuthenticateProxyFunc: func(ctx context.Context, r *authn.Request, username string, additional map[string]string) (*authn.Identity, error) {
				calledUsername = username
				calledAdditional = additional
				return nil, nil
			}}
			c, err := ProvideProxy(cfg, &fakeCache{expectedErr: errors.New("")}, tracing.InitializeTracerForTest(), proxyClient)
			require.NoError(t, err)

			_, err = c.Authenticate(context.Background(), tt.req)
			assert.ErrorIs(t, err, tt.expectedErr)
			assert.Equal(t, tt.expectedUsername, calledUsername)
			assert.EqualValues(t, tt.expectedAdditional, calledAdditional)
		})
	}
}

func TestProxy_Test(t *testing.T) {
	type testCase struct {
		desc       string
		req        *authn.Request
		expectedOK bool
	}

	tests := []testCase{
		{
			desc: "should return true when proxy header exists",
			req: &authn.Request{
				HTTPRequest: &http.Request{
					Header: map[string][]string{"Proxy-Header": {"some value"}},
				},
			},
			expectedOK: true,
		},
		{
			desc: "should return false when proxy header exists but has no value",
			req: &authn.Request{
				HTTPRequest: &http.Request{
					Header: map[string][]string{"Proxy-Header": {""}},
				},
			},
			expectedOK: false,
		},
		{
			desc: "should return false when no proxy header is set on request",
			req: &authn.Request{
				HTTPRequest: &http.Request{Header: map[string][]string{}},
			},
			expectedOK: false,
		},
		{
			desc:       "should return false when no http request is present",
			req:        &authn.Request{},
			expectedOK: false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.desc, func(t *testing.T) {
			cfg := setting.NewCfg()
			cfg.AuthProxy.HeaderName = "Proxy-Header"

			c, _ := ProvideProxy(cfg, nil, tracing.InitializeTracerForTest(), nil)
			assert.Equal(t, tt.expectedOK, c.Test(context.Background(), tt.req))
		})
	}
}

var _ proxyCache = new(fakeCache)

type fakeCache struct {
	data        map[string][]byte
	expectedErr error
}

func (f *fakeCache) Get(ctx context.Context, key string) ([]byte, error) {
	return f.data[key], f.expectedErr
}

func (f *fakeCache) Set(ctx context.Context, key string, value []byte, expire time.Duration) error {
	f.data[key] = value
	return f.expectedErr
}

func (f fakeCache) Delete(ctx context.Context, key string) error {
	delete(f.data, key)
	return f.expectedErr
}

func TestGetProxyCacheKeyIncludesOrgID(t *testing.T) {
	additional := map[string]string{
		proxyFieldRole: "Admin",
	}

	org1Key, ok := getProxyCacheKey("johndoe", additional, 1)
	require.True(t, ok)
	org2Key, ok := getProxyCacheKey("johndoe", additional, 2)
	require.True(t, ok)
	require.NotEqual(t, org1Key, org2Key)

	org1KeyAgain, ok := getProxyCacheKey("johndoe", additional, 1)
	require.True(t, ok)
	require.Equal(t, org1Key, org1KeyAgain)
}

func TestGetProxyUserCacheKeyIncludesOrgID(t *testing.T) {
	require.NotEqual(t,
		getProxyUserCacheKey("johndoe", 1),
		getProxyUserCacheKey("johndoe", 2),
	)
}

func TestProxy_Hook(t *testing.T) {
	cfg := setting.NewCfg()
	cfg.AuthProxy.HeaderName = "X-Username"
	cfg.AuthProxy.Headers = map[string]string{
		proxyFieldRole: "X-Role",
	}
	cache := &fakeCache{data: make(map[string][]byte)}

	// withRole creates a test case for a user with a specific role.
	withRole := func(role string) func(t *testing.T) {
		cacheKey := fmt.Sprintf("users:johndoe-%s", role)
		return func(t *testing.T) {
			c, err := ProvideProxy(cfg, cache, tracing.InitializeTracerForTest(), authntest.MockProxyClient{})
			require.NoError(t, err)
			userIdentity := &authn.Identity{
				ID:   "1",
				Type: claims.TypeUser,
				ClientParams: authn.ClientParams{
					CacheAuthProxyKey: cacheKey,
				},
			}
			userReq := &authn.Request{
				OrgID: 1,
				HTTPRequest: &http.Request{
					Header: map[string][]string{
						"X-Username": {"johndoe"},
						"X-Role":     {role},
					},
				},
			}
			err = c.Hook(context.Background(), userIdentity, userReq)
			assert.NoError(t, err)
			expectedCache := map[string][]byte{
				cacheKey:                           []byte("1"),
				getProxyUserCacheKey("johndoe", 1): []byte(fmt.Sprintf("users:johndoe-%s", role)),
			}
			assert.Equal(t, expectedCache, cache.data)
		}
	}

	t.Run("step 1: new user with role Admin", withRole("Admin"))
	t.Run("step 2: cached user with new Role Viewer", withRole("Viewer"))
	t.Run("step 3: cached user get changed back to Admin", withRole("Admin"))
}

func TestProxy_AuthenticateSecret(t *testing.T) {
	const secretHeader = "X-Grafana-Auth-Proxy-Secret"
	newRequest := func(secret string) *authn.Request {
		h := http.Header{"X-Username": {"username"}}
		if secret != "" {
			h.Set(secretHeader, secret)
		}
		return &authn.Request{HTTPRequest: &http.Request{Header: h, RemoteAddr: "127.0.0.1:333"}}
	}

	tests := []struct {
		desc        string
		secrets     []string
		require     bool
		sent        string
		expectedErr error
	}{
		{desc: "no secret configured accepts any request", sent: ""},
		{desc: "the secret is accepted", secrets: []string{"s1"}, require: true, sent: "s1"},
		{desc: "the second secret is accepted during a rotation", secrets: []string{"s1", "s2"}, require: true, sent: "s2"},
		{desc: "a missing secret is refused", secrets: []string{"s1"}, require: true, sent: "", expectedErr: errInvalidProxySecret},
		{desc: "a wrong secret is refused", secrets: []string{"s1"}, require: true, sent: "s1x", expectedErr: errInvalidProxySecret},
		{desc: "a wrong secret is accepted until the secret is required", secrets: []string{"s1"}, sent: "bad"},
	}
	for _, tt := range tests {
		t.Run(tt.desc, func(t *testing.T) {
			cfg := setting.NewCfg()
			cfg.AuthProxy.HeaderName = "X-Username"
			cfg.AuthProxy.SecretHeader = secretHeader
			cfg.AuthProxy.Secrets = tt.secrets
			cfg.AuthProxy.RequireSecret = tt.require

			called := false
			proxyClient := authntest.MockProxyClient{AuthenticateProxyFunc: func(ctx context.Context, r *authn.Request, username string, additional map[string]string) (*authn.Identity, error) {
				called = true
				return nil, nil
			}}
			c, err := ProvideProxy(cfg, &fakeCache{expectedErr: errors.New("")}, tracing.InitializeTracerForTest(), proxyClient)
			require.NoError(t, err)

			req := newRequest(tt.sent)
			_, err = c.Authenticate(context.Background(), req)
			if tt.expectedErr != nil {
				assert.ErrorIs(t, err, tt.expectedErr)
				assert.False(t, called, "a refused request does not sign in")
			} else {
				assert.True(t, called)
			}
			assert.Empty(t, req.HTTPRequest.Header.Get(secretHeader),
				"the secret never stays on the request, so Grafana does not forward it")
		})
	}
}

func TestProxy_AuthenticateOrg(t *testing.T) {
	tests := []struct {
		desc        string
		header      string
		requestOrg  int64
		expectedErr error
	}{
		{desc: "the request is for the org of the proxy", header: "4", requestOrg: 4},
		{desc: "the request is for a different org", header: "4", requestOrg: 3, expectedErr: errProxyOrgMismatch},
		{desc: "the proxy gives no org", requestOrg: 3},
		{desc: "the org of the proxy is not a number", header: "a", requestOrg: 0},
	}
	for _, tt := range tests {
		t.Run(tt.desc, func(t *testing.T) {
			cfg := setting.NewCfg()
			cfg.AuthProxy.HeaderName = "X-Username"
			cfg.AuthProxy.SyncTTL = 15

			h := http.Header{"X-Username": {"johndoe"}}
			if tt.header != "" {
				h.Set(proxyOrgIDHeader, tt.header)
			}
			req := &authn.Request{OrgID: tt.requestOrg, HTTPRequest: &http.Request{Header: h, RemoteAddr: "127.0.0.1:333"}}

			// The user is in the cache for the org of the request, so this
			// also shows that the cache does not skip the check.
			cacheKey, ok := getProxyCacheKey("johndoe", map[string]string{}, tt.requestOrg)
			require.True(t, ok)
			cache := &fakeCache{data: map[string][]byte{cacheKey: []byte("1")}}

			c, err := ProvideProxy(cfg, cache, tracing.InitializeTracerForTest(), authntest.MockProxyClient{})
			require.NoError(t, err)
			identity, err := c.Authenticate(context.Background(), req)
			assert.ErrorIs(t, err, tt.expectedErr)
			if tt.expectedErr != nil {
				assert.Nil(t, identity)
				return
			}
			assert.Equal(t, tt.requestOrg, identity.OrgID)
		})
	}
}
