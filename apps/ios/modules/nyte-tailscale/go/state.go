package main

/*
#include <stdlib.h>

typedef int (*nyte_save)(const char *state);

static int nyte_call_save(nyte_save save, const char *state) {
	return save(state);
}
*/
import "C"

import (
	"errors"
	"sync"
	"unsafe"

	"tailscale.com/ipn"
	"tailscale.com/ipn/store/mem"
)

var errNotSaved = errors.New("the device couldn't save its Tailscale identity")

// iOS deletes an app's files with the app, and a node without its keys comes
// back as another device, which no paired server knows. So the app keeps the
// node's state, and is handed all of it on every write.
type keptState struct {
	mem.Store

	writing sync.Mutex
	save    func(state string) error
}

func newKeptState(state string, save func(string) error) (*keptState, error) {
	kept := &keptState{save: save}
	if state == "" {
		return kept, nil
	}

	return kept, kept.LoadFromJSON([]byte(state))
}

func (s *keptState) WriteState(id ipn.StateKey, value []byte) error {
	s.writing.Lock()
	defer s.writing.Unlock()

	if err := s.Store.WriteState(id, value); err != nil {
		return err
	}

	state, err := s.ExportToJSON()
	if err != nil {
		return err
	}

	return s.save(string(state))
}

func saveWith(save C.nyte_save) func(string) error {
	return func(state string) error {
		text := C.CString(state)
		defer C.free(unsafe.Pointer(text))

		if C.nyte_call_save(save, text) != 0 {
			return errNotSaved
		}

		return nil
	}
}
