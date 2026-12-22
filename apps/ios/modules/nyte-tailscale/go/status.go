package main

import (
	"strings"

	"tailscale.com/ipn"
	"tailscale.com/ipn/ipnstate"
)

const (
	stateStopped       = "stopped"
	stateStarting      = "starting"
	stateNeedsLogin    = "needsLogin"
	stateNeedsApproval = "needsApproval"
	stateRunning       = "running"
	stateError         = "error"
)

type Status struct {
	State   string `json:"state"`
	AuthURL string `json:"authURL,omitempty"`
	Name    string `json:"name,omitempty"`
	Tailnet string `json:"tailnet,omitempty"`
	Login   string `json:"login,omitempty"`
	Error   string `json:"error,omitempty"`
}

func describe(now *ipnstate.Status) Status {
	switch now.BackendState {
	case ipn.NeedsLogin.String():
		return Status{State: stateNeedsLogin, AuthURL: now.AuthURL}
	case ipn.NeedsMachineAuth.String():
		return Status{State: stateNeedsApproval}
	case ipn.Stopped.String():
		return Status{State: stateStopped}
	case ipn.Running.String():
		return running(now)
	default:
		return Status{State: stateStarting}
	}
}

func running(now *ipnstate.Status) Status {
	if now.Self == nil || now.CurrentTailnet == nil {
		return Status{State: stateStarting}
	}

	return Status{
		State:   stateRunning,
		Name:    strings.TrimSuffix(now.Self.DNSName, "."),
		Tailnet: now.CurrentTailnet.Name,
		Login:   now.User[now.Self.UserID].LoginName,
	}
}
