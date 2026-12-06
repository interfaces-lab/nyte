package models

import (
	"context"
	"fmt"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/store"
)

// absent is what a writer expects of a blob that must not be there yet.
const absent = "absent"

type readBlobParams struct {
	api.Object

	Name string `json:"name"`
}

type blobResult struct {
	api.Object

	Value   *string `json:"value,omitzero"`
	Version string  `json:"version,omitzero"`
}

type writeBlobParams struct {
	api.Object

	Name   string  `json:"name"`
	Value  *string `json:"value,omitzero"`
	Expect string  `json:"expect,omitzero"`
}

type wroteBlob struct {
	api.Object

	Version string `json:"version,omitzero"`
}

func (m *Models) readBlob(ctx context.Context, _ api.Engine, p readBlobParams) (blobResult, error) {
	var read blobResult

	err := m.store.Read(ctx, func(from *store.Snapshot) error {
		blob, found, err := store.GetBlob(ctx, from, p.Name)
		if found {
			read = blobResult{Value: &blob.Value, Version: blob.Version}
		}

		return err
	})

	return read, err
}

func (m *Models) writeBlob(ctx context.Context, _ api.Engine, p writeBlobParams) (wroteBlob, error) {
	if p.Name == "" {
		return wroteBlob{}, &api.Error{Code: api.CodeBadRequest, Message: "blobs.write: name is empty"}
	}

	var wrote wroteBlob

	err := m.store.Write(ctx, func(tx *store.Tx) error {
		held, found, err := store.GetBlob(ctx, tx, p.Name)
		if err != nil {
			return err
		}

		wantAbsent := p.Expect == absent
		mismatch := (wantAbsent && found) || (!wantAbsent && (!found || held.Version != p.Expect))
		if p.Expect != "" && mismatch {
			return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the blob %q is no longer as expected; read it again and write what follows from it", p.Name)}
		}

		if p.Value == nil {
			return store.DeleteBlob(ctx, tx, p.Name)
		}

		wrote.Version, err = store.PutBlob(ctx, tx, p.Name, *p.Value)

		return err
	})

	return wrote, err
}
