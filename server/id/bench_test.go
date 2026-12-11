package id_test

import (
	"encoding/json/v2"
	"testing"

	"github.com/interfaces-lab/nyte/server/id"
)

func BenchmarkNewChat(b *testing.B) {
	b.ReportAllocs()
	var sink id.Chat
	for b.Loop() {
		sink = id.NewChat()
	}
	_ = sink
}

func BenchmarkString(b *testing.B) {
	chat := id.NewChat()
	b.ReportAllocs()
	var sink string
	for b.Loop() {
		sink = chat.String()
	}
	_ = sink
}

func BenchmarkMarshalText(b *testing.B) {
	chat := id.NewChat()
	b.ReportAllocs()
	var sink []byte
	for b.Loop() {
		var err error
		sink, err = chat.MarshalText()
		if err != nil {
			b.Fatal(err)
		}
	}
	_ = sink
}

func BenchmarkUnmarshalText(b *testing.B) {
	text, err := id.NewChat().MarshalText()
	if err != nil {
		b.Fatal(err)
	}
	b.ReportAllocs()
	var dst id.Chat
	for b.Loop() {
		if err := dst.UnmarshalText(text); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkValue(b *testing.B) {
	chat := id.NewChat()
	b.ReportAllocs()
	var sink any
	for b.Loop() {
		var err error
		sink, err = chat.Value()
		if err != nil {
			b.Fatal(err)
		}
	}
	_ = sink
}

func BenchmarkScan(b *testing.B) {
	val, err := id.NewChat().Value()
	if err != nil {
		b.Fatal(err)
	}
	b.ReportAllocs()
	var dst id.Chat
	for b.Loop() {
		if err := dst.Scan(val); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkJSONMarshal(b *testing.B) {
	type row struct {
		Chat  id.Chat  `json:"chat"`
		Run   id.Run   `json:"run"`
		Entry id.Entry `json:"entry"`
	}
	v := row{Chat: id.NewChat(), Run: id.NewRun(), Entry: id.NewEntry()}
	b.ReportAllocs()
	var sink []byte
	for b.Loop() {
		var err error
		sink, err = json.Marshal(v)
		if err != nil {
			b.Fatal(err)
		}
	}
	_ = sink
}

func BenchmarkJSONUnmarshal(b *testing.B) {
	type row struct {
		Chat  id.Chat  `json:"chat"`
		Run   id.Run   `json:"run"`
		Entry id.Entry `json:"entry"`
	}
	data, err := json.Marshal(row{Chat: id.NewChat(), Run: id.NewRun(), Entry: id.NewEntry()})
	if err != nil {
		b.Fatal(err)
	}
	b.ReportAllocs()
	var dst row
	for b.Loop() {
		if err := json.Unmarshal(data, &dst); err != nil {
			b.Fatal(err)
		}
	}
}
