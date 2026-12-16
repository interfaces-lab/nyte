package store

import (
	"context"
	"path/filepath"
)

const trustSetting = "trust"

// GetTrust reads whether the owner trusts each folder they decided on.
func GetTrust(ctx context.Context, from Reader) (map[string]bool, error) {
	return Setting[map[string]bool](ctx, from, trustSetting)
}

// PutTrust records whether the owner trusts folder.
func PutTrust(ctx context.Context, tx *Tx, folder string, trusted bool) error {
	decisions, err := GetTrust(ctx, tx)
	if err != nil {
		return err
	}
	if decisions == nil {
		decisions = map[string]bool{}
	}
	decisions[folder] = trusted
	return PutSetting(ctx, tx, trustSetting, decisions)
}

// Trusted reports whether decisions trust folder: the decision on the nearest
// folder above it, up to home, or false.
func Trusted(decisions map[string]bool, folder, home string) bool {
	for at := folder; at != "" && at != home; at = filepath.Dir(at) {
		if decided, ok := decisions[at]; ok {
			return decided
		}
		if at == filepath.Dir(at) {
			break
		}
	}
	return false
}
