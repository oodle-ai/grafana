package clientmiddleware

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strings"

	"github.com/grafana/grafana-plugin-sdk-go/backend"
)

// ErrAWSServerCredentials is the error for a datasource request that would use
// the AWS credentials of the Grafana server in a way that the server does not
// allow.
var ErrAWSServerCredentials = errors.New("this datasource uses the AWS credentials of the Grafana server, which this server allows only to assume a role in another account")

// awsAuthTypePlugins are the plugins that read their AWS authentication from
// the top-level authType and assumeRoleArn fields of jsonData. Other plugins
// that can sign requests for AWS use the sigV4 fields.
var awsAuthTypePlugins = map[string]struct{}{
	"cloudwatch":                       {},
	"grafana-athena-datasource":        {},
	"grafana-redshift-datasource":      {},
	"grafana-timestream-datasource":    {},
	"grafana-x-ray-datasource":         {},
	"grafana-iot-sitewise-datasource":  {},
	"grafana-iot-twinmaker-datasource": {},
	"grafana-aurora-datasource":        {},
}

// awsAuthFields are the jsonData fields that choose AWS credentials. The
// values are read with encoding/json into interface values, as the plugins
// read them with encoding/json: a key matches its field without regard to
// case, and the last matching key wins.
type awsAuthFields struct {
	AuthType           any `json:"authType"`
	AssumeRoleArn      any `json:"assumeRoleArn"`
	SigV4Auth          any `json:"sigV4Auth"`
	SigV4AuthType      any `json:"sigV4AuthType"`
	SigV4AssumeRoleArn any `json:"sigV4AssumeRoleArn"`
}

// iamRoleARN matches an IAM role ARN in any partition and captures the account.
var iamRoleARN = regexp.MustCompile(`^arn:aws[a-z-]*:iam::([0-9]{12}):role/.+$`)

// checkAWSServerCredentials returns an error if a datasource would use the AWS
// credentials of the server other than to assume a role in an account that is
// not blocked. Every authentication provider except keys uses the server's
// credentials: default, ec2_iam_role, credentials, grafana_assume_role, and an
// empty or unknown value, which the AWS SDK treats as default.
func checkAWSServerCredentials(pluginID string, jsonData []byte, blockedAccounts map[string]struct{}) error {
	_, authTypePlugin := awsAuthTypePlugins[pluginID]
	var f awsAuthFields
	if len(jsonData) > 0 {
		if err := json.Unmarshal(jsonData, &f); err != nil {
			if authTypePlugin {
				return fmt.Errorf("%w: cannot read the AWS settings", ErrAWSServerCredentials)
			}
			return nil
		}
	}
	if authTypePlugin {
		if err := checkAWSAuth(f.AuthType, f.AssumeRoleArn, blockedAccounts); err != nil {
			return err
		}
	}
	if sigV4, _ := f.SigV4Auth.(bool); sigV4 {
		if err := checkAWSAuth(f.SigV4AuthType, f.SigV4AssumeRoleArn, blockedAccounts); err != nil {
			return err
		}
	}
	return nil
}

func checkAWSAuth(authType, assumeRoleArn any, blockedAccounts map[string]struct{}) error {
	if t, ok := authType.(string); ok && t == "keys" {
		return nil
	}
	arn, _ := assumeRoleArn.(string)
	arn = strings.TrimSpace(arn)
	if arn == "" {
		return fmt.Errorf("%w: set an assume role ARN", ErrAWSServerCredentials)
	}
	m := iamRoleARN.FindStringSubmatch(arn)
	if m == nil {
		return fmt.Errorf("%w: the assume role ARN is not an IAM role ARN", ErrAWSServerCredentials)
	}
	if _, blocked := blockedAccounts[m[1]]; blocked {
		return fmt.Errorf("%w: the role is in an account that is not allowed", ErrAWSServerCredentials)
	}
	return nil
}

// NewAWSServerCredentialsMiddleware returns a middleware that refuses a
// datasource request that would use the AWS credentials of the server other
// than to assume a role in an account that is not in blockedAccounts. It sits
// in the plugin client, so it applies to core and external plugins alike, and
// to queries, alert rules, health checks, resource calls and streams.
func NewAWSServerCredentialsMiddleware(blockedAccounts []string) backend.HandlerMiddleware {
	blocked := make(map[string]struct{}, len(blockedAccounts))
	for _, a := range blockedAccounts {
		if a = strings.TrimSpace(a); a != "" {
			blocked[a] = struct{}{}
		}
	}
	return backend.HandlerMiddlewareFunc(func(next backend.Handler) backend.Handler {
		return &AWSServerCredentialsMiddleware{
			BaseHandler: backend.NewBaseHandler(next),
			blocked:     blocked,
		}
	})
}

type AWSServerCredentialsMiddleware struct {
	backend.BaseHandler
	blocked map[string]struct{}
}

func (m *AWSServerCredentialsMiddleware) check(pCtx backend.PluginContext) error {
	if pCtx.DataSourceInstanceSettings == nil {
		return nil
	}
	return checkAWSServerCredentials(pCtx.PluginID, pCtx.DataSourceInstanceSettings.JSONData, m.blocked)
}

func (m *AWSServerCredentialsMiddleware) QueryData(ctx context.Context, req *backend.QueryDataRequest) (*backend.QueryDataResponse, error) {
	if req == nil {
		return m.BaseHandler.QueryData(ctx, req)
	}
	if err := m.check(req.PluginContext); err != nil {
		resp := backend.NewQueryDataResponse()
		for _, q := range req.Queries {
			resp.Responses[q.RefID] = backend.ErrorResponseWithErrorSource(backend.DownstreamError(err))
			r := resp.Responses[q.RefID]
			r.Status = backend.StatusForbidden
			resp.Responses[q.RefID] = r
		}
		return resp, nil
	}
	return m.BaseHandler.QueryData(ctx, req)
}

func (m *AWSServerCredentialsMiddleware) CallResource(ctx context.Context, req *backend.CallResourceRequest, sender backend.CallResourceResponseSender) error {
	if req == nil {
		return m.BaseHandler.CallResource(ctx, req, sender)
	}
	if err := m.check(req.PluginContext); err != nil {
		body, _ := json.Marshal(map[string]string{"message": err.Error()})
		return sender.Send(&backend.CallResourceResponse{
			Status:  http.StatusForbidden,
			Headers: map[string][]string{"Content-Type": {"application/json"}},
			Body:    body,
		})
	}
	return m.BaseHandler.CallResource(ctx, req, sender)
}

func (m *AWSServerCredentialsMiddleware) CheckHealth(ctx context.Context, req *backend.CheckHealthRequest) (*backend.CheckHealthResult, error) {
	if req == nil {
		return m.BaseHandler.CheckHealth(ctx, req)
	}
	if err := m.check(req.PluginContext); err != nil {
		return &backend.CheckHealthResult{Status: backend.HealthStatusError, Message: err.Error()}, nil
	}
	return m.BaseHandler.CheckHealth(ctx, req)
}

func (m *AWSServerCredentialsMiddleware) SubscribeStream(ctx context.Context, req *backend.SubscribeStreamRequest) (*backend.SubscribeStreamResponse, error) {
	if req == nil {
		return m.BaseHandler.SubscribeStream(ctx, req)
	}
	if err := m.check(req.PluginContext); err != nil {
		return nil, err
	}
	return m.BaseHandler.SubscribeStream(ctx, req)
}

func (m *AWSServerCredentialsMiddleware) PublishStream(ctx context.Context, req *backend.PublishStreamRequest) (*backend.PublishStreamResponse, error) {
	if req == nil {
		return m.BaseHandler.PublishStream(ctx, req)
	}
	if err := m.check(req.PluginContext); err != nil {
		return nil, err
	}
	return m.BaseHandler.PublishStream(ctx, req)
}

func (m *AWSServerCredentialsMiddleware) RunStream(ctx context.Context, req *backend.RunStreamRequest, sender *backend.StreamSender) error {
	if req == nil {
		return m.BaseHandler.RunStream(ctx, req, sender)
	}
	if err := m.check(req.PluginContext); err != nil {
		return err
	}
	return m.BaseHandler.RunStream(ctx, req, sender)
}
