package workspace

import (
	"bytes"
	"context"
	"encoding/json/v2"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
)

func TestSearchParseRG(t *testing.T) {
	t.Parallel()

	stream := strings.Join([]string{
		`{"type":"begin","data":{"path":{"text":"./a/file.go"}}}`,
		`{"type":"match","data":{"path":{"text":"./a/file.go"},"lines":{"text":"\t\"quoted\" \\\\ needle\r\n"},"line_number":3,"absolute_offset":10,"submatches":[{"match":{"text":"needle"},"start":13,"end":19}]}}`,
		`{"type":"match","data":{"path":{"text":"./a/file.go"},"lines":{"text":"\uD83D\uDE00 \u006Eeedle\n"},"line_number":4,"absolute_offset":35,"submatches":[{"match":{"text":"needle"},"start":5,"end":11}]}}`,
		`{"type":"match","data":{"path":{"text":"./a/file.go"},"lines":{"text":"\n"},"line_number":5,"absolute_offset":50,"submatches":[{"match":{"text":""},"start":0,"end":0}]}}`,
		`{"type":"match","data":{"path":{"text":"./a/file.go"},"lines":{"bytes":"//8="},"line_number":6,"absolute_offset":51,"submatches":[{"match":{"bytes":"//8="},"start":0,"end":2}]}}`,
		`{"type":"end","data":{"path":{"text":"./a/file.go"}}}`,
		`{"data":{"line_number":9,"lines":{"text":"fallback needle\n"},"path":{"text":"./b/\"esc\".go"},"submatches":[{"end":15,"match":{"text":"needle"},"start":9}]},"type":"match"}`,
		`{"data":{"elapsed_total":{"secs":0}},"type":"summary"}`,
	}, "\n") + "\n"

	var got []Found
	res, err := scanSearch(strings.NewReader(stream), searchDefault, new(rgParser).parse, func(f Found) error {
		got = append(got, f)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	want := []Found{
		{
			Path: "a/file.go",
			Matches: []Match{
				{Line: 3, Column: 14, Length: 6, Text: "\t\"quoted\" \\\\ needle"},
				{Line: 4, Column: 4, Length: 6, Text: "😀 needle"},
				{Line: 5, Column: 1, Length: 0, Text: ""},
			},
		},
		{
			Path: "b/\"esc\".go",
			Matches: []Match{
				{Line: 9, Column: 10, Length: 6, Text: "fallback needle"},
			},
		},
	}
	if res.Truncated || !slices.EqualFunc(got, want, func(a, b Found) bool { return a.Path == b.Path && slices.Equal(a.Matches, b.Matches) }) {
		t.Fatalf("got %+v (truncated=%t), want %+v", got, res.Truncated, want)
	}
}

func buildRGStream(files, matchesPerFile int) []byte {
	var buf bytes.Buffer
	longPrefix := strings.Repeat("x", 1200)
	for f := range files {
		path := fmt.Sprintf("./pkg/module_%02d/handler_%02d.go", f/10, f)
		fmt.Fprintf(&buf, `{"type":"begin","data":{"path":{"text":%q}}}`+"\n", path)
		for m := range matchesPerFile {
			var line string
			var start, end int
			switch m % 5 {
			case 0:
				line = fmt.Sprintf("\tval := lookup(\"needle\", %d) // ascii with escapes\n", m)
				start = strings.Index(line, "needle")
				end = start + len("needle")
			case 1:
				line = "😀 a needle after two units, café naïve and a needle again\n"
				start = strings.Index(line, "needle")
				end = start + len("needle")
			case 2:
				line = longPrefix + " needle trailing context\n"
				start = strings.Index(line, "needle")
				end = start + len("needle")
			default:
				line = fmt.Sprintf("func processItem%d(ctx context.Context) error { return needle(ctx) }\n", m)
				start = strings.Index(line, "needle")
				end = start + len("needle")
			}
			lineJSON, _ := json.Marshal(line)
			fmt.Fprintf(&buf,
				`{"type":"match","data":{"path":{"text":%q},"lines":{"text":%s},"line_number":%d,"absolute_offset":%d,"submatches":[{"match":{"text":"needle"},"start":%d,"end":%d}]}}`+"\n",
				path, lineJSON, (m+1)*7, (m+1)*128, start, end,
			)
		}
		fmt.Fprintf(&buf,
			`{"type":"end","data":{"path":{"text":%q},"binary_offset":null,"stats":{"elapsed":{"secs":0,"nanos":120000,"human":"0.000120s"},"searches":1,"searches_with_match":1,"bytes_searched":4096,"bytes_printed":2048,"matched_lines":%d,"matches":%d}}}`+"\n",
			path, matchesPerFile, matchesPerFile,
		)
	}
	fmt.Fprintf(&buf,
		`{"data":{"elapsed_total":{"human":"0.012000s","nanos":12000000,"secs":0},"stats":{"bytes_printed":204800,"bytes_searched":409600,"elapsed":{"human":"0.012000s","nanos":12000000,"secs":0},"matched_lines":%d,"matches":%d,"searches":%d,"searches_with_match":%d}},"type":"summary"}`+"\n",
		files*matchesPerFile, files*matchesPerFile, files, files,
	)
	return buf.Bytes()
}

func BenchmarkSearchParseRG(b *testing.B) {
	stream := buildRGStream(100, 20)
	var r bytes.Reader
	b.ReportAllocs()
	b.ResetTimer()
	for b.Loop() {
		r.Reset(stream)
		files, matches := 0, 0
		res, err := scanSearch(&r, searchDefault, new(rgParser).parse, func(f Found) error {
			files++
			matches += len(f.Matches)
			return nil
		})
		if err != nil {
			b.Fatal(err)
		}
		if res.Truncated || files != 100 || matches != 2000 {
			b.Fatalf("got %d files, %d matches (truncated=%t), want 100 files, 2000 matches", files, matches, res.Truncated)
		}
	}
}

func BenchmarkSearchEndToEnd(b *testing.B) {
	dir := b.TempDir()
	longPrefix := strings.Repeat("x", 1200)
	for f := range 100 {
		sub := filepath.Join(dir, fmt.Sprintf("pkg_%02d", f/10))
		if err := os.MkdirAll(sub, 0o755); err != nil {
			b.Fatal(err)
		}
		var content strings.Builder
		for line := range 50 {
			switch line {
			case 5:
				fmt.Fprintf(&content, "\tval := lookup(\"needle\", %d)\n", f)
			case 15:
				content.WriteString("😀 a needle after two units, café naïve\n")
			case 25:
				content.WriteString(longPrefix + " needle trailing\n")
			case 35:
				fmt.Fprintf(&content, "func handle%d() { return needle() }\n", f)
			case 45:
				fmt.Fprintf(&content, "// final needle in file %d\n", f)
			default:
				fmt.Fprintf(&content, "var paddingLine%d = \"some regular source code content here\"\n", line)
			}
		}
		if err := os.WriteFile(filepath.Join(sub, fmt.Sprintf("file_%02d.go", f)), []byte(content.String()), 0o644); err != nil {
			b.Fatal(err)
		}
	}
	w := New(Options{Dir: b.TempDir()})
	defer w.Close()
	ctx := context.Background()
	var p searchParams
	p.Folder, p.Query = dir, "needle"

	b.ReportAllocs()
	b.ResetTimer()
	for b.Loop() {
		total := 0
		res, err := w.search(ctx, api.Owner{}, p, func(f Found) error {
			total += len(f.Matches)
			return nil
		})
		if err != nil {
			b.Fatal(err)
		}
		if res.Truncated || total != 500 {
			b.Fatalf("got %d matches (truncated=%t), want 500", total, res.Truncated)
		}
	}
}
