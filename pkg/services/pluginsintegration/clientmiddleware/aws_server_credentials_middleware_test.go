package clientmiddleware

import (
	"context"
	"net/http"
	"testing"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
	"github.com/grafana/grafana-plugin-sdk-go/backend/handlertest"
	"github.com/stretchr/testify/require"
)

const (
	testBlockedAccount = "111111111111"
	testOtherAccount   = "222222222222"
)

var testBlocked = map[string]struct{}{testBlockedAccount: {}}

func TestCheckAWSServerCredentials(t *testing.T) {
	otherRole := `arn:aws:iam::` + testOtherAccount + `:role/Integration`
	blockedRole := `arn:aws:iam::` + testBlockedAccount + `:role/Internal`

	for _, tc := range []struct {
		name     string
		pluginID string
		jsonData string
		refused  bool
	}{
		// Uses that stay allowed.
		{name: "keys", pluginID: "cloudwatch", jsonData: `{"authType":"keys"}`},
		{name: "keys with a role in a blocked account (the datasource's own keys)", pluginID: "cloudwatch", jsonData: `{"authType":"keys","assumeRoleArn":"` + blockedRole + `"}`},
		{name: "default with a role in another account", pluginID: "cloudwatch", jsonData: `{"authType":"default","assumeRoleArn":"` + otherRole + `","externalId":"x"}`},
		{name: "ec2_iam_role with a role in another account", pluginID: "grafana-athena-datasource", jsonData: `{"authType":"ec2_iam_role","assumeRoleArn":"` + otherRole + `"}`},
		{name: "default with a role in another account in another partition", pluginID: "cloudwatch", jsonData: `{"authType":"default","assumeRoleArn":"arn:aws-us-gov:iam::` + testOtherAccount + `:role/r"}`},
		{name: "role with a path", pluginID: "cloudwatch", jsonData: `{"authType":"default","assumeRoleArn":"arn:aws:iam::` + testOtherAccount + `:role/service-role/r"}`},
		{name: "a plugin that does not use AWS", pluginID: "prometheus", jsonData: `{"authType":"default"}`},
		{name: "a plugin that does not use AWS, with invalid json", pluginID: "prometheus", jsonData: `{"authType":`},
		{name: "a plugin that does not use AWS, with an unusual authType", pluginID: "some-plugin", jsonData: `{"authType":5}`},
		{name: "sigV4 off", pluginID: "grafana-opensearch-datasource", jsonData: `{"sigV4Auth":false,"sigV4AuthType":"default"}`},
		{name: "sigV4 with keys", pluginID: "grafana-opensearch-datasource", jsonData: `{"sigV4Auth":true,"sigV4AuthType":"keys"}`},
		{name: "sigV4 default with a role in another account", pluginID: "prometheus", jsonData: `{"sigV4Auth":true,"sigV4AuthType":"default","sigV4AssumeRoleArn":"` + otherRole + `"}`},

		// Uses of the server's own credentials that are refused.
		{name: "default without a role", pluginID: "cloudwatch", jsonData: `{"authType":"default"}`, refused: true},
		{name: "no authType (the SDK uses default)", pluginID: "cloudwatch", jsonData: `{}`, refused: true},
		{name: "no jsonData", pluginID: "cloudwatch", jsonData: ``, refused: true},
		{name: "empty authType", pluginID: "cloudwatch", jsonData: `{"authType":""}`, refused: true},
		{name: "legacy arn authType", pluginID: "cloudwatch", jsonData: `{"authType":"arn"}`, refused: true},
		{name: "unknown authType", pluginID: "cloudwatch", jsonData: `{"authType":"KEYS"}`, refused: true},
		{name: "authType that is not a string", pluginID: "cloudwatch", jsonData: `{"authType":1}`, refused: true},
		{name: "ec2_iam_role without a role", pluginID: "grafana-athena-datasource", jsonData: `{"authType":"ec2_iam_role"}`, refused: true},
		{name: "credentials without a role", pluginID: "grafana-redshift-datasource", jsonData: `{"authType":"credentials","profile":"x"}`, refused: true},
		{name: "grafana_assume_role without a role", pluginID: "cloudwatch", jsonData: `{"authType":"grafana_assume_role"}`, refused: true},
		{name: "default with a role in a blocked account", pluginID: "cloudwatch", jsonData: `{"authType":"default","assumeRoleArn":"` + blockedRole + `"}`, refused: true},
		{name: "default with a blank role", pluginID: "cloudwatch", jsonData: `{"authType":"default","assumeRoleArn":"  "}`, refused: true},
		{name: "default with a role ARN that is not a role", pluginID: "cloudwatch", jsonData: `{"authType":"default","assumeRoleArn":"arn:aws:iam::` + testOtherAccount + `:user/u"}`, refused: true},
		{name: "default with an ARN that is not IAM", pluginID: "cloudwatch", jsonData: `{"authType":"default","assumeRoleArn":"arn:aws:sts::` + testOtherAccount + `:assumed-role/r/s"}`, refused: true},
		{name: "default with a role that is not a string", pluginID: "cloudwatch", jsonData: `{"authType":"default","assumeRoleArn":["` + otherRole + `"]}`, refused: true},
		{name: "invalid json", pluginID: "cloudwatch", jsonData: `{"authType":`, refused: true},
		{name: "a later key with another case wins, as in the plugin", pluginID: "cloudwatch", jsonData: `{"authType":"default","assumeRoleArn":"` + otherRole + `","ASSUMEROLEARN":""}`, refused: true},
		{name: "a later key with another case sets a blocked role", pluginID: "cloudwatch", jsonData: `{"authType":"default","assumeRoleArn":"` + otherRole + `","AssumeRoleARN":"` + blockedRole + `"}`, refused: true},
		{name: "a later authType with another case", pluginID: "cloudwatch", jsonData: `{"authType":"keys","AUTHTYPE":"default"}`, refused: true},
		{name: "every AWS plugin", pluginID: "grafana-timestream-datasource", jsonData: `{"authType":"default"}`, refused: true},
		{name: "sigV4 default without a role", pluginID: "grafana-opensearch-datasource", jsonData: `{"sigV4Auth":true,"sigV4AuthType":"default"}`, refused: true},
		{name: "sigV4 without an auth type", pluginID: "elasticsearch", jsonData: `{"sigV4Auth":true}`, refused: true},
		{name: "sigV4 default with a role in a blocked account", pluginID: "prometheus", jsonData: `{"sigV4Auth":true,"sigV4AuthType":"ec2_iam_role","sigV4AssumeRoleArn":"` + blockedRole + `"}`, refused: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := checkAWSServerCredentials(tc.pluginID, []byte(tc.jsonData), testBlocked)
			if tc.refused {
				require.ErrorIs(t, err, ErrAWSServerCredentials)
			} else {
				require.NoError(t, err)
			}
		})
	}
}

func TestAWSServerCredentialsMiddleware(t *testing.T) {
	refusedCtx := backend.PluginContext{
		PluginID:                   "cloudwatch",
		DataSourceInstanceSettings: &backend.DataSourceInstanceSettings{JSONData: []byte(`{"authType":"default"}`)},
	}
	allowedCtx := backend.PluginContext{
		PluginID: "cloudwatch",
		DataSourceInstanceSettings: &backend.DataSourceInstanceSettings{
			JSONData: []byte(`{"authType":"default","assumeRoleArn":"arn:aws:iam::` + testOtherAccount + `:role/r"}`),
		},
	}
	newTest := func(t *testing.T) *handlertest.HandlerMiddlewareTest {
		return handlertest.NewHandlerMiddlewareTest(t,
			handlertest.WithMiddlewares(NewAWSServerCredentialsMiddleware([]string{" " + testBlockedAccount + " ", ""})))
	}

	t.Run("a refused query does not reach the plugin", func(t *testing.T) {
		cdt := newTest(t)
		resp, err := cdt.MiddlewareHandler.QueryData(context.Background(), &backend.QueryDataRequest{
			PluginContext: refusedCtx,
			Queries:       []backend.DataQuery{{RefID: "A"}, {RefID: "B"}},
		})
		require.NoError(t, err)
		require.Nil(t, cdt.QueryDataReq)
		for _, ref := range []string{"A", "B"} {
			require.ErrorIs(t, resp.Responses[ref].Error, ErrAWSServerCredentials)
			require.Equal(t, backend.StatusForbidden, resp.Responses[ref].Status)
			require.Equal(t, backend.ErrorSourceDownstream, resp.Responses[ref].ErrorSource)
		}
	})

	t.Run("an allowed query reaches the plugin", func(t *testing.T) {
		cdt := newTest(t)
		_, err := cdt.MiddlewareHandler.QueryData(context.Background(), &backend.QueryDataRequest{PluginContext: allowedCtx})
		require.NoError(t, err)
		require.NotNil(t, cdt.QueryDataReq)
	})

	t.Run("a request without a datasource reaches the plugin", func(t *testing.T) {
		cdt := newTest(t)
		_, err := cdt.MiddlewareHandler.QueryData(context.Background(), &backend.QueryDataRequest{PluginContext: backend.PluginContext{PluginID: "cloudwatch"}})
		require.NoError(t, err)
		require.NotNil(t, cdt.QueryDataReq)
	})

	t.Run("health check", func(t *testing.T) {
		cdt := newTest(t)
		res, err := cdt.MiddlewareHandler.CheckHealth(context.Background(), &backend.CheckHealthRequest{PluginContext: refusedCtx})
		require.NoError(t, err)
		require.Nil(t, cdt.CheckHealthReq)
		require.Equal(t, backend.HealthStatusError, res.Status)
		require.Contains(t, res.Message, "assume role ARN")

		_, err = cdt.MiddlewareHandler.CheckHealth(context.Background(), &backend.CheckHealthRequest{PluginContext: allowedCtx})
		require.NoError(t, err)
		require.NotNil(t, cdt.CheckHealthReq)
	})

	t.Run("resource call", func(t *testing.T) {
		cdt := newTest(t)
		var got *backend.CallResourceResponse
		err := cdt.MiddlewareHandler.CallResource(context.Background(), &backend.CallResourceRequest{PluginContext: refusedCtx},
			backend.CallResourceResponseSenderFunc(func(res *backend.CallResourceResponse) error { got = res; return nil }))
		require.NoError(t, err)
		require.Nil(t, cdt.CallResourceReq)
		require.Equal(t, http.StatusForbidden, got.Status)

		err = cdt.MiddlewareHandler.CallResource(context.Background(), &backend.CallResourceRequest{PluginContext: allowedCtx}, nopCallResourceSender)
		require.NoError(t, err)
		require.NotNil(t, cdt.CallResourceReq)
	})

	t.Run("streams", func(t *testing.T) {
		cdt := newTest(t)
		_, err := cdt.MiddlewareHandler.SubscribeStream(context.Background(), &backend.SubscribeStreamRequest{PluginContext: refusedCtx})
		require.ErrorIs(t, err, ErrAWSServerCredentials)
		require.Nil(t, cdt.SubscribeStreamReq)
		_, err = cdt.MiddlewareHandler.PublishStream(context.Background(), &backend.PublishStreamRequest{PluginContext: refusedCtx})
		require.ErrorIs(t, err, ErrAWSServerCredentials)
		require.Nil(t, cdt.PublishStreamReq)
		err = cdt.MiddlewareHandler.RunStream(context.Background(), &backend.RunStreamRequest{PluginContext: refusedCtx}, backend.NewStreamSender(nil))
		require.ErrorIs(t, err, ErrAWSServerCredentials)
		require.Nil(t, cdt.RunStreamReq)
	})
}
