package store

import "context"

const trustSetting = "trust"

// GetTrust reads the owner's decisions about folders, each by its absolute
// path: true for a folder whose own files the owner trusts, false for one
// they don't.
func GetTrust(ctx context.Context, from Reader) (map[string]bool, error) {
	return setting[map[string]bool](ctx, from, trustSetting)
}

// PutTrust saves whether the owner trusts a folder.
func PutTrust(ctx context.Context, tx *Tx, folder string, trusted bool) error {
	decisions, err := GetTrust(ctx, tx)
	if err != nil {
		return err
	}

	if decisions == nil {
		decisions = map[string]bool{}
	}

	decisions[folder] = trusted

	return putSetting(ctx, tx, trustSetting, decisions)
}
