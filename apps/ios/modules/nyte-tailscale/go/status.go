package main

import (
	"strings"

	"tailscale.com/ipn"
	"tailscale.com/ipn/ipnstate"
)

// The states the app draws. They are the backend's states, folded into the
// ones a person acts on.
const (
	stateStopped       = "stopped"
	stateStarting      = "starting"
	stateNeedsLogin    = "needsLogin"
	stateNeedsApproval = "needsApproval"
	stateRunning       = "running"
	stateError         = "error"
)

// Status is this phone's node on the tailnet, as the app sees it.
//
// AuthURL is where the person signs in, once the coordination server has
// given one; a node that needs a login may not have it yet. Name is the
// node's MagicDNS name, Tailnet the tailnet it joined, and Login the
// Tailscale account it is signed in as. They are set while it runs. Error
// says why the node stopped.
type Status struct {
	State   string `json:"state"`
	AuthURL string `json:"authURL,omitempty"`
	Name    string `json:"name,omitempty"`
	Tailnet string `json:"tailnet,omitempty"`
	Login   string `json:"login,omitempty"`
	Error   string `json:"error,omitempty"`
}

// describe reads the backend's status as one of the app's states.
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

// running is a running backend as the app sees it. The backend says Running
// before its first network map gives it its own node and tailnet, and a dial
// then fails, so until both are known the node is still starting.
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
