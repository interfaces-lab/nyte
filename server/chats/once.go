package chats

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type receipt struct {
	Input  string         `json:"input"`
	Result jsontext.Value `json:"result"`
}

// writeOnce makes a call safe to retry. The first call with a request ID
// saves its result beside its work, in the same write; a repeat with the same
// params returns that result without doing the work again, and a repeat with
// other params is refused.
func writeOnce[P, R any](ctx context.Context, s *store.Store, method string, request id.Request, params P, write func(*store.Tx) (R, error)) (R, error) {
	var result R

	input, inputErr := json.Marshal(struct {
		Method string `json:"method"`
		Params P      `json:"params"`
	}{Method: method, Params: params})
	if inputErr != nil {
		return result, inputErr
	}

	// The same call can arrive with its object keys in another order, in a tool
	// call's input for one. Canonical JSON makes those hash alike.
	canonical := jsontext.Value(input)

	if err := canonical.Canonicalize(); err != nil {
		return result, err
	}

	sum := sha256.Sum256(canonical)
	hash := hex.EncodeToString(sum[:])

	err := s.Write(ctx, func(tx *store.Tx) error {
		saved, found, err := store.Get[receipt](ctx, tx, request)
		if err != nil {
			return err
		}

		if found && saved.Input != hash {
			return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("request %s was already used for a different call; make a new request ID for each call", request)}
		}

		if found {
			return json.Unmarshal(saved.Result, &result)
		}

		if result, err = write(tx); err != nil {
			return err
		}

		encoded, err := json.Marshal(result)
		if err != nil {
			return err
		}

		return store.Insert(ctx, tx, request, receipt{Input: hash, Result: encoded})
	})

	return result, err
}
