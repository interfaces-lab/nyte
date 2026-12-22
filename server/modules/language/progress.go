package language

import (
	"encoding/json/jsontext"
	"encoding/json/v2"
	"slices"
)

type Progress struct {
	Title      string `json:"title"`
	Message    string `json:"message,omitzero"`
	Percentage *int   `json:"percentage,omitzero" jsonschema:"how much is done, from 0 to 100; absent when the server doesn't say"`
	Done       bool   `json:"done,omitzero" jsonschema:"the work has ended, and no other is going on"`
}

type work struct {
	token    string
	progress Progress
}

func (in *instance) progressed(params jsontext.Value) {
	var p struct {
		Token jsontext.Value `json:"token"`
		Value struct {
			Kind       string `json:"kind"`
			Title      string `json:"title"`
			Message    string `json:"message"`
			Percentage *int   `json:"percentage"`
		} `json:"value"`
	}
	if json.Unmarshal(params, &p) != nil {
		return
	}
	token, said := string(p.Token), p.Value
	in.mu.Lock()
	defer in.mu.Unlock()
	at := slices.IndexFunc(in.working, func(w work) bool { return w.token == token })
	if said.Kind == "begin" {
		if at >= 0 {
			in.working = slices.Delete(in.working, at, at+1)
		}
		in.working = append(in.working, work{token: token, progress: Progress{Title: said.Title, Message: said.Message, Percentage: said.Percentage}})
		return
	}
	if at < 0 || said.Kind != "report" && said.Kind != "end" {
		return
	}
	w := in.working[at]
	if said.Message != "" {
		w.progress.Message = said.Message
	}
	if said.Percentage != nil {
		w.progress.Percentage = said.Percentage
	}
	in.working = slices.Delete(in.working, at, at+1)
	switch said.Kind {
	case "report":
		in.working = append(in.working, w)
	case "end":
		w.progress.Done = true
		in.worked = &w.progress
	}
}

func (in *instance) progress() *Progress {
	in.mu.Lock()
	defer in.mu.Unlock()
	if n := len(in.working); n > 0 {
		now := in.working[n-1].progress
		return &now
	}
	return in.worked
}
