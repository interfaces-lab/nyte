package proto

import "context"

const (
	MethodServerWhoAmI     = "server.whoami"
	MethodTailscaleStatus  = "server.tailscale.status"
	MethodTailscaleEnable  = "server.tailscale.enable"
	MethodTailscaleDisable = "server.tailscale.disable"
	MethodTailscaleLogin   = "server.tailscale.login"
	MethodTailscaleLogout  = "server.tailscale.logout"
)

const CloseDenied = 4403

type Principal struct {
	Transport string   `json:"transport"`
	Owner     bool     `json:"owner"`
	UserID    string   `json:"user_id,omitempty"`
	LoginName string   `json:"login_name,omitempty"`
	Node      string   `json:"node,omitempty"`
	Tags      []string `json:"tags,omitempty"`
}

func LocalPrincipal() Principal {
	return Principal{Transport: "local", Owner: true}
}

type principalContextKey struct{}

func WithPrincipal(ctx context.Context, p Principal) context.Context {
	return context.WithValue(ctx, principalContextKey{}, p)
}

func PrincipalFromContext(ctx context.Context) Principal {
	if p, ok := ctx.Value(principalContextKey{}).(Principal); ok {
		return p
	}
	return LocalPrincipal()
}

type TailscaleEnableParams struct {
	Hostname            string   `json:"hostname,omitempty"`
	AllowTailnetMembers bool     `json:"allow_tailnet_members,omitempty"`
	Tags                []string `json:"tags,omitempty"`
	ControlURL          string   `json:"control_url,omitempty"`
}

type TailscaleStatus struct {
	Enabled             bool     `json:"enabled"`
	State               string   `json:"state"`
	Hostname            string   `json:"hostname,omitempty"`
	DNSName             string   `json:"dns_name,omitempty"`
	Address             string   `json:"address,omitempty"`
	LoginName           string   `json:"login_name,omitempty"`
	AuthURL             string   `json:"auth_url,omitempty"`
	HTTPS               string   `json:"https"`
	AllowTailnetMembers bool     `json:"allow_tailnet_members"`
	Tags                []string `json:"tags"`
	ControlURL          string   `json:"control_url,omitempty"`
	Error               string   `json:"error,omitempty"`
}
