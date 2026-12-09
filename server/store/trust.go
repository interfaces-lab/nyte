package store

import "context"

const trustSetting = "trust"

func GetTrust(ctx context.Context, from Reader) (map[string]bool, error) {
	return setting[map[string]bool](ctx, from, trustSetting)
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

	return putSetting(ctx, tx, trustSetting, decisions)
}
