package store

import (
	"context"
	"path/filepath"
)

const trustSetting = "trust"

// GetTrust reads the owner's trust decisions, keyed by folder.
func GetTrust(ctx context.Context, from Reader) (map[string]bool, error) {
	return Setting[map[string]bool](ctx, from, trustSetting)
}

// PutTrust records whether the owner trusts folder, keeping the decisions on
// other folders.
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

// Trusted reports whether decisions trust folder. The decision on folder, or
// else on the nearest folder above it, counts. The search stops before home,
// so a decision on home itself never applies. With no decision, folder isn't
// trusted.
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
