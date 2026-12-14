package oauthtoken

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/grafana/grafana/pkg/components/simplejson"
	"github.com/grafana/grafana/pkg/services/datasources"
	"github.com/grafana/grafana/pkg/setting"
)

func TestIsOAuthPassThruEnabledBlock(t *testing.T) {
	ds := &datasources.DataSource{JsonData: simplejson.NewFromAny(map[string]any{"oauthPassThru": true})}

	t.Run("the datasource setting applies by default", func(t *testing.T) {
		s := &Service{Cfg: setting.NewCfg()}
		require.True(t, s.IsOAuthPassThruEnabled(ds))
	})

	t.Run("block_oauth_pass_thru turns it off", func(t *testing.T) {
		cfg := setting.NewCfg()
		cfg.DataProxyBlockOAuthPassThru = true
		s := &Service{Cfg: cfg}
		require.False(t, s.IsOAuthPassThruEnabled(ds))
	})
}
