package proto

import "testing"

func BenchmarkParseKey(b *testing.B) {
	encoded := NewKey().String()
	b.ReportAllocs()
	for b.Loop() {
		if _, err := ParseKey(encoded); err != nil {
			b.Fatal(err)
		}
	}
}

func BenchmarkMetadataAPC(b *testing.B) {
	payload := []byte(`{"kind":"resize","rows":40,"cols":120}`)
	buf := make([]byte, 0, 128)
	b.ReportAllocs()
	for b.Loop() {
		buf = AppendMetadataAPC(buf[:0], 1234567890123456789, payload)
	}
}
