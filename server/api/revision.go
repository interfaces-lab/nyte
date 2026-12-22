package api

import (
	_ "embed"
	"encoding/json/v2"
	"fmt"
)

//go:embed revision.json
var ledger []byte

type Revision struct {
	Number       int `json:"revision"`
	OldestClient int `json:"oldest_client"`
}

func CurrentRevision() Revision {
	var r Revision
	if err := json.Unmarshal(ledger, &r); err != nil {
		panic(fmt.Sprintf("api: revision.json doesn't decode: %v", err))
	}
	return r
}
