package store

import (
	"context"
	"path/filepath"
)

const trustSetting = "trust"

func GetTrust(ctx context.Context, from Reader) (map[string]bool, error) {
	return Setting[map[string]bool](ctx, from, trustSetting)
}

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

// Trusted says what the owner decided for a folder or the nearest folder above
// it, and whether they decided at all.
func Trusted(decisions map[string]bool, folder, home string) (trusted, decided bool) {
	for at := folder; at != "" && at != home; at = filepath.Dir(at) {
		if decided, ok := decisions[at]; ok {
			return decided, true
		}
		if at == filepath.Dir(at) {
			break
		}
	}
	return false, false
}
