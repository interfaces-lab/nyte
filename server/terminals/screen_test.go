//go:build darwin || linux

package terminals_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"go.mitchellh.com/libghostty"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
	"github.com/interfaces-lab/nyte/server/terminals"
)

const screenTimeout = 10 * time.Second

type screenReq = map[string]any

type screenRig struct {
	socket string
	owner  *client.Client
}

type screenWritten struct {
	Cursor terminals.Cursor `json:"cursor"`
}

func openScreenStore(tb testing.TB, path string) *store.Store {
	tb.Helper()

	opened, err := store.Open(tb.Context(), path)
	if err != nil {
		tb.Fatal(err)
	}

	tb.Cleanup(func() { _ = opened.Close() })

	return opened
}

func startScreen(tb testing.TB) *screenRig {
	tb.Helper()

	return serveScreen(tb, openScreenStore(tb, filepath.Join(tb.TempDir(), "nyte.db")))
}

func serveScreen(tb testing.TB, recorded *store.Store) *screenRig {
	tb.Helper()

	folder, err := os.MkdirTemp("/tmp", "nts-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		tb.Fatal(err)
	}

	terms := terminals.New(recorded, nil)

	if err := terms.Recover(tb.Context()); err != nil {
		tb.Fatal(err)
	}

	socket := filepath.Join(folder, "s")
	serving, stop := context.WithCancel(context.Background())
	served := make(chan error, 1)

	go func() {
		served <- connections.Serve(
			serving,
			api.NewRegistry(slices.Concat(terms.Methods(), terms.ScreenMethods())...),
			slog.New(slog.NewTextHandler(io.Discard, nil)),
			connections.Socket{Path: socket, Admit: connections.Owner},
		)
	}()

	tb.Cleanup(func() {
		stop()

		if err := <-served; err != nil {
			tb.Errorf("the server stopped with %v", err)
		}

		if err := terms.Close(); err != nil {
			tb.Errorf("closing the terminals: %v", err)
		}

		_ = os.RemoveAll(folder)
	})

	deadline := time.Now().Add(screenTimeout)

	for {
		owner, err := client.Dial(tb.Context(), socket)
		if err == nil {
			tb.Cleanup(func() { _ = owner.Close() })

			return &screenRig{socket: socket, owner: owner}
		}

		if time.Now().After(deadline) {
			tb.Fatalf("the server never listened on %s: %v", socket, err)
		}

		time.Sleep(time.Millisecond)
	}
}

func screenCall[R any](tb testing.TB, r *screenRig, method string, input screenReq) R {
	tb.Helper()

	var got R

	if err := r.owner.Call(tb.Context(), method, input, &got); err != nil {
		tb.Fatalf("%s %v: %v", method, input, err)
	}

	return got
}

func screenRefused(tb testing.TB, r *screenRig, method string, input screenReq) *api.Error {
	tb.Helper()

	err := r.owner.Call(tb.Context(), method, input, nil)

	refusal, ok := errors.AsType[*api.Error](err)
	if !ok {
		tb.Fatalf("%s %v answered %v, want a refusal", method, input, err)
	}

	return refusal
}

type screenStream struct {
	events <-chan terminals.Output
	text   string
}

func screenAttach(tb testing.TB, ctx context.Context, r *screenRig, input screenReq) *screenStream {
	tb.Helper()

	events := make(chan terminals.Output)
	ended := make(chan struct{})

	go func() {
		defer close(ended)
		defer close(events)

		_ = r.owner.Stream(ctx, "terminals.attach", input, func(raw jsontext.Value) error {
			var got terminals.Output
			if err := json.Unmarshal(raw, &got); err != nil {
				return err
			}

			select {
			case events <- got:
				return nil
			case <-ctx.Done():
				return ctx.Err()
			}
		}, nil)
	}()

	tb.Cleanup(func() { <-ended })

	return &screenStream{events: events}
}

func attachFromStart(tb testing.TB, ctx context.Context, r *screenRig, termID string) *screenStream {
	tb.Helper()

	listed := screenCall[terminals.Listed](tb, r, "terminals.list", screenReq{})
	for _, term := range listed.Terminals {
		if term.ID.String() == termID {
			return screenAttach(tb, ctx, r, screenReq{"id": termID, "after": 0, "epoch": term.Epoch})
		}
	}

	tb.Fatalf("terminal %s not listed", termID)

	return nil
}

func (s *screenStream) until(tb testing.TB, want string) {
	tb.Helper()

	deadline := time.After(screenTimeout)

	for !strings.Contains(s.text, want) {
		select {
		case event, open := <-s.events:
			if !open {
				tb.Fatalf("output ended before %q; got %q", want, s.text)
			}

			s.text += event.Data
		case <-deadline:
			tb.Fatalf("no output within %v with %q; got %q", screenTimeout, want, s.text)
		}
	}
}

func drainAttach(tb testing.TB, r *screenRig, termID string) {
	tb.Helper()

	ctx, cancel := context.WithTimeout(tb.Context(), screenTimeout)
	defer cancel()

	stream := screenAttach(tb, ctx, r, screenReq{"id": termID})
	for range stream.events {
	}

	if ctx.Err() != nil {
		tb.Fatalf("terminal %s never finished draining output", termID)
	}
}

func rowText(row terminals.ScreenRow) string {
	var b strings.Builder
	for _, cell := range row.Cells {
		b.WriteString(cell.Text)
	}

	return b.String()
}

func TestTerminalScreenStyledGraphemesWideAndHyperlinks(t *testing.T) {
	t.Parallel()

	r := startScreen(t)
	termID := id.NewTerminal().String()

	// Line 0: palette black (index 0) + palette red (196), RGB fg/bg/underline + bold/italic/curly underline/strikethrough/overline,
	// repeated styled chars to verify deduplication, wide CJK char, multi-codepoint grapheme cluster, OSC 8 hyperlink.
	// Line 1: RGB background-colored erased line (CellContentBgColorRGB).
	// Line 2: palette background-colored erased line (CellContentBgColorPalette).
	// Line 3: empty line (trimmed to []).
	// Line 4..5: soft-wrapped line ending in a wide char at the last column (Wrapped=true + SpacerHead).
	// Also sets window title via OSC 2 and terminal fg/bg/cursor colors via OSC 10/11/12.
	cmd := `printf '\033]2;nyte-screen\007\033]10;#112233\007\033]11;#445566\007\033]12;#778899\007'` +
		`'\033[38;5;0mZ'` +
		`'\033[38;5;196mAA'` +
		`'\033[0;1;3;4:3;9;53;38;2;10;20;30;48;2;40;50;60;58;2;70;80;90mBB'` +
		`'\033[0m漢'` +
		`'e\314\201'` +
		`'\033]8;;https://example.com/docs\033\\hi\033]8;;\033\\'` +
		`'\r\n\033[48;2;1;2;3m\033[K'` +
		`'\r\n\033[44m\033[K'` +
		`'\033[0m\r\n\r\n'` +
		`'123456789012345678901234567890123456789漢'`

	screenCall[screenWritten](t, r, "terminals.start", screenReq{
		"id":      termID,
		"folder":  t.TempDir(),
		"command": cmd,
		"columns": 40,
		"rows":    6,
	})
	drainAttach(t, r, termID)

	screen := screenCall[terminals.Screen](t, r, "terminals.screen", screenReq{"id": termID})

	if screen.ID.String() != termID {
		t.Fatalf("id = %q, want %q", screen.ID, termID)
	}

	if screen.Epoch == 0 {
		t.Fatal("expected non-zero epoch")
	}

	if screen.Offset <= 0 {
		t.Fatalf("offset = %d, want > 0", screen.Offset)
	}

	if screen.Columns != 40 || screen.Rows != 6 {
		t.Fatalf("size = %dx%d, want 40x6", screen.Columns, screen.Rows)
	}

	if screen.AltScreen {
		t.Fatal("expected primary screen, got alt_screen=true")
	}

	if screen.Title != "nyte-screen" {
		t.Fatalf("title = %q, want %q", screen.Title, "nyte-screen")
	}

	if screen.Colors.Foreground != "#112233" || screen.Colors.Background != "#445566" || screen.Colors.Cursor != "#778899" {
		t.Fatalf("colors = %+v, want fg=#112233 bg=#445566 cursor=#778899", screen.Colors)
	}

	if len(screen.Lines) != 6 {
		t.Fatalf("len(lines) = %d, want 6", len(screen.Lines))
	}

	if len(screen.Styles) == 0 || screen.Styles[0] != (terminals.CellStyle{}) {
		t.Fatalf("styles[0] = %+v, want empty default style", screen.Styles)
	}

	row0 := screen.Lines[0].Cells
	if len(row0) != 10 {
		t.Fatalf("len(row0) = %d, want 10 (cells: %+v)", len(row0), row0)
	}

	// Cell 0: palette index 0 (black) must be preserved, not omitted.
	if row0[0].Text != "Z" || row0[0].Style == 0 {
		t.Fatalf("cell 0 = %+v, want text=Z non-default style", row0[0])
	}

	stZ := screen.Styles[row0[0].Style]
	if stZ.FG == nil || stZ.FG.Palette == nil || *stZ.FG.Palette != 0 {
		t.Fatalf("cell 0 style.FG = %+v, want palette 0", stZ.FG)
	}

	// Cells 1 and 2: ANSI palette 196, deduplicated to same style index.
	if row0[1].Text != "A" || row0[2].Text != "A" || row0[1].Style != row0[2].Style {
		t.Fatalf("cells 1..2 = %+v, %+v, want deduplicated style", row0[1], row0[2])
	}

	stA := screen.Styles[row0[1].Style]
	if stA.FG == nil || stA.FG.Palette == nil || *stA.FG.Palette != 196 {
		t.Fatalf("cell 1 style.FG = %+v, want palette 196", stA.FG)
	}

	// Cells 3 and 4: truecolor RGB + attributes, deduplicated.
	if row0[3].Text != "B" || row0[4].Text != "B" || row0[3].Style != row0[4].Style {
		t.Fatalf("cells 3..4 = %+v, %+v, want deduplicated style", row0[3], row0[4])
	}

	stB := screen.Styles[row0[3].Style]
	if stB.FG == nil || stB.FG.RGB != "#0a141e" {
		t.Fatalf("stB.FG = %+v, want #0a141e", stB.FG)
	}

	if stB.BG == nil || stB.BG.RGB != "#28323c" {
		t.Fatalf("stB.BG = %+v, want #28323c", stB.BG)
	}

	if stB.UnderlineColor == nil || stB.UnderlineColor.RGB != "#46505a" {
		t.Fatalf("stB.UnderlineColor = %+v, want #46505a", stB.UnderlineColor)
	}

	if !stB.Bold || !stB.Italic || stB.Underline != terminals.UnderlineCurly || !stB.Strikethrough || !stB.Overline {
		t.Fatalf("stB flags = %+v, want bold+italic+curly+strikethrough+overline", stB)
	}

	// Cells 5 and 6: wide CJK character + spacer tail.
	if row0[5].Text != "漢" || row0[5].Width != 2 || row0[5].Spacer != "" || row0[5].Style != 0 {
		t.Fatalf("cell 5 = %+v, want wide 漢 width=2 default style", row0[5])
	}

	if row0[6].Text != "" || row0[6].Width != 0 || row0[6].Spacer != terminals.SpacerTail {
		t.Fatalf("cell 6 = %+v, want spacer tail", row0[6])
	}

	// Cell 7: grapheme cluster e + combining acute accent.
	if row0[7].Text != "e\u0301" {
		t.Fatalf("cell 7 text = %q, want %q", row0[7].Text, "e\u0301")
	}

	// Cells 8 and 9: OSC 8 hyperlink.
	for _, idx := range []int{8, 9} {
		if row0[idx].Hyperlink != "https://example.com/docs" {
			t.Fatalf("cell %d hyperlink = %q, want https://example.com/docs", idx, row0[idx].Hyperlink)
		}
	}

	// Line 1: background-colored erased cells (CellContentBgColorRGB) are kept and carry bg RGB.
	row1 := screen.Lines[1].Cells
	if len(row1) != 40 {
		t.Fatalf("len(row1) = %d, want 40 colored cells", len(row1))
	}

	if row1[0].Text != "" || row1[0].Style == 0 {
		t.Fatalf("row1[0] = %+v, want empty cell with bg style", row1[0])
	}

	stBG := screen.Styles[row1[0].Style]
	if stBG.BG == nil || stBG.BG.RGB != "#010203" {
		t.Fatalf("row1 bg style = %+v, want #010203", stBG.BG)
	}

	// Line 2: palette background-colored erased cells (CellContentBgColorPalette).
	row2 := screen.Lines[2].Cells
	if len(row2) != 40 || row2[0].Text != "" || row2[0].Style == 0 {
		t.Fatalf("row2 = len:%d cell0:%+v, want 40 palette-bg cells", len(row2), row2[0])
	}

	stPalBG := screen.Styles[row2[0].Style]
	if stPalBG.BG == nil || stPalBG.BG.Palette == nil || *stPalBG.BG.Palette != 4 {
		t.Fatalf("row2 bg style = %+v, want palette 4 (blue)", stPalBG.BG)
	}

	// Line 3 is empty -> trimmed to empty non-nil slice.
	if screen.Lines[3].Cells == nil || len(screen.Lines[3].Cells) != 0 {
		t.Fatalf("row3 cells = %#v, want empty non-nil slice", screen.Lines[3].Cells)
	}

	// Line 4 soft-wraps into line 5 because 漢 does not fit at column 39 (leaves SpacerHead at col 39).
	if !screen.Lines[4].Wrapped {
		t.Fatal("expected row4.Wrapped = true")
	}

	if len(screen.Lines[4].Cells) != 40 || screen.Lines[4].Cells[39].Spacer != terminals.SpacerHead {
		t.Fatalf("row4[39] = %+v, want spacer head", screen.Lines[4].Cells[len(screen.Lines[4].Cells)-1])
	}

	if got := rowText(screen.Lines[5]); got != "漢" {
		t.Fatalf("row5 text = %q, want 漢", got)
	}

	// Deduplication keeps style table compact (default + Z + A + B + rgb bg + palette bg = 6 styles).
	if len(screen.Styles) != 6 {
		t.Fatalf("len(styles) = %d, want 6: %+v", len(screen.Styles), screen.Styles)
	}

	raw, err := json.Marshal(screen)
	if err != nil {
		t.Fatal(err)
	}

	if !strings.Contains(string(raw), `"cells":[]`) {
		t.Fatalf("expected compact empty cells array in JSON, got %s", raw)
	}
}

func TestTerminalScreenCursor(t *testing.T) {
	t.Parallel()

	r := startScreen(t)
	termID := id.NewTerminal().String()

	screenCall[screenWritten](t, r, "terminals.start", screenReq{
		"id":      termID,
		"folder":  t.TempDir(),
		"command": `printf '\033[3;6H\033[5 q\033[?25lREADY1\r\n'; read line; printf '\033[2;4H\033[2 q\033[?25hREADY2'`,
		"columns": 40,
		"rows":    10,
	})

	out := attachFromStart(t, t.Context(), r, termID)
	out.until(t, "READY1")

	screen := screenCall[terminals.Screen](t, r, "terminals.screen", screenReq{"id": termID})
	if screen.Cursor.Visible {
		t.Fatalf("expected hidden cursor, got %+v", screen.Cursor)
	}

	if screen.Cursor.Style != terminals.CursorBar || !screen.Cursor.Blinking {
		t.Fatalf("cursor = %+v, want bar blinking", screen.Cursor)
	}

	if screen.Cursor.X != 0 || screen.Cursor.Y != 3 {
		t.Fatalf("cursor pos = (%d,%d), want (0,3)", screen.Cursor.X, screen.Cursor.Y)
	}

	screenCall[api.None](t, r, "terminals.write", screenReq{"id": termID, "data": "\n"})
	out.until(t, "READY2")

	for range out.events {
	}

	screen = screenCall[terminals.Screen](t, r, "terminals.screen", screenReq{"id": termID})
	if !screen.Cursor.Visible {
		t.Fatalf("expected visible cursor, got %+v", screen.Cursor)
	}

	if screen.Cursor.Style != terminals.CursorBlock || screen.Cursor.Blinking {
		t.Fatalf("cursor = %+v, want block non-blinking", screen.Cursor)
	}

	if screen.Cursor.X != 9 || screen.Cursor.Y != 1 {
		t.Fatalf("cursor pos = (%d,%d), want (9,1)", screen.Cursor.X, screen.Cursor.Y)
	}
}

func TestTerminalScreenScrollback(t *testing.T) {
	t.Parallel()

	// Verify libghostty's PointTagScreen vs PointTagHistory coordinate semantics directly.
	vt, err := libghostty.NewTerminal(libghostty.WithSize(40, 5), libghostty.WithMaxScrollbackLines(100))
	if err != nil {
		t.Fatal(err)
	}
	defer vt.Close()

	for i := 1; i <= 25; i++ {
		if i > 1 {
			vt.VTWrite([]byte("\r\n"))
		}

		vt.VTWrite(fmt.Appendf(nil, "line-%02d", i))
	}

	sbRows, err := vt.ScrollbackRows()
	if err != nil {
		t.Fatal(err)
	}

	if sbRows != 20 {
		t.Fatalf("libghostty ScrollbackRows = %d, want 20", sbRows)
	}

	readPrefix := func(tag libghostty.PointTag, y uint32) string {
		var b strings.Builder

		for x := range uint16(7) {
			ref, gErr := vt.GridRef(libghostty.Point{Tag: tag, X: x, Y: y})
			if gErr != nil {
				t.Fatalf("GridRef(tag=%d, x=%d, y=%d): %v", tag, x, y, gErr)
			}

			c, cErr := ref.Cell()
			if cErr != nil {
				t.Fatal(cErr)
			}

			cp, cpErr := c.Codepoint()
			if cpErr != nil {
				t.Fatal(cpErr)
			}

			b.WriteRune(rune(cp))
		}

		return b.String()
	}

	if got := readPrefix(libghostty.PointTagScreen, 0); got != "line-01" {
		t.Fatalf("PointTagScreen Y=0 = %q, want line-01", got)
	}

	if got := readPrefix(libghostty.PointTagScreen, 19); got != "line-20" {
		t.Fatalf("PointTagScreen Y=19 = %q, want line-20", got)
	}

	if got := readPrefix(libghostty.PointTagHistory, 0); got != "line-01" {
		t.Fatalf("PointTagHistory Y=0 = %q, want line-01", got)
	}

	if got := readPrefix(libghostty.PointTagHistory, 19); got != "line-20" {
		t.Fatalf("PointTagHistory Y=19 = %q, want line-20", got)
	}

	r := startScreen(t)
	termID := id.NewTerminal().String()

	cmd := `i=1; while [ "$i" -le 25 ]; do printf 'line-%02d' "$i"; if [ "$i" -lt 25 ]; then printf '\r\n'; fi; i=$((i + 1)); done`
	screenCall[screenWritten](t, r, "terminals.start", screenReq{
		"id":      termID,
		"folder":  t.TempDir(),
		"command": cmd,
		"columns": 40,
		"rows":    5,
	})
	drainAttach(t, r, termID)

	def := screenCall[terminals.Screen](t, r, "terminals.screen", screenReq{"id": termID})
	if def.Scrollback.Total < 20 {
		t.Fatalf("scrollback.total = %d, want >= 20", def.Scrollback.Total)
	}

	if len(def.Lines) != 5 {
		t.Fatalf("len(lines) = %d, want 5", len(def.Lines))
	}

	if got := rowText(def.Lines[0]); got != "line-21" {
		t.Fatalf("active line 0 = %q, want line-21", got)
	}

	if got := rowText(def.Lines[4]); got != "line-25" {
		t.Fatalf("active line 4 = %q, want line-25", got)
	}

	if def.Scrollback.Offset != 0 || len(def.Scrollback.Rows) != def.Scrollback.Total {
		t.Fatalf("default scrollback offset=%d len=%d total=%d", def.Scrollback.Offset, len(def.Scrollback.Rows), def.Scrollback.Total)
	}

	if got := rowText(def.Scrollback.Rows[0]); got != "line-01" {
		t.Fatalf("default scrollback[0] = %q, want line-01", got)
	}

	if got := rowText(def.Scrollback.Rows[len(def.Scrollback.Rows)-1]); got != "line-20" {
		t.Fatalf("default scrollback[last] = %q, want line-20", got)
	}

	newest := screenCall[terminals.Screen](t, r, "terminals.screen", screenReq{"id": termID, "scrollback_limit": 4})
	if newest.Scrollback.Total != 20 || newest.Scrollback.Offset != 16 || len(newest.Scrollback.Rows) != 4 {
		t.Fatalf("newest scrollback = total:%d offset:%d len:%d, want 20/16/4", newest.Scrollback.Total, newest.Scrollback.Offset, len(newest.Scrollback.Rows))
	}

	for i, want := range []string{"line-17", "line-18", "line-19", "line-20"} {
		if got := rowText(newest.Scrollback.Rows[i]); got != want {
			t.Fatalf("newest[%d] = %q, want %q", i, got, want)
		}
	}

	oldest := screenCall[terminals.Screen](t, r, "terminals.screen", screenReq{"id": termID, "scrollback_offset": 0, "scrollback_limit": 5})
	if oldest.Scrollback.Total != 20 || oldest.Scrollback.Offset != 0 || len(oldest.Scrollback.Rows) != 5 {
		t.Fatalf("oldest scrollback = total:%d offset:%d len:%d, want 20/0/5", oldest.Scrollback.Total, oldest.Scrollback.Offset, len(oldest.Scrollback.Rows))
	}

	for i, want := range []string{"line-01", "line-02", "line-03", "line-04", "line-05"} {
		if got := rowText(oldest.Scrollback.Rows[i]); got != want {
			t.Fatalf("oldest[%d] = %q, want %q", i, got, want)
		}
	}

	zero := screenCall[terminals.Screen](t, r, "terminals.screen", screenReq{"id": termID, "scrollback_limit": 0})
	if zero.Scrollback.Total != 20 || zero.Scrollback.Rows == nil || len(zero.Scrollback.Rows) != 0 {
		t.Fatalf("zero limit scrollback = %+v, want total=20 and empty non-nil rows", zero.Scrollback)
	}

	if err := screenRefused(t, r, "terminals.screen", screenReq{"id": termID, "scrollback_offset": -1}); err.Code != api.CodeBadRequest {
		t.Fatalf("negative offset code = %q, want bad_request", err.Code)
	}

	if err := screenRefused(t, r, "terminals.screen", screenReq{"id": termID, "scrollback_limit": -1}); err.Code != api.CodeBadRequest {
		t.Fatalf("negative limit code = %q, want bad_request", err.Code)
	}

	// Deep scrollback (>1000 rows) exercises the GridRef fallback path with styles, graphemes, and hyperlinks.
	deepID := id.NewTerminal().String()
	deepCmd := `printf '\033[33m\033]8;;https://example.com/old\033\\old-e\314\201\033]8;;\033\\\033[0m\r\n'; i=2; while [ "$i" -le 1050 ]; do printf 'row-%04d\r\n' "$i"; i=$((i + 1)); done`
	screenCall[screenWritten](t, r, "terminals.start", screenReq{
		"id":      deepID,
		"folder":  t.TempDir(),
		"command": deepCmd,
		"columns": 40,
		"rows":    5,
	})
	drainAttach(t, r, deepID)

	deep := screenCall[terminals.Screen](t, r, "terminals.screen", screenReq{"id": deepID, "scrollback_offset": 0, "scrollback_limit": 3})
	if deep.Scrollback.Total <= 1000 || deep.Scrollback.Offset != 0 || len(deep.Scrollback.Rows) != 3 {
		t.Fatalf("deep scrollback = total:%d offset:%d len:%d", deep.Scrollback.Total, deep.Scrollback.Offset, len(deep.Scrollback.Rows))
	}

	if got := rowText(deep.Scrollback.Rows[0]); got != "old-e\u0301" {
		t.Fatalf("deep scrollback[0] text = %q, want old-e\\u0301", got)
	}

	if deep.Scrollback.Rows[0].Cells[0].Hyperlink != "https://example.com/old" || deep.Scrollback.Rows[0].Cells[0].Style == 0 {
		t.Fatalf("deep scrollback[0][0] = %+v, want hyperlink + yellow style", deep.Scrollback.Rows[0].Cells[0])
	}

	if got := rowText(deep.Scrollback.Rows[1]); got != "row-0002" {
		t.Fatalf("deep scrollback[1] = %q, want row-0002", got)
	}
}

func TestTerminalScreenAltScreenAndResize(t *testing.T) {
	t.Parallel()

	r := startScreen(t)
	termID := id.NewTerminal().String()

	screenCall[screenWritten](t, r, "terminals.start", screenReq{
		"id":      termID,
		"folder":  t.TempDir(),
		"command": `printf 'PRIMARY\r\n\033[?1049h\033[HALT-VIEW'; read line; printf '\033[?1049lBACK'`,
		"columns": 40,
		"rows":    8,
	})

	out := attachFromStart(t, t.Context(), r, termID)
	out.until(t, "ALT-VIEW")

	screen := screenCall[terminals.Screen](t, r, "terminals.screen", screenReq{"id": termID})
	if !screen.AltScreen {
		t.Fatal("expected alt_screen=true")
	}

	if got := rowText(screen.Lines[0]); got != "ALT-VIEW" {
		t.Fatalf("alt row 0 = %q, want ALT-VIEW", got)
	}

	screenCall[screenWritten](t, r, "terminals.resize", screenReq{"id": termID, "columns": 60, "rows": 12})

	resized := screenCall[terminals.Screen](t, r, "terminals.screen", screenReq{"id": termID})
	if resized.Columns != 60 || resized.Rows != 12 || len(resized.Lines) != 12 {
		t.Fatalf("resized screen = %dx%d (len %d), want 60x12", resized.Columns, resized.Rows, len(resized.Lines))
	}

	if !resized.AltScreen {
		t.Fatal("expected alt_screen=true after resize")
	}

	screenCall[api.None](t, r, "terminals.write", screenReq{"id": termID, "data": "\n"})
	out.until(t, "BACK")

	for range out.events {
	}

	after := screenCall[terminals.Screen](t, r, "terminals.screen", screenReq{"id": termID})
	if after.AltScreen {
		t.Fatal("expected alt_screen=false after exiting alt screen")
	}

	if got := rowText(after.Lines[0]); got != "PRIMARY" {
		t.Fatalf("primary row 0 = %q, want PRIMARY", got)
	}
}

func TestTerminalScreenReattachAndRecovered(t *testing.T) {
	t.Parallel()

	dbPath := filepath.Join(t.TempDir(), "nyte.db")
	r := serveScreen(t, openScreenStore(t, dbPath))
	termID := id.NewTerminal().String()

	screenCall[screenWritten](t, r, "terminals.start", screenReq{
		"id":      termID,
		"folder":  t.TempDir(),
		"command": `printf '\033[32mhello-reattach\033[0m'; read line; printf '\r\nafter-reattach'`,
		"columns": 50,
		"rows":    6,
	})

	out := attachFromStart(t, t.Context(), r, termID)
	out.until(t, "hello-reattach")

	// Close first client connection and dial a brand-new client over the Unix socket.
	if err := r.owner.Close(); err != nil {
		t.Fatal(err)
	}

	fresh, err := client.Dial(t.Context(), r.socket)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = fresh.Close() }()

	r2 := &screenRig{socket: r.socket, owner: fresh}

	screen := screenCall[terminals.Screen](t, r2, "terminals.screen", screenReq{"id": termID})
	if got := rowText(screen.Lines[0]); got != "hello-reattach" {
		t.Fatalf("reattached row 0 = %q, want hello-reattach", got)
	}

	if screen.Lines[0].Cells[0].Style == 0 {
		t.Fatal("expected green style on reattached screen")
	}

	// Follow live output starting from screen.Offset + screen.Epoch.
	followOut := screenAttach(t, t.Context(), r2, screenReq{"id": termID, "after": screen.Offset, "epoch": screen.Epoch})
	screenCall[api.None](t, r2, "terminals.write", screenReq{"id": termID, "data": "\n"})
	followOut.until(t, "after-reattach")

	for range followOut.events {
	}

	if strings.Contains(followOut.text, "hello-reattach") {
		t.Fatalf("follow from screen.offset replayed old output: %q", followOut.text)
	}

	if err := screenRefused(t, r2, "terminals.screen", screenReq{"id": id.NewTerminal().String()}); err.Code != api.CodeNotFound {
		t.Fatalf("unknown terminal code = %q, want not_found", err.Code)
	}

	// Recovered terminal from prior server (term.screen == nil) returns valid empty screen without panicking.
	copied := filepath.Join(t.TempDir(), "nyte.db")
	for _, suffix := range []string{"", "-wal"} {
		raw, readErr := os.ReadFile(dbPath + suffix)
		if readErr != nil {
			t.Fatal(readErr)
		}

		if writeErr := os.WriteFile(copied+suffix, raw, 0o600); writeErr != nil {
			t.Fatal(writeErr)
		}
	}

	recoveredServer := serveScreen(t, openScreenStore(t, copied))
	lost := screenCall[terminals.Screen](t, recoveredServer, "terminals.screen", screenReq{"id": termID})

	if lost.ID.String() != termID || lost.Columns != 50 || lost.Rows != 6 {
		t.Fatalf("recovered screen metadata = %+v", lost)
	}

	if lost.Lines == nil || len(lost.Lines) != 0 {
		t.Fatalf("recovered lines = %#v, want empty non-nil slice", lost.Lines)
	}

	if lost.Scrollback.Rows == nil || len(lost.Scrollback.Rows) != 0 || lost.Scrollback.Total != 0 {
		t.Fatalf("recovered scrollback = %+v, want empty", lost.Scrollback)
	}

	if len(lost.Styles) != 1 || lost.Styles[0] != (terminals.CellStyle{}) {
		t.Fatalf("recovered styles = %+v, want single default style", lost.Styles)
	}

	if lost.Cursor.Style != terminals.CursorBlock {
		t.Fatalf("recovered cursor style = %q, want block", lost.Cursor.Style)
	}
}

func TestTerminalScreenSchemas(t *testing.T) {
	t.Parallel()

	if terminals.CursorHollow != "block-hollow" {
		t.Fatalf("CursorHollow = %q, want block-hollow", terminals.CursorHollow)
	}

	cursorEnum := terminals.CursorShape("").JSONSchema().Enum
	wantCursor := []any{terminals.CursorBlock, terminals.CursorBar, terminals.CursorUnderline, terminals.CursorHollow}
	if !slices.Equal(cursorEnum, wantCursor) {
		t.Fatalf("CursorShape schema enum = %v, want %v", cursorEnum, wantCursor)
	}

	trackEnum := terminals.MouseTracking("").JSONSchema().Enum
	wantTrack := []any{terminals.MouseTrackingX10, terminals.MouseTrackingNormal, terminals.MouseTrackingButton, terminals.MouseTrackingAny}
	if !slices.Equal(trackEnum, wantTrack) {
		t.Fatalf("MouseTracking schema enum = %v, want %v", trackEnum, wantTrack)
	}

	fmtEnum := terminals.MouseFormat("").JSONSchema().Enum
	wantFmt := []any{terminals.MouseFormatUTF8, terminals.MouseFormatSGR, terminals.MouseFormatURxvt, terminals.MouseFormatSGRPixels}
	if !slices.Equal(fmtEnum, wantFmt) {
		t.Fatalf("MouseFormat schema enum = %v, want %v", fmtEnum, wantFmt)
	}
}

func TestTerminalScreenModes(t *testing.T) {
	t.Parallel()

	r := startScreen(t)
	termID := id.NewTerminal().String()

	cmd := `printf 'INIT\r\n'; read line; ` +
		`printf '\033[?1049h\033[?1h\033[?66h\033[?2004h\033[?1004h\033[?2031h\033[?2026h\033[?1000h\033[?1006h\033[>5u\033]4;1;#112233\007\033]4;196;rgb:aa/bb/cc\007PHASE1\r\n'; read line; ` +
		`printf '\033[?1002h\033[?1016h\033[?1007l\033]104;1\007PHASE2\r\n'; read line; ` +
		`printf '\033[?1l\033[?66l\033[?2004l\033[?1004l\033[?2031l\033[?2026l\033[?1002l\033[?1000l\033[?1016l\033[?1006l\033[<u\033[?1049l\033]104\007PHASE3'`

	screenCall[screenWritten](t, r, "terminals.start", screenReq{
		"id":      termID,
		"folder":  t.TempDir(),
		"command": cmd,
		"columns": 40,
		"rows":    6,
	})

	out := attachFromStart(t, t.Context(), r, termID)
	out.until(t, "INIT")

	var rawInit jsontext.Value
	if err := r.owner.Call(t.Context(), "terminals.screen", screenReq{"id": termID}, &rawInit); err != nil {
		t.Fatal(err)
	}

	if strings.Contains(string(rawInit), `"modes"`) {
		t.Fatalf("expected default terminal to omit modes, got %s", rawInit)
	}

	if strings.Contains(string(rawInit), `"palette"`) {
		t.Fatalf("expected default terminal to omit palette, got %s", rawInit)
	}

	var s0 terminals.Screen
	if err := json.Unmarshal(rawInit, &s0); err != nil {
		t.Fatal(err)
	}

	if s0.Modes != (terminals.ScreenModes{}) || len(s0.Colors.Palette) != 0 {
		t.Fatalf("initial modes=%+v palette=%+v, want zero", s0.Modes, s0.Colors.Palette)
	}

	screenCall[api.None](t, r, "terminals.write", screenReq{"id": termID, "data": "\n"})
	out.until(t, "PHASE1")

	s1 := screenCall[terminals.Screen](t, r, "terminals.screen", screenReq{"id": termID})
	want1 := terminals.ScreenModes{
		ApplicationCursorKeys: true,
		ApplicationKeypad:     true,
		BracketedPaste:        true,
		FocusEvents:           true,
		AlternateScroll:       true,
		ColorSchemeReport:     true,
		SynchronizedOutput:    true,
		MouseTracking:         terminals.MouseTrackingNormal,
		MouseFormat:           terminals.MouseFormatSGR,
		KittyKeyboard:         5,
	}
	if s1.Modes != want1 {
		t.Fatalf("phase 1 modes = %+v, want %+v", s1.Modes, want1)
	}

	if len(s1.Colors.Palette) != 2 || s1.Colors.Palette["1"] != "#112233" || s1.Colors.Palette["196"] != "#aabbcc" {
		t.Fatalf("phase 1 palette = %+v, want 1:#112233 196:#aabbcc", s1.Colors.Palette)
	}

	screenCall[api.None](t, r, "terminals.write", screenReq{"id": termID, "data": "\n"})
	out.until(t, "PHASE2")

	s2 := screenCall[terminals.Screen](t, r, "terminals.screen", screenReq{"id": termID})
	if s2.Modes.MouseTracking != terminals.MouseTrackingButton || s2.Modes.MouseFormat != terminals.MouseFormatSGRPixels || s2.Modes.AlternateScroll {
		t.Fatalf("phase 2 modes = %+v, want button/sgr-pixels/alt_scroll=false", s2.Modes)
	}

	if len(s2.Colors.Palette) != 1 || s2.Colors.Palette["196"] != "#aabbcc" {
		t.Fatalf("phase 2 palette = %+v, want only 196:#aabbcc", s2.Colors.Palette)
	}

	screenCall[api.None](t, r, "terminals.write", screenReq{"id": termID, "data": "\n"})
	out.until(t, "PHASE3")

	for range out.events {
	}

	var rawEnd jsontext.Value
	if err := r.owner.Call(t.Context(), "terminals.screen", screenReq{"id": termID}, &rawEnd); err != nil {
		t.Fatal(err)
	}

	if strings.Contains(string(rawEnd), `"modes"`) {
		t.Fatalf("expected cleared modes to be omitted, got %s", rawEnd)
	}

	if strings.Contains(string(rawEnd), `"palette"`) {
		t.Fatalf("expected cleared palette to be omitted, got %s", rawEnd)
	}
}

func TestTerminalScreenCacheInvalidation(t *testing.T) {
	t.Parallel()

	r := startScreen(t)
	termID := id.NewTerminal().String()

	screenCall[screenWritten](t, r, "terminals.start", screenReq{
		"id":      termID,
		"folder":  t.TempDir(),
		"command": `printf 'STEP1 "quote" \\slash\\ \033]8;;https://example.com\033\\lnk\033]8;;\033\\'; read line; printf '\033[2;1H\033[31mSTEP2\033[0m'`,
		"columns": 40,
		"rows":    6,
	})

	out := attachFromStart(t, t.Context(), r, termID)
	out.until(t, "lnk")

	var raw1, raw2 jsontext.Value
	if err := r.owner.Call(t.Context(), "terminals.screen", screenReq{"id": termID}, &raw1); err != nil {
		t.Fatal(err)
	}

	if err := r.owner.Call(t.Context(), "terminals.screen", screenReq{"id": termID}, &raw2); err != nil {
		t.Fatal(err)
	}

	if string(raw1) != string(raw2) {
		t.Fatalf("cached repeat response differed:\nfirst:  %s\nsecond: %s", raw1, raw2)
	}

	var decoded terminals.Screen
	if err := json.Unmarshal(raw1, &decoded); err != nil {
		t.Fatal(err)
	}

	remarshaled, err := json.Marshal(decoded)
	if err != nil {
		t.Fatal(err)
	}

	if string(raw1) != string(remarshaled) {
		t.Fatalf("fast JSON encoder differed from standard marshal:\nfast: %s\nstd:  %s", raw1, remarshaled)
	}

	if got := rowText(decoded.Lines[0]); got != `STEP1 "quote" \slash\ lnk` {
		t.Fatalf("step 1 row 0 = %q", got)
	}

	// Resize invalidates cache even without new output bytes.
	screenCall[screenWritten](t, r, "terminals.resize", screenReq{"id": termID, "columns": 55, "rows": 9})

	resized := screenCall[terminals.Screen](t, r, "terminals.screen", screenReq{"id": termID})
	if resized.Columns != 55 || resized.Rows != 9 || len(resized.Lines) != 9 {
		t.Fatalf("after resize got %dx%d (lines=%d), want 55x9", resized.Columns, resized.Rows, len(resized.Lines))
	}

	// New output invalidates cache immediately.
	screenCall[api.None](t, r, "terminals.write", screenReq{"id": termID, "data": "\n"})
	out.until(t, "STEP2")

	for range out.events {
	}

	updated := screenCall[terminals.Screen](t, r, "terminals.screen", screenReq{"id": termID})
	if updated.Offset <= decoded.Offset {
		t.Fatalf("offset did not advance: before=%d after=%d", decoded.Offset, updated.Offset)
	}

	if got := rowText(updated.Lines[1]); got != "STEP2" {
		t.Fatalf("after write row 1 = %q, want STEP2", got)
	}

	if updated.Lines[1].Cells[0].Style == 0 {
		t.Fatal("expected red style on STEP2")
	}
}

func BenchmarkTerminalScreen(b *testing.B) {
	r := startScreen(b)
	termID := id.NewTerminal().String()

	cmd := `i=1; while [ "$i" -le 250 ]; do printf '\033[32mline-%03d\033[0m: hello world from benchmark output\r\n' "$i"; i=$((i + 1)); done`
	screenCall[screenWritten](b, r, "terminals.start", screenReq{
		"id":      termID,
		"folder":  b.TempDir(),
		"command": cmd,
		"columns": 80,
		"rows":    24,
	})
	drainAttach(b, r, termID)

	coldID := id.NewTerminal().String()
	coldCmd := `i=1; while [ "$i" -le 350 ]; do printf '\033[32mline-%03d\033[0m: hello world from benchmark output\r\n' "$i"; i=$((i + 1)); done`
	screenCall[screenWritten](b, r, "terminals.start", screenReq{
		"id":      coldID,
		"folder":  b.TempDir(),
		"command": coldCmd,
		"columns": 80,
		"rows":    24,
	})
	drainAttach(b, r, coldID)

	b.Run("default_200_scrollback", func(b *testing.B) {
		b.ReportAllocs()
		b.ResetTimer()

		for b.Loop() {
			screen := screenCall[terminals.Screen](b, r, "terminals.screen", screenReq{"id": termID})
			if len(screen.Lines) != 24 || len(screen.Scrollback.Rows) != 200 {
				b.Fatalf("unexpected screen size: lines=%d sb=%d", len(screen.Lines), len(screen.Scrollback.Rows))
			}
		}
	})

	b.Run("viewport_only", func(b *testing.B) {
		b.ReportAllocs()
		b.ResetTimer()

		for b.Loop() {
			screen := screenCall[terminals.Screen](b, r, "terminals.screen", screenReq{"id": termID, "scrollback_limit": 0})
			if len(screen.Lines) != 24 || len(screen.Scrollback.Rows) != 0 {
				b.Fatalf("unexpected screen size: lines=%d sb=%d", len(screen.Lines), len(screen.Scrollback.Rows))
			}
		}
	})

	b.Run("explicit_offset_0_limit_200", func(b *testing.B) {
		b.ReportAllocs()
		b.ResetTimer()

		for b.Loop() {
			screen := screenCall[terminals.Screen](b, r, "terminals.screen", screenReq{"id": termID, "scrollback_offset": 0, "scrollback_limit": 200})
			if len(screen.Lines) != 24 || len(screen.Scrollback.Rows) != 200 {
				b.Fatalf("unexpected screen size: lines=%d sb=%d", len(screen.Lines), len(screen.Scrollback.Rows))
			}
		}
	})

	b.Run("cold_decode_200_scrollback", func(b *testing.B) {
		b.ReportAllocs()
		b.ResetTimer()

		i := 0
		for b.Loop() {
			// Cycle across 100 distinct scrollback windows (> 64-entry cache) to force a cold decode every iteration.
			screen := screenCall[terminals.Screen](b, r, "terminals.screen", screenReq{"id": coldID, "scrollback_offset": i % 100, "scrollback_limit": 200})
			if len(screen.Lines) != 24 || len(screen.Scrollback.Rows) != 200 {
				b.Fatalf("unexpected screen size: lines=%d sb=%d", len(screen.Lines), len(screen.Scrollback.Rows))
			}

			i++
		}
	})

	b.Run("server_cached_200_scrollback", func(b *testing.B) {
		terms := terminals.New(openScreenStore(b, filepath.Join(b.TempDir(), "nyte.db")), nil)
		if err := terms.Recover(b.Context()); err != nil {
			b.Fatal(err)
		}
		b.Cleanup(func() { _ = terms.Close() })

		reg := api.NewRegistry(slices.Concat(terms.Methods(), terms.ScreenMethods())...)
		localID := id.NewTerminal()
		if err := terms.Start(b.Context(), terminals.Terminal{ID: localID, Folder: b.TempDir(), Command: cmd, Columns: 80, Rows: 24}); err != nil {
			b.Fatal(err)
		}

		params, err := json.Marshal(screenReq{"id": localID.String()})
		if err != nil {
			b.Fatal(err)
		}

		if _, callErr := reg.Call(b.Context(), api.Owner{}, "terminals.attach", params, func(jsontext.Value) error { return nil }); callErr != nil {
			b.Fatal(callErr)
		}

		// Warm cache once and record wire size.
		warm, callErr := reg.Call(b.Context(), api.Owner{}, "terminals.screen", params, nil)
		if callErr != nil {
			b.Fatal(callErr)
		}

		b.ReportMetric(float64(len(warm)), "wire-B")
		b.ReportAllocs()
		b.ResetTimer()

		for b.Loop() {
			raw, err := reg.Call(b.Context(), api.Owner{}, "terminals.screen", params, nil)
			if err != nil {
				b.Fatal(err)
			}

			if len(raw) != len(warm) {
				b.Fatalf("wire length changed: %d != %d", len(raw), len(warm))
			}
		}
	})

	b.Run("server_cold_200_scrollback", func(b *testing.B) {
		terms := terminals.New(openScreenStore(b, filepath.Join(b.TempDir(), "nyte.db")), nil)
		if err := terms.Recover(b.Context()); err != nil {
			b.Fatal(err)
		}
		b.Cleanup(func() { _ = terms.Close() })

		reg := api.NewRegistry(slices.Concat(terms.Methods(), terms.ScreenMethods())...)
		localID := id.NewTerminal()
		if err := terms.Start(b.Context(), terminals.Terminal{ID: localID, Folder: b.TempDir(), Command: coldCmd, Columns: 80, Rows: 24}); err != nil {
			b.Fatal(err)
		}

		attachParams, err := json.Marshal(screenReq{"id": localID.String()})
		if err != nil {
			b.Fatal(err)
		}

		if _, callErr := reg.Call(b.Context(), api.Owner{}, "terminals.attach", attachParams, func(jsontext.Value) error { return nil }); callErr != nil {
			b.Fatal(callErr)
		}

		reqs := make([]jsontext.Value, 100)
		for i := range reqs {
			p, mErr := json.Marshal(screenReq{"id": localID.String(), "scrollback_offset": i, "scrollback_limit": 200})
			if mErr != nil {
				b.Fatal(mErr)
			}

			reqs[i] = p
		}

		b.ReportAllocs()
		b.ResetTimer()

		i := 0
		for b.Loop() {
			raw, err := reg.Call(b.Context(), api.Owner{}, "terminals.screen", reqs[i%len(reqs)], nil)
			if err != nil {
				b.Fatal(err)
			}

			if len(raw) == 0 {
				b.Fatal("empty response")
			}

			i++
		}
	})
}
