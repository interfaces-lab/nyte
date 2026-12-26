package main

import (
	"testing"

	"tailscale.com/ipn"
)

func TestANodeStartedFromTheSavedStateHasTheKeysItHadBefore(t *testing.T) {
	t.Parallel()

	var saved string
	before := &keptState{save: func(state string) error {
		saved = state
		return nil
	}}
	for _, key := range []ipn.StateKey{ipn.MachineKeyStateKey, "profile-1"} {
		if err := before.WriteState(key, []byte(key)); err != nil {
			t.Fatal(err)
		}
	}

	var after keptState
	if err := after.LoadFromJSON([]byte(saved)); err != nil {
		t.Fatal(err)
	}
	for _, key := range []ipn.StateKey{ipn.MachineKeyStateKey, "profile-1"} {
		if got, err := after.ReadState(key); err != nil || string(got) != string(key) {
			t.Errorf("%s = %q, %v", key, got, err)
		}
	}
}
