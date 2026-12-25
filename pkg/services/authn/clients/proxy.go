package clients

import (
	"context"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"hash/fnv"
	"net"
	"path"
	"strconv"
	"strings"
	"sync"
	"time"

	claims "github.com/grafana/authlib/types"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promauto"
	"go.opentelemetry.io/otel/trace"

	"github.com/grafana/grafana/pkg/apimachinery/errutil"
	"github.com/grafana/grafana/pkg/infra/log"
	"github.com/grafana/grafana/pkg/infra/remotecache"
	"github.com/grafana/grafana/pkg/services/authn"
	"github.com/grafana/grafana/pkg/services/login"
	"github.com/grafana/grafana/pkg/setting"
	"github.com/grafana/grafana/pkg/util"
)

const (
	proxyFieldName        = "Name"
	proxyFieldEmail       = "Email"
	proxyFieldLogin       = "Login"
	proxyFieldRole        = "Role"
	proxyFieldGroups      = "Groups"
	proxyCachePrefix      = "authn-proxy-sync-ttl"
	proxyCacheKeySep      = "\x00"
	proxyCacheKeyValueSep = "="

	// proxyOrgIDHeader is the header that the auth proxy sets to the org of the user.
	proxyOrgIDHeader = "X-Grafana-Org-Id"
)

var proxyFields = [...]string{proxyFieldName, proxyFieldEmail, proxyFieldLogin, proxyFieldRole, proxyFieldGroups}

var (
	errNotAcceptedIP      = errutil.Unauthorized("auth-proxy.invalid-ip")
	errEmptyProxyHeader   = errutil.Unauthorized("auth-proxy.empty-header")
	errInvalidProxyHeader = errutil.Internal("auth-proxy.invalid-proxy-header")
	errInvalidProxySecret = errutil.Unauthorized("auth-proxy.invalid-secret")
	errProxyOrgMismatch   = errutil.Forbidden("auth-proxy.org-mismatch", errutil.WithPublicMessage("You do not have access to this organization"))
)

// proxySecretRequests counts auth proxy requests by the result of the secret
// check, so an operator can see that every proxy sends the secret before
// require_secret is turned on.
var proxySecretRequests = promauto.NewCounterVec(prometheus.CounterOpts{
	Namespace: "grafana",
	Name:      "auth_proxy_secret_requests_total",
	Help:      "Auth proxy requests by the result of the secret check (ok, missing, invalid).",
}, []string{"result"})

// proxySecretLogInterval limits the log of requests without a valid secret,
// which before require_secret is on can be every request.
const proxySecretLogInterval = time.Minute

var (
	proxySecretLogMu   sync.Mutex
	proxySecretLastLog = map[string]time.Time{}
)

var (
	_ authn.HookClient         = new(Proxy)
	_ authn.ContextAwareClient = new(Proxy)
)

func ProvideProxy(cfg *setting.Cfg, cache proxyCache, tracer trace.Tracer, clients ...authn.ProxyClient) (*Proxy, error) {
	list, err := parseAcceptList(cfg.AuthProxy.Whitelist)
	if err != nil {
		return nil, err
	}
	return &Proxy{log.New(authn.ClientProxy), cfg, cache, clients, list, tracer}, nil
}

type proxyCache interface {
	Get(ctx context.Context, key string) ([]byte, error)
	Set(ctx context.Context, key string, value []byte, expire time.Duration) error
	Delete(ctx context.Context, key string) error
}

type Proxy struct {
	log         log.Logger
	cfg         *setting.Cfg
	cache       proxyCache
	clients     []authn.ProxyClient
	acceptedIPs []*net.IPNet
	tracer      trace.Tracer
}

func (c *Proxy) Name() string {
	return authn.ClientProxy
}

func (c *Proxy) Authenticate(ctx context.Context, r *authn.Request) (*authn.Identity, error) {
	ctx, span := c.tracer.Start(ctx, "authn.proxy.Authenticate")
	defer span.End()
	if !c.isAllowedIP(r) {
		return nil, errNotAcceptedIP.Errorf("request ip is not in the configured accept list")
	}
	if err := c.checkSecret(ctx, r); err != nil {
		return nil, err
	}

	username := getProxyHeader(r, c.cfg.AuthProxy.HeaderName, c.cfg.AuthProxy.HeadersEncoded)
	if len(username) == 0 {
		return nil, errEmptyProxyHeader.Errorf("no username provided in auth proxy header")
	}

	// Check before the cache, because a cached user skips the org sync.
	if orgID := orgIDFromProxyHeader(r); orgID > 0 && r.OrgID != orgID {
		return nil, errProxyOrgMismatch.Errorf("request is for org %d, but the auth proxy gave org %d", r.OrgID, orgID)
	}

	additional := getAdditionalProxyHeaders(r, c.cfg)
	cacheKey, ok := getProxyCacheKey(username, additional, r.OrgID)

	if c.cfg.AuthProxy.SyncTTL != 0 && ok {
		identity, errCache := c.retrieveIDFromCache(ctx, cacheKey, r)
		if errCache == nil {
			return identity, nil
		}

		if !errors.Is(errCache, remotecache.ErrCacheItemNotFound) {
			c.log.FromContext(ctx).Warn("Failed to fetch auth proxy info from cache", "error", errCache)
		}
	}

	var clientErr error
	for _, proxyClient := range c.clients {
		var identity *authn.Identity
		identity, clientErr = proxyClient.AuthenticateProxy(ctx, r, username, additional)
		if identity != nil {
			identity.ClientParams.CacheAuthProxyKey = cacheKey
			return identity, nil
		}
	}

	return nil, clientErr
}

// orgIDFromProxyHeader returns the org that the auth proxy gave, or 0 if it gave
// none. The org of the request (r.OrgID) can also come from the URL, which the
// user controls, so it must not decide which org the user belongs to.
func orgIDFromProxyHeader(r *authn.Request) int64 {
	if r.HTTPRequest == nil {
		return 0
	}
	id, err := strconv.ParseInt(r.HTTPRequest.Header.Get(proxyOrgIDHeader), 10, 64)
	if err != nil || id < 0 {
		return 0
	}
	return id
}

// checkSecret checks the secret that the auth proxy sends, and removes it from
// the request. Grafana forwards request headers to datasources and plugin
// routes, so a secret left on the request would reach those hosts.
func (c *Proxy) checkSecret(ctx context.Context, r *authn.Request) error {
	settings := c.cfg.AuthProxy
	if settings.SecretHeader == "" || r.HTTPRequest == nil {
		return nil
	}
	got := r.HTTPRequest.Header.Get(settings.SecretHeader)
	r.HTTPRequest.Header.Del(settings.SecretHeader)
	if len(settings.Secrets) == 0 {
		return nil
	}

	result := "ok"
	switch {
	case got == "":
		result = "missing"
	case !proxySecretMatches(got, settings.Secrets):
		result = "invalid"
	}
	proxySecretRequests.WithLabelValues(result).Inc()
	if result == "ok" {
		return nil
	}
	if settings.RequireSecret {
		return errInvalidProxySecret.Errorf("auth proxy secret is %s", result)
	}
	if proxySecretShouldLog(result) {
		c.log.FromContext(ctx).Warn("Auth proxy request without a valid secret",
			"result", result, "remoteAddr", r.HTTPRequest.RemoteAddr)
	}
	return nil
}

// proxySecretMatches compares in constant time, so the time of a refusal
// does not tell how much of a guess was right.
func proxySecretMatches(got string, secrets []string) bool {
	ok := false
	for _, secret := range secrets {
		if subtle.ConstantTimeCompare([]byte(got), []byte(secret)) == 1 {
			ok = true
		}
	}
	return ok
}

func proxySecretShouldLog(result string) bool {
	proxySecretLogMu.Lock()
	defer proxySecretLogMu.Unlock()
	now := time.Now()
	if last, ok := proxySecretLastLog[result]; ok && now.Sub(last) < proxySecretLogInterval {
		return false
	}
	proxySecretLastLog[result] = now
	return true
}

func (c *Proxy) IsEnabled() bool {
	return c.cfg.AuthProxy.Enabled
}

// See if we have cached the user id, in that case we can fetch the signed-in user and skip sync.
// Error here means that we could not find anything in cache, so we can proceed as usual
func (c *Proxy) retrieveIDFromCache(ctx context.Context, cacheKey string, r *authn.Request) (*authn.Identity, error) {
	ctx, span := c.tracer.Start(ctx, "authn.proxy.retrieveIDFromCache")
	defer span.End()
	entry, err := c.cache.Get(ctx, cacheKey)
	if err != nil {
		return nil, err
	}

	_, err = strconv.ParseInt(string(entry), 10, 64)
	if err != nil {
		return nil, fmt.Errorf("failed to parse user id from cache: %w - entry: %s", err, string(entry))
	}

	return &authn.Identity{
		ID:    string(entry),
		Type:  claims.TypeUser,
		OrgID: r.OrgID,
		// FIXME: This does not match the actual auth module used, but should not have any impact
		// Maybe caching the auth module used with the user ID would be a good idea
		AuthenticatedBy: login.AuthProxyAuthModule,
		ClientParams: authn.ClientParams{
			FetchSyncedUser: true,
			SyncPermissions: true,
		},
	}, nil
}

func (c *Proxy) Test(ctx context.Context, r *authn.Request) bool {
	return len(getProxyHeader(r, c.cfg.AuthProxy.HeaderName, c.cfg.AuthProxy.HeadersEncoded)) != 0
}

func (c *Proxy) Priority() uint {
	return 50
}

func (c *Proxy) Hook(ctx context.Context, id *authn.Identity, r *authn.Request) error {
	ctx, span := c.tracer.Start(ctx, "authn.proxy.Hook")
	defer span.End()
	if id.ClientParams.CacheAuthProxyKey == "" {
		return nil
	}

	if !id.IsIdentityType(claims.TypeUser) {
		return nil
	}

	internalId, err := id.GetInternalID()
	if err != nil {
		c.log.Warn("Failed to cache proxy user", "error", err, "userId", id.GetID(), "err", err)
		return nil
	}

	// User's role would not be updated if the cache hit. If requests arrive in the following order:
	// 1. Name = x; Role = Admin			# cache missed, new user created and cached with key Name=x;Role=Admin
	// 2. Name = x; Role = Editor			# cache missed, the user got updated and cached with key Name=x;Role=Editor
	// 3. Name = x; Role = Admin			# cache hit with key Name=x;Role=Admin, no update, the user stays with Role=Editor
	// To avoid such a problem we also cache the key used using `prefix:[username]:[orgID]`.
	// Then whenever we get a cache miss due to changes in any header for the same org,
	// we use it to invalidate the previous item without evicting other orgs' cache entries.
	username := getProxyHeader(r, c.cfg.AuthProxy.HeaderName, c.cfg.AuthProxy.HeadersEncoded)
	userKey := getProxyUserCacheKey(username, r.OrgID)

	// invalidate previously cached user id
	if prevCacheKey, err := c.cache.Get(ctx, userKey); err == nil && len(prevCacheKey) > 0 {
		if err := c.cache.Delete(ctx, string(prevCacheKey)); err != nil {
			return err
		}
	}

	c.log.FromContext(ctx).Debug("Cache proxy user", "userId", internalId)
	bytes := []byte(strconv.FormatInt(internalId, 10))
	duration := time.Duration(c.cfg.AuthProxy.SyncTTL) * time.Minute
	if err := c.cache.Set(ctx, id.ClientParams.CacheAuthProxyKey, bytes, duration); err != nil {
		c.log.Warn("Failed to cache proxy user", "error", err, "userId", internalId)
	}

	// store current cacheKey for the user
	return c.cache.Set(ctx, userKey, []byte(id.ClientParams.CacheAuthProxyKey), duration)
}

func (c *Proxy) isAllowedIP(r *authn.Request) bool {
	if len(c.acceptedIPs) == 0 {
		return true
	}

	host, _, err := net.SplitHostPort(r.HTTPRequest.RemoteAddr)
	if err != nil {
		return false
	}

	ip := net.ParseIP(host)
	for _, v := range c.acceptedIPs {
		if v.Contains(ip) {
			return true
		}
	}

	return false
}

func parseAcceptList(s string) ([]*net.IPNet, error) {
	if len(strings.TrimSpace(s)) == 0 {
		return nil, nil
	}
	addresses := strings.Split(s, ",")
	list := make([]*net.IPNet, 0, len(addresses))
	for _, addr := range addresses {
		result, err := coerceProxyAddress(addr)
		if err != nil {
			return nil, err
		}
		list = append(list, result)
	}
	return list, nil
}

// coerceProxyAddress gets network of the presented CIDR notation
func coerceProxyAddress(proxyAddr string) (*net.IPNet, error) {
	proxyAddr = strings.TrimSpace(proxyAddr)
	if !strings.Contains(proxyAddr, "/") {
		proxyAddr = path.Join(proxyAddr, "32")
	}

	_, network, err := net.ParseCIDR(proxyAddr)
	if err != nil {
		return nil, fmt.Errorf("could not parse the network: %w", err)
	}
	return network, nil
}

func getProxyHeader(r *authn.Request, headerName string, encoded bool) string {
	if r.HTTPRequest == nil {
		return ""
	}
	v := r.HTTPRequest.Header.Get(headerName)
	if encoded {
		v = util.DecodeQuotedPrintable(v)
	}
	return v
}

func getAdditionalProxyHeaders(r *authn.Request, cfg *setting.Cfg) map[string]string {
	additional := make(map[string]string, len(proxyFields))
	for _, k := range proxyFields {
		if v := getProxyHeader(r, cfg.AuthProxy.Headers[k], cfg.AuthProxy.HeadersEncoded); v != "" {
			additional[k] = v
		}
	}
	return additional
}

func getProxyCacheKey(username string, additional map[string]string, orgID int64) (string, bool) {
	key := strings.Builder{}
	key.WriteString(username)
	key.WriteString(proxyCacheKeySep)
	key.WriteString(strconv.FormatInt(orgID, 10))
	for _, k := range proxyFields {
		if v, ok := additional[k]; ok {
			key.WriteString(proxyCacheKeySep)
			key.WriteString(k)
			key.WriteString(proxyCacheKeyValueSep)
			key.WriteString(v)
		}
	}

	hash := fnv.New128a()
	if _, err := hash.Write([]byte(key.String())); err != nil {
		return "", false
	}

	return strings.Join([]string{proxyCachePrefix, hex.EncodeToString(hash.Sum(nil))}, ":"), true
}

func getProxyUserCacheKey(username string, orgID int64) string {
	return fmt.Sprintf("%s:%s:%d", proxyCachePrefix, username, orgID)
}
