package main

import (
	"errors"
	"testing"

	"tailscale.com/ipn"
)

func TestANodeStartedFromTheSavedStateHasTheKeysItHadBefore(t *testing.T) {
	t.Parallel()

	var saved string
	first, err := newKeptState("", func(state string) error {
		saved = state
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}

	for key, value := range map[ipn.StateKey]string{ipn.MachineKeyStateKey: "machine", "profile-1": "node"} {
		if err := first.WriteState(key, []byte(value)); err != nil {
			t.Fatal(err)
		}
	}

	again, err := newKeptState(saved, func(string) error { return nil })
	if err != nil {
		t.Fatal(err)
	}

	for key, want := range map[ipn.StateKey]string{ipn.MachineKeyStateKey: "machine", "profile-1": "node"} {
		if got, err := again.ReadState(key); err != nil || string(got) != want {
			t.Errorf("%s = %q, %v, want %q", key, got, err, want)
		}
	}
}

func TestAStateThatCannotBeSavedOrReadIsAnError(t *testing.T) {
	t.Parallel()

	kept, err := newKeptState("", func(string) error { return errNotSaved })
	if err != nil {
		t.Fatal(err)
	}
	if err := kept.WriteState("profile-1", []byte("node")); !errors.Is(err, errNotSaved) {
		t.Errorf("write = %v, want %v", err, errNotSaved)
	}

	if _, err := newKeptState("{", kept.save); err == nil {
		t.Error("a state that isn't JSON started a node without its keys")
	}
}
