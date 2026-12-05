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

func running(now *ipnstate.Status) Status {
	status := Status{State: stateRunning}

	if now.Self != nil {
		status.Name = strings.TrimSuffix(now.Self.DNSName, ".")
		status.Login = now.User[now.Self.UserID].LoginName
	}

	if now.CurrentTailnet != nil {
		status.Tailnet = now.CurrentTailnet.Name
	}

	return status
}
