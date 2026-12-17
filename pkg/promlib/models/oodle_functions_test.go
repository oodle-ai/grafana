package models

import (
	"testing"

	scope "github.com/grafana/grafana/apps/scope/pkg/apis/scope/v0alpha1"
	"github.com/stretchr/testify/require"
)

func TestApplyFiltersAndGroupBy_OodleFunctions(t *testing.T) {
	filters := []scope.ScopeFilter{{Key: "job", Value: "api", Operator: scope.FilterOperatorEquals}}
	tests := []struct {
		query    string
		expected string
	}{
		{`xrate(m[5m])`, `xrate(m{job="api"}[5m])`},
		{`sum by (le) (increase_pure(m[5m]))`, `sum by (le) (increase_pure(m{job="api"}[5m]))`},
		{`label_set(up, "a", "b", "c", "")`, `label_set(up{job="api"}, "a", "b", "c", "")`},
		{`label_match(up, "a", "b.*")`, `label_match(up{job="api"}, "a", "b.*")`},
		{`histogram_share(0.5, m)`, `histogram_share(0.5, m{job="api"})`},
		{`histogram_share(0.5, m, "bounds")`, `histogram_share(0.5, m{job="api"}, "bounds")`},
		{`histogram_quantiles(m, "quantile", 0.5)`, `histogram_quantiles(m{job="api"}, "quantile", 0.5)`},
		{`histogram_quantiles(sum by (le) (rate(m[5m])), "quantile", 0.5, 0.95)`, `histogram_quantiles(sum by (le) (rate(m{job="api"}[5m])), "quantile", 0.5, 0.95)`},
		{`count_gt_over_time(m[1h], 3)`, `count_gt_over_time(m{job="api"}[1h], 3)`},
		{`fill_zeros(m)`, `fill_zeros(m{job="api"})`},
	}
	for _, tt := range tests {
		t.Run(tt.query, func(t *testing.T) {
			expr, err := ApplyFiltersAndGroupBy(tt.query, nil, filters, nil)
			require.NoError(t, err)
			require.Equal(t, tt.expected, expr)
		})
	}
}
