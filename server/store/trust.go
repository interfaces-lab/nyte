package store

import (
	"context"
)

const trustSetting = "trust"

func GetTrust(ctx context.Context, from Reader) (map[string]bool, error) {
	return Setting[map[string]bool](ctx, from, trustSetting)
}

// PutTrust forgets the decisions kept under some names and keeps one under others.
func PutTrust(ctx context.Context, tx *Tx, forget, names []string, trusted bool) error {
	decisions, err := GetTrust(ctx, tx)
	if err != nil {
		return err
	}
	if decisions == nil {
		decisions = map[string]bool{}
	}
	for _, name := range forget {
		delete(decisions, name)
	}
	for _, name := range names {
		decisions[name] = trusted
	}
	return PutSetting(ctx, tx, trustSetting, decisions)
}
