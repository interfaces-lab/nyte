package workspace

import (
	"bytes"
	"encoding/json/v2"
	"testing"
)

// FuzzRGParserMatchesFallback holds the hand-written parser of rg's match
// lines to a plain JSON decode of the same line: for any path, line text and
// submatch written the way rg writes them, both read the same path, match and
// text, or both refuse the line.
func FuzzRGParserMatchesFallback(f *testing.F) {
	f.Add("./a/file.go", "\t\"quoted\" \\\\ needle\r\n", uint32(3), 13, 19)
	f.Add("./a/\"esc\".go", "😀 needle\n", uint32(4), 5, 11)
	f.Add("x", "\n", uint32(5), 0, 0)
	f.Add("ctl\x01", "a\x00b\u2028c\\u0041\n", uint32(1), 1, 3)
	f.Add("p", "short", uint32(7), 2, 99)
	f.Add("p", "back", uint32(7), -1, 2)

	type text struct {
		Text string `json:"text"`
	}
	type submatch struct {
		Match text `json:"match"`
		Start int  `json:"start"`
		End   int  `json:"end"`
	}
	type data struct {
		Path           text       `json:"path"`
		Lines          text       `json:"lines"`
		LineNumber     uint32     `json:"line_number"`
		AbsoluteOffset uint32     `json:"absolute_offset"`
		Submatches     []submatch `json:"submatches"`
	}
	type match struct {
		Type string `json:"type"`
		Data data   `json:"data"`
	}

	f.Fuzz(func(t *testing.T, path, line string, number uint32, start, end int) {
		matched := ""
		if 0 <= start && start <= end && end <= len(line) {
			matched = line[start:end]
		}
		encoded, err := json.Marshal(match{Type: "match", Data: data{
			Path:           text{path},
			Lines:          text{line},
			LineNumber:     number,
			AbsoluteOffset: number * 7,
			Submatches:     []submatch{{Match: text{matched}, Start: start, End: end}},
		}})
		if err != nil {
			t.Skip("rg writes text that isn't UTF-8 as bytes, which only the fallback reads")
		}

		fastPath, fastMatch, fastText, fastOK := new(rgParser).parse(encoded)
		slowPath, slowMatch, slowText, slowOK := new(rgParser).parseFallback(encoded)
		if fastOK != slowOK || !bytes.Equal(fastPath, slowPath) || fastMatch != slowMatch || !bytes.Equal(fastText, slowText) {
			t.Fatalf("%s\nparse read %q %+v %q %t\nthe fallback %q %+v %q %t", encoded, fastPath, fastMatch, fastText, fastOK, slowPath, slowMatch, slowText, slowOK)
		}
	})
}
