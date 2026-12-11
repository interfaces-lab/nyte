package terminals

import (
	"container/list"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"strconv"
	"sync"
	"unicode/utf8"

	"github.com/google/jsonschema-go/jsonschema"
	"go.mitchellh.com/libghostty"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
)

const (
	defaultScrollbackLimit = 200
	maxScrollbackLimit     = 1000
	screenCacheSize        = 64
	maxPooledScratch       = 4
)

type CursorShape string

const (
	CursorBlock     CursorShape = "block"
	CursorBar       CursorShape = "bar"
	CursorUnderline CursorShape = "underline"
	CursorHollow    CursorShape = "block-hollow"
)

func (CursorShape) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{CursorBlock, CursorBar, CursorUnderline, CursorHollow}}
}

type UnderlineStyle string

const (
	UnderlineSingle UnderlineStyle = "single"
	UnderlineDouble UnderlineStyle = "double"
	UnderlineCurly  UnderlineStyle = "curly"
	UnderlineDotted UnderlineStyle = "dotted"
	UnderlineDashed UnderlineStyle = "dashed"
)

func (UnderlineStyle) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{UnderlineSingle, UnderlineDouble, UnderlineCurly, UnderlineDotted, UnderlineDashed}}
}

type SpacerKind string

const (
	SpacerTail SpacerKind = "tail"
	SpacerHead SpacerKind = "head"
)

func (SpacerKind) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{SpacerTail, SpacerHead}}
}

type MouseTracking string

const (
	MouseTrackingX10    MouseTracking = "x10"
	MouseTrackingNormal MouseTracking = "normal"
	MouseTrackingButton MouseTracking = "button"
	MouseTrackingAny    MouseTracking = "any"
)

func (MouseTracking) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{MouseTrackingX10, MouseTrackingNormal, MouseTrackingButton, MouseTrackingAny}}
}

type MouseFormat string

const (
	MouseFormatUTF8      MouseFormat = "utf8"
	MouseFormatSGR       MouseFormat = "sgr"
	MouseFormatURxvt     MouseFormat = "urxvt"
	MouseFormatSGRPixels MouseFormat = "sgr-pixels"
)

func (MouseFormat) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{MouseFormatUTF8, MouseFormatSGR, MouseFormatURxvt, MouseFormatSGRPixels}}
}

type screenParams struct {
	api.Object

	ID               id.Terminal `json:"id"`
	ScrollbackOffset *int        `json:"scrollback_offset,omitzero"`
	ScrollbackLimit  *int        `json:"scrollback_limit,omitzero"`
}

type Screen struct {
	api.Object

	ID         id.Terminal  `json:"id"`
	Epoch      int64        `json:"epoch,omitzero"`
	Offset     int64        `json:"offset"`
	Columns    uint16       `json:"columns"`
	Rows       uint16       `json:"rows"`
	AltScreen  bool         `json:"alt_screen,omitzero"`
	Title      string       `json:"title,omitzero"`
	Cursor     ScreenCursor `json:"cursor"`
	Colors     ScreenColors `json:"colors"`
	Modes      ScreenModes  `json:"modes,omitzero"`
	Styles     []CellStyle  `json:"styles"`
	Lines      []ScreenRow  `json:"lines"`
	Scrollback Scrollback   `json:"scrollback"`

	rawJSON jsontext.Value
}

func (s Screen) MarshalJSONTo(enc *jsontext.Encoder) error {
	if len(s.rawJSON) > 0 {
		return enc.WriteValue(s.rawJSON)
	}

	type plain Screen

	return json.MarshalEncode(enc, plain(s))
}

type ScreenCursor struct {
	X        uint16      `json:"x"`
	Y        uint16      `json:"y"`
	Visible  bool        `json:"visible"`
	Blinking bool        `json:"blinking,omitzero"`
	Style    CursorShape `json:"style"`
	WideTail bool        `json:"wide_tail,omitzero"`
}

type ScreenColors struct {
	Foreground string            `json:"foreground,omitzero"`
	Background string            `json:"background,omitzero"`
	Cursor     string            `json:"cursor,omitzero"`
	Palette    map[string]string `json:"palette,omitzero"`
}

type ScreenModes struct {
	ApplicationCursorKeys bool          `json:"application_cursor_keys,omitzero"`
	ApplicationKeypad     bool          `json:"application_keypad,omitzero"`
	BracketedPaste        bool          `json:"bracketed_paste,omitzero"`
	FocusEvents           bool          `json:"focus_events,omitzero"`
	AlternateScroll       bool          `json:"alternate_scroll,omitzero"`
	ColorSchemeReport     bool          `json:"color_scheme_report,omitzero"`
	SynchronizedOutput    bool          `json:"synchronized_output,omitzero"`
	MouseTracking         MouseTracking `json:"mouse_tracking,omitzero"`
	MouseFormat           MouseFormat   `json:"mouse_format,omitzero"`
	KittyKeyboard         uint8         `json:"kitty_keyboard,omitzero"`
}

type CellColor struct {
	Palette *uint8 `json:"palette,omitzero"`
	RGB     string `json:"rgb,omitzero"`
}

type CellStyle struct {
	FG             *CellColor     `json:"fg,omitzero"`
	BG             *CellColor     `json:"bg,omitzero"`
	UnderlineColor *CellColor     `json:"underline_color,omitzero"`
	Bold           bool           `json:"bold,omitzero"`
	Italic         bool           `json:"italic,omitzero"`
	Faint          bool           `json:"faint,omitzero"`
	Blink          bool           `json:"blink,omitzero"`
	Inverse        bool           `json:"inverse,omitzero"`
	Invisible      bool           `json:"invisible,omitzero"`
	Strikethrough  bool           `json:"strikethrough,omitzero"`
	Overline       bool           `json:"overline,omitzero"`
	Underline      UnderlineStyle `json:"underline,omitzero"`
}

type ScreenCell struct {
	Text      string     `json:"text,omitzero"`
	Width     uint8      `json:"width,omitzero"`
	Spacer    SpacerKind `json:"spacer,omitzero"`
	Style     int        `json:"style,omitzero"`
	Hyperlink string     `json:"hyperlink,omitzero"`
}

type ScreenRow struct {
	Cells   []ScreenCell `json:"cells"`
	Wrapped bool         `json:"wrapped,omitzero"`
}

type Scrollback struct {
	Total  int         `json:"total"`
	Offset int         `json:"offset"`
	Rows   []ScreenRow `json:"rows"`
}

func (t *Terminals) ScreenMethods() []api.Method {
	return []api.Method{
		api.Define("terminals.screen", "Read a terminal's parsed screen, cursor, colors, active input modes, and a window of its scrollback, ready to paint and drive input without client-side terminal emulation. offset is the byte offset reflected in the screen, matching terminals.attach so a caller can follow live output from there. styles is a deduplicated style table whose index 0 is the default style. lines holds the active viewport rows with trailing default-styled blank cells trimmed; a terminal an earlier server ran has empty lines. colors.palette carries only indices overridden via OSC 4. modes omits default-off flags so plain terminals omit it. scrollback_offset is a 0-based index from the oldest scrollback row (omitted returns the newest scrollback_limit rows immediately above the active viewport). scrollback_limit defaults to 200, is capped at 1000, and 0 returns no scrollback rows while still reporting scrollback.total.", t.screen, api.Repeatable),
	}
}

func (t *Terminals) screen(_ context.Context, _ api.Owner, p screenParams) (Screen, error) {
	limit := defaultScrollbackLimit
	if p.ScrollbackLimit != nil {
		if *p.ScrollbackLimit < 0 {
			return Screen{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("scrollback_limit is %d; give 0 or more", *p.ScrollbackLimit)}
		}

		limit = min(*p.ScrollbackLimit, maxScrollbackLimit)
	}

	if p.ScrollbackOffset != nil && *p.ScrollbackOffset < 0 {
		return Screen{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("scrollback_offset is %d; give 0 or more", *p.ScrollbackOffset)}
	}

	term, err := t.find(p.ID)
	if err != nil {
		return Screen{}, err
	}

	t.mu.Lock()
	defer t.mu.Unlock()

	offset := term.end - int64(len(term.held))
	vt := term.screen
	if vt == nil {
		return Screen{
			ID:         term.ID,
			Epoch:      term.Epoch,
			Offset:     offset,
			Columns:    term.Columns,
			Rows:       term.Rows,
			Cursor:     ScreenCursor{Style: CursorBlock},
			Styles:     []CellStyle{{}},
			Lines:      []ScreenRow{},
			Scrollback: Scrollback{Rows: []ScreenRow{}},
		}, nil
	}

	scrollbackRows, err := vt.ScrollbackRows()
	if err != nil {
		return Screen{}, err
	}

	total := int(scrollbackRows)

	var start, count int
	if p.ScrollbackOffset == nil {
		start = max(0, total-limit)
		count = total - start
	} else {
		start = min(*p.ScrollbackOffset, total)
		count = min(limit, total-start)
	}

	key := screenCacheKey{
		id:      term.ID,
		epoch:   term.Epoch,
		changed: term.changed,
		offset:  offset,
		cols:    term.Columns,
		rows:    term.Rows,
		start:   start,
		count:   count,
	}
	if cached, ok := globalScreenCache.get(key); ok {
		return cached, nil
	}

	out, err := buildScreen(vt, term.ID, term.Epoch, offset, total, start, count)
	if err != nil {
		return Screen{}, err
	}

	if raw, encErr := encodeScreenJSON(&out); encErr == nil {
		out.rawJSON = raw
	}

	globalScreenCache.put(key, out)

	return out, nil
}

func buildScreen(vt *libghostty.Terminal, termID id.Terminal, epoch, offset int64, total, start, count int) (Screen, error) {
	cols, err := vt.Cols()
	if err != nil {
		return Screen{}, err
	}

	rows, err := vt.Rows()
	if err != nil {
		return Screen{}, err
	}

	activeScreen, err := vt.ActiveScreen()
	if err != nil {
		return Screen{}, err
	}

	altScreen := activeScreen == libghostty.ScreenAlternate

	title, err := vt.Title()
	if err != nil {
		return Screen{}, err
	}

	colors, err := readScreenColors(vt)
	if err != nil {
		return Screen{}, err
	}

	modes, err := readScreenModes(vt, altScreen)
	if err != nil {
		return Screen{}, err
	}

	rs, err := libghostty.NewRenderState()
	if err != nil {
		return Screen{}, err
	}
	defer rs.Close()

	// Overscan pulls recent scrollback into RenderState, avoiding per-cell GridRef walks.
	requestedOverscan := count > 0 && total-start <= maxScrollbackLimit
	if requestedOverscan {
		above := uint16(total - start) //nolint:gosec // Bounded by maxScrollbackLimit (1000).
		if ovErr := rs.SetOverscan(libghostty.RenderStateOverscan{Above: above}); ovErr != nil {
			return Screen{}, ovErr
		}
	}

	if updateErr := rs.Update(vt); updateErr != nil {
		return Screen{}, updateErr
	}

	var capturedAbove int
	if requestedOverscan {
		ov, ovErr := rs.Overscan()
		if ovErr != nil {
			return Screen{}, ovErr
		}

		capturedAbove = int(ov.Above)
	}

	cur, err := rs.Cursor()
	if err != nil {
		return Screen{}, err
	}

	cursor := ScreenCursor{
		X:        cur.ViewportX,
		Y:        cur.ViewportY,
		Visible:  cur.Visible,
		Blinking: cur.Blinking,
		Style:    cursorShape(cur.VisualStyle),
		WideTail: cur.WideTail,
	}

	if !cur.ViewportHasValue {
		if x, xErr := vt.CursorX(); xErr == nil {
			cursor.X = x
		}

		if y, yErr := vt.CursorY(); yErr == nil {
			cursor.Y = y
		}

		cursor.WideTail = false
	}

	scratch, err := acquireRenderScratch()
	if err != nil {
		return Screen{}, err
	}
	defer releaseRenderScratch(scratch)

	dec := screenDecoder{
		vt:      vt,
		layout:  packedCellLayout(),
		scratch: scratch,
		styles: styleTable{
			styles: []CellStyle{{}},
			index:  map[styleKey]int{{}: 0},
		},
	}

	lines, sbRows, err := dec.readRenderRows(rs, cols, rows, total, start, count, capturedAbove)
	if err != nil {
		return Screen{}, err
	}

	if count > 0 && len(sbRows) != count {
		sbRows, err = dec.readScrollbackGrid(cols, start, count)
		if err != nil {
			return Screen{}, err
		}
	}

	return Screen{
		ID:         termID,
		Epoch:      epoch,
		Offset:     offset,
		Columns:    cols,
		Rows:       rows,
		AltScreen:  altScreen,
		Title:      title,
		Cursor:     cursor,
		Colors:     colors,
		Modes:      modes,
		Styles:     dec.styles.styles,
		Lines:      lines,
		Scrollback: Scrollback{Total: total, Offset: start, Rows: sbRows},
	}, nil
}

func readScreenColors(vt *libghostty.Terminal) (ScreenColors, error) {
	var colors ScreenColors

	fg, err := vt.ColorForeground()
	if err != nil {
		return ScreenColors{}, err
	}

	bg, err := vt.ColorBackground()
	if err != nil {
		return ScreenColors{}, err
	}

	curColor, err := vt.ColorCursor()
	if err != nil {
		return ScreenColors{}, err
	}

	if fg != nil {
		colors.Foreground = formatRGB(*fg)
	}

	if bg != nil {
		colors.Background = formatRGB(*bg)
	}

	if curColor != nil {
		colors.Cursor = formatRGB(*curColor)
	}

	curPal, err := vt.ColorPalette()
	if err != nil {
		return ScreenColors{}, err
	}

	if curPal != nil {
		defPal, defErr := vt.ColorPaletteDefault()
		if defErr != nil {
			return ScreenColors{}, defErr
		}

		if defPal != nil && *curPal != *defPal {
			overrides := make(map[string]string)
			for i := range curPal {
				if curPal[i] != defPal[i] {
					overrides[strconv.Itoa(i)] = formatRGB(curPal[i])
				}
			}

			colors.Palette = overrides
		}
	}

	return colors, nil
}

type modeChoice[T ~string] struct {
	mode  libghostty.Mode
	value T
}

func firstActiveMode[T ~string](vt *libghostty.Terminal, choices []modeChoice[T]) (T, error) {
	for _, c := range choices {
		on, err := vt.Mode(c.mode)
		if err != nil {
			return "", err
		}

		if on {
			return c.value, nil
		}
	}

	return "", nil
}

func readScreenModes(vt *libghostty.Terminal, altScreen bool) (ScreenModes, error) {
	var modes ScreenModes

	flags := [...]struct {
		mode libghostty.Mode
		dst  *bool
	}{
		{libghostty.ModeCursorKeys, &modes.ApplicationCursorKeys},
		{libghostty.ModeKeypadKeys, &modes.ApplicationKeypad},
		{libghostty.ModeBracketedPaste, &modes.BracketedPaste},
		{libghostty.ModeFocusEvent, &modes.FocusEvents},
		{libghostty.ModeReportColorScheme, &modes.ColorSchemeReport},
		{libghostty.ModeSynchronizedOutput, &modes.SynchronizedOutput},
	}

	for _, f := range flags {
		v, err := vt.Mode(f.mode)
		if err != nil {
			return ScreenModes{}, err
		}

		*f.dst = v
	}

	if altScreen {
		v, err := vt.Mode(libghostty.ModeMouseAlternateScroll)
		if err != nil {
			return ScreenModes{}, err
		}

		modes.AlternateScroll = v
	}

	mouseTracking, err := vt.MouseTracking()
	if err != nil {
		return ScreenModes{}, err
	}

	if mouseTracking {
		modes.MouseTracking, err = firstActiveMode(vt, []modeChoice[MouseTracking]{
			{libghostty.ModeMouseEventAny, MouseTrackingAny},
			{libghostty.ModeMouseEventButton, MouseTrackingButton},
			{libghostty.ModeMouseEventNormal, MouseTrackingNormal},
			{libghostty.ModeMouseEventX10, MouseTrackingX10},
		})
		if err != nil {
			return ScreenModes{}, err
		}
	}

	modes.MouseFormat, err = firstActiveMode(vt, []modeChoice[MouseFormat]{
		{libghostty.ModeMouseFormatSGRPixels, MouseFormatSGRPixels},
		{libghostty.ModeMouseFormatSGR, MouseFormatSGR},
		{libghostty.ModeMouseFormatURxvt, MouseFormatURxvt},
		{libghostty.ModeMouseFormatUTF8, MouseFormatUTF8},
	})
	if err != nil {
		return ScreenModes{}, err
	}

	kittyFlags, err := vt.KittyKeyboardFlags()
	if err != nil {
		return ScreenModes{}, err
	}

	modes.KittyKeyboard = uint8(kittyFlags)

	return modes, nil
}

type screenCacheKey struct {
	id      id.Terminal
	epoch   int64
	changed Cursor
	offset  int64
	cols    uint16
	rows    uint16
	start   int
	count   int
}

type screenCacheEntry struct {
	key    screenCacheKey
	screen Screen
}

type screenCache struct {
	mu      sync.Mutex
	entries map[screenCacheKey]*list.Element
	order   *list.List
}

var globalScreenCache = &screenCache{
	entries: make(map[screenCacheKey]*list.Element, screenCacheSize),
	order:   list.New(),
}

func (c *screenCache) get(key screenCacheKey) (Screen, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()

	elem, ok := c.entries[key]
	if !ok {
		return Screen{}, false
	}

	c.order.MoveToFront(elem)

	return elem.Value.(*screenCacheEntry).screen, true
}

func (c *screenCache) put(key screenCacheKey, screen Screen) {
	c.mu.Lock()
	defer c.mu.Unlock()

	if elem, ok := c.entries[key]; ok {
		elem.Value.(*screenCacheEntry).screen = screen
		c.order.MoveToFront(elem)

		return
	}

	c.entries[key] = c.order.PushFront(&screenCacheEntry{key: key, screen: screen})
	if c.order.Len() > screenCacheSize {
		oldest := c.order.Back()
		c.order.Remove(oldest)
		delete(c.entries, oldest.Value.(*screenCacheEntry).key)
	}
}

type renderScratch struct {
	ri        *libghostty.RenderStateRowIterator
	rc        *libghostty.RenderStateRowCells
	utf8Buf   []byte
	rowLimits []int
	rowViews  []libghostty.CellsView
}

var (
	scratchMu   sync.Mutex
	scratchPool []*renderScratch
)

func acquireRenderScratch() (*renderScratch, error) {
	scratchMu.Lock()
	if n := len(scratchPool); n > 0 {
		s := scratchPool[n-1]
		scratchPool[n-1] = nil
		scratchPool = scratchPool[:n-1]
		scratchMu.Unlock()

		return s, nil
	}
	scratchMu.Unlock()

	ri, err := libghostty.NewRenderStateRowIterator()
	if err != nil {
		return nil, err
	}

	rc, err := libghostty.NewRenderStateRowCells()
	if err != nil {
		ri.Close()
		return nil, err
	}

	return &renderScratch{ri: ri, rc: rc}, nil
}

func releaseRenderScratch(s *renderScratch) {
	s.utf8Buf = resetSlice(s.utf8Buf, 4096)
	s.rowLimits = resetSlice(s.rowLimits, 2048)
	clear(s.rowViews)
	s.rowViews = resetSlice(s.rowViews, 2048)

	scratchMu.Lock()
	if len(scratchPool) < maxPooledScratch {
		scratchPool = append(scratchPool, s)
		scratchMu.Unlock()

		return
	}
	scratchMu.Unlock()

	s.ri.Close()
	s.rc.Close()
}

func resetSlice[T any](s []T, maxCap int) []T {
	if cap(s) > maxCap {
		return nil
	}

	return s[:0]
}

var asciiStrings = func() [128]string {
	var table [128]string
	for i := range table {
		table[i] = string(rune(i))
	}

	return table
}()

func codepointText(cp uint32) string {
	if cp < uint32(len(asciiStrings)) {
		return asciiStrings[cp]
	}

	return string(codepointRune(cp))
}

type bitField struct {
	shift uint8
	mask  uint64
}

func makeBitField(lsb, width uint8) bitField {
	return bitField{shift: lsb, mask: (uint64(1) << width) - 1}
}

func (f bitField) u8(v uint64) uint8   { return uint8((v >> f.shift) & f.mask) }  //nolint:gosec // Bitfield width <= 8 bits.
func (f bitField) u16(v uint64) uint16 { return uint16((v >> f.shift) & f.mask) } //nolint:gosec // Bitfield width <= 16 bits.
func (f bitField) u32(v uint64) uint32 { return uint32((v >> f.shift) & f.mask) } //nolint:gosec // Bitfield width <= 32 bits.
func (f bitField) shiftedMask() uint64 { return f.mask << f.shift }

type cellLayout struct {
	contentTag    bitField
	codepoint     bitField
	bgPalette     bitField
	bgR           bitField
	bgG           bitField
	bgB           bitField
	styleID       bitField
	wide          bitField
	hyperlink     bitField
	nonBlankMask  uint64
	plainTextMask uint64
}

var (
	cellLayoutOnce  sync.Once
	cellLayoutCache cellLayout
)

type manifestBits struct {
	LSB   uint8 `json:"lsb"`
	Width uint8 `json:"width"`
}

func packedCellLayout() *cellLayout {
	cellLayoutOnce.Do(func() {
		var manifest struct {
			Schema int `json:"schema"`
			Types  struct {
				GhosttyCell struct {
					Kind string `json:"kind"`
					Size int    `json:"size"`
					Bits struct {
						ContentTag manifestBits `json:"content_tag"`
						StyleID    manifestBits `json:"style_id"`
						Wide       manifestBits `json:"wide"`
						Hyperlink  manifestBits `json:"hyperlink"`
						Content    struct {
							LSB  uint8 `json:"lsb"`
							Arms struct {
								Codepoint struct {
									Bits struct {
										Codepoint manifestBits `json:"codepoint"`
									} `json:"bits"`
								} `json:"CODEPOINT"`
								BgColorPalette struct {
									Bits struct {
										Index manifestBits `json:"index"`
									} `json:"bits"`
								} `json:"BG_COLOR_PALETTE"`
								BgColorRGB struct {
									Bits struct {
										R manifestBits `json:"r"`
										G manifestBits `json:"g"`
										B manifestBits `json:"b"`
									} `json:"bits"`
								} `json:"BG_COLOR_RGB"`
							} `json:"arms"`
						} `json:"content"`
					} `json:"bits"`
				} `json:"GhosttyCell"`
			} `json:"types"`
		}

		if err := json.Unmarshal([]byte(libghostty.TypeJSON()), &manifest); err != nil {
			panic("libghostty TypeJSON: " + err.Error())
		}

		cell := manifest.Types.GhosttyCell
		if manifest.Schema != 1 || cell.Kind != "packed" || cell.Size != 8 {
			panic("unsupported libghostty TypeJSON GhosttyCell layout")
		}

		cLSB := cell.Bits.Content.LSB
		arms := cell.Bits.Content.Arms
		l := cellLayout{
			contentTag: makeBitField(cell.Bits.ContentTag.LSB, cell.Bits.ContentTag.Width),
			codepoint:  makeBitField(cLSB+arms.Codepoint.Bits.Codepoint.LSB, arms.Codepoint.Bits.Codepoint.Width),
			bgPalette:  makeBitField(cLSB+arms.BgColorPalette.Bits.Index.LSB, arms.BgColorPalette.Bits.Index.Width),
			bgR:        makeBitField(cLSB+arms.BgColorRGB.Bits.R.LSB, arms.BgColorRGB.Bits.R.Width),
			bgG:        makeBitField(cLSB+arms.BgColorRGB.Bits.G.LSB, arms.BgColorRGB.Bits.G.Width),
			bgB:        makeBitField(cLSB+arms.BgColorRGB.Bits.B.LSB, arms.BgColorRGB.Bits.B.Width),
			styleID:    makeBitField(cell.Bits.StyleID.LSB, cell.Bits.StyleID.Width),
			wide:       makeBitField(cell.Bits.Wide.LSB, cell.Bits.Wide.Width),
			hyperlink:  makeBitField(cell.Bits.Hyperlink.LSB, cell.Bits.Hyperlink.Width),
		}
		if l.contentTag.mask == 0 || l.codepoint.mask == 0 || l.bgPalette.mask == 0 ||
			l.bgR.mask == 0 || l.bgG.mask == 0 || l.bgB.mask == 0 ||
			l.styleID.mask == 0 || l.wide.mask == 0 || l.hyperlink.mask == 0 {
			panic("incomplete libghostty TypeJSON GhosttyCell bitfields")
		}
		l.nonBlankMask = l.contentTag.shiftedMask() | l.codepoint.shiftedMask() | l.styleID.shiftedMask() | l.wide.shiftedMask() | l.hyperlink.shiftedMask()
		l.plainTextMask = l.nonBlankMask &^ l.codepoint.shiftedMask()

		cellLayoutCache = l
	})

	return &cellLayoutCache
}

type screenDecoder struct {
	vt      *libghostty.Terminal
	layout  *cellLayout
	scratch *renderScratch
	styles  styleTable
}

func (d *screenDecoder) decodePacked(packed uint64) (cell ScreenCell, bgOverride colorKey, styleID uint16, grapheme, hasLink bool) {
	l := d.layout
	if packed&l.nonBlankMask == 0 {
		return ScreenCell{}, colorKey{}, 0, false, false
	}

	switch libghostty.CellWide(l.wide.u8(packed)) {
	case libghostty.CellWideWide:
		cell.Width = 2
	case libghostty.CellWideSpacerTail:
		cell.Spacer = SpacerTail
	case libghostty.CellWideSpacerHead:
		cell.Spacer = SpacerHead
	}

	switch libghostty.CellContentTag(l.contentTag.u8(packed)) {
	case libghostty.CellContentCodepoint:
		if cp := l.codepoint.u32(packed); cp != 0 {
			cell.Text = codepointText(cp)
		}
	case libghostty.CellContentCodepointGrapheme:
		grapheme = true
	case libghostty.CellContentBgColorPalette:
		bgOverride = colorKey{tag: libghostty.StyleColorPalette, palette: l.bgPalette.u8(packed)}
	case libghostty.CellContentBgColorRGB:
		bgOverride = colorKey{
			tag: libghostty.StyleColorRGB,
			rgb: libghostty.ColorRGB{R: l.bgR.u8(packed), G: l.bgG.u8(packed), B: l.bgB.u8(packed)},
		}
	}

	return cell, bgOverride, l.styleID.u16(packed), grapheme, l.hyperlink.u8(packed) != 0
}

func (d *screenDecoder) resolveStyle(rowStyles *rowStyleCache, styleID uint16, bgOverride colorKey, load func() (*libghostty.Style, error)) (int, error) {
	if styleID == 0 {
		if bgOverride.tag == libghostty.StyleColorNone {
			return 0, nil
		}

		return d.styles.intern(nil, bgOverride), nil
	}

	if bgOverride.tag == libghostty.StyleColorNone {
		if idx, ok := rowStyles.lookup(styleID); ok {
			return idx, nil
		}
	}

	st, err := load()
	if err != nil {
		return 0, err
	}

	idx := d.styles.intern(st, bgOverride)
	if bgOverride.tag == libghostty.StyleColorNone {
		rowStyles.put(styleID, idx)
	}

	return idx, nil
}

func (d *screenDecoder) readRenderRows(rs *libghostty.RenderState, cols, rows uint16, total, start, count, capturedAbove int) (lines, sbRows []ScreenRow, err error) {
	ri := d.scratch.ri
	rc := d.scratch.rc
	nonBlankMask := d.layout.nonBlankMask

	if iterErr := rs.RowIterator(ri); iterErr != nil {
		return nil, nil, iterErr
	}

	limits := d.scratch.rowLimits[:0]
	views := d.scratch.rowViews[:0]
	totalCells := 0

	for idx := 0; ri.Next(); idx++ {
		if idx < capturedAbove {
			screenY := total - capturedAbove + idx
			if screenY < start || screenY >= start+count {
				continue
			}
		} else if idx-capturedAbove >= int(rows) {
			break
		}

		view, viewErr := ri.CellsRaw()
		if viewErr != nil {
			return nil, nil, viewErr
		}

		limitX := min(int(cols), view.Len())
		for limitX > 0 && view.Cell(limitX-1).PackedValue()&nonBlankMask == 0 {
			limitX--
		}

		limits = append(limits, limitX)
		views = append(views, view)
		totalCells += limitX
	}

	d.scratch.rowLimits = limits
	d.scratch.rowViews = views

	if iterErr := rs.RowIterator(ri); iterErr != nil {
		return nil, nil, iterErr
	}

	slab := make([]ScreenCell, totalCells)
	slabPos := 0
	lines = make([]ScreenRow, 0, rows)
	sbRows = make([]ScreenRow, 0, count)

	var rowStyles rowStyleCache

	plainTextMask := d.layout.plainTextMask
	codepointField := d.layout.codepoint
	keptIdx := 0

	for idx := 0; ri.Next(); idx++ {
		isScrollback := idx < capturedAbove

		var pointTag libghostty.PointTag

		var pointY uint32

		if isScrollback {
			screenY := total - capturedAbove + idx
			if screenY < start || screenY >= start+count {
				continue
			}

			pointTag = libghostty.PointTagScreen
			pointY = uint32(screenY) //nolint:gosec // screenY >= start >= 0.
		} else {
			activeY := idx - capturedAbove
			if activeY >= int(rows) {
				break
			}

			pointTag = libghostty.PointTagActive
			pointY = uint32(activeY) //nolint:gosec // activeY >= 0.
		}

		limitX := limits[keptIdx]
		view := views[keptIdx]
		keptIdx++

		rawRow, rowErr := ri.Raw()
		if rowErr != nil {
			return nil, nil, rowErr
		}

		wrapped, wrapErr := rawRow.Wrap()
		if wrapErr != nil {
			return nil, nil, wrapErr
		}

		var cells []ScreenCell
		if limitX == 0 {
			cells = []ScreenCell{}
		} else {
			cells = slab[slabPos : slabPos+limitX : slabPos+limitX]
			slabPos += limitX
			cellsLoaded := false

			rowStyles.reset()

			selectCell := func(x int) error {
				if !cellsLoaded {
					if loadErr := ri.Cells(rc); loadErr != nil {
						return loadErr
					}

					cellsLoaded = true
				}

				return rc.Select(uint16(x)) //nolint:gosec // x < cols (uint16).
			}

			for x := range limitX {
				packed := view.Cell(x).PackedValue()
				if packed&nonBlankMask == 0 {
					continue
				}

				if packed&plainTextMask == 0 {
					if cp := codepointField.u32(packed); cp != 0 {
						cells[x].Text = codepointText(cp)
					}

					continue
				}

				cell, bgOverride, styleID, grapheme, hasLink := d.decodePacked(packed)

				if grapheme {
					if selErr := selectCell(x); selErr != nil {
						return nil, nil, selErr
					}

					buf, gErr := rc.AppendGraphemes(d.scratch.utf8Buf[:0])
					if gErr != nil {
						return nil, nil, gErr
					}

					d.scratch.utf8Buf = buf
					cell.Text = string(buf)
				}

				var styleErr error
				cell.Style, styleErr = d.resolveStyle(&rowStyles, styleID, bgOverride, func() (*libghostty.Style, error) {
					if selErr := selectCell(x); selErr != nil {
						return nil, selErr
					}

					return rc.Style()
				})
				if styleErr != nil {
					return nil, nil, styleErr
				}

				if hasLink {
					ref, refErr := d.vt.GridRef(libghostty.Point{Tag: pointTag, X: uint16(x), Y: pointY})
					if refErr != nil {
						return nil, nil, refErr
					}

					var linkErr error
					cell.Hyperlink, linkErr = ref.HyperlinkURI()
					if linkErr != nil {
						return nil, nil, linkErr
					}
				}

				cells[x] = cell
			}

			cells = trimBlankCells(cells)
		}

		row := ScreenRow{Cells: cells, Wrapped: wrapped}
		if isScrollback {
			sbRows = append(sbRows, row)
		} else {
			lines = append(lines, row)
		}
	}

	return lines, sbRows, nil
}

func (d *screenDecoder) readScrollbackGrid(cols uint16, start, count int) ([]ScreenRow, error) {
	rows := make([]ScreenRow, 0, count)
	slab := make([]ScreenCell, count*int(cols))

	var rowStyles rowStyleCache

	for i := range count {
		y := uint32(start + i) //nolint:gosec // start >= 0 and start+i < total.

		ref0, ref0Err := d.vt.GridRef(libghostty.Point{Tag: libghostty.PointTagScreen, X: 0, Y: y})
		if ref0Err != nil {
			return nil, ref0Err
		}

		rawRow, rowErr := ref0.Row()
		if rowErr != nil {
			return nil, rowErr
		}

		wrapped, wrapErr := rawRow.Wrap()
		if wrapErr != nil {
			return nil, wrapErr
		}

		base := i * int(cols)
		cells := slab[base : base+int(cols) : base+int(cols)]

		rowStyles.reset()

		for x := range cols {
			ref := ref0
			if x > 0 {
				var refErr error
				ref, refErr = d.vt.GridRef(libghostty.Point{Tag: libghostty.PointTagScreen, X: x, Y: y})
				if refErr != nil {
					return nil, refErr
				}
			}

			rawCell, cellErr := ref.Cell()
			if cellErr != nil {
				return nil, cellErr
			}

			cell, bgOverride, styleID, grapheme, hasLink := d.decodePacked(rawCell.PackedValue())

			if grapheme {
				cps, gErr := ref.Graphemes()
				if gErr != nil {
					return nil, gErr
				}

				buf := d.scratch.utf8Buf[:0]
				for _, cp := range cps {
					buf = utf8.AppendRune(buf, codepointRune(cp))
				}

				d.scratch.utf8Buf = buf
				cell.Text = string(buf)
			}

			var styleErr error
			cell.Style, styleErr = d.resolveStyle(&rowStyles, styleID, bgOverride, ref.Style)
			if styleErr != nil {
				return nil, styleErr
			}

			if hasLink {
				var linkErr error
				cell.Hyperlink, linkErr = ref.HyperlinkURI()
				if linkErr != nil {
					return nil, linkErr
				}
			}

			cells[x] = cell
		}

		rows = append(rows, ScreenRow{Cells: trimBlankCells(cells), Wrapped: wrapped})
	}

	return rows, nil
}

type screenHeader struct {
	ID        id.Terminal  `json:"id"`
	Epoch     int64        `json:"epoch,omitzero"`
	Offset    int64        `json:"offset"`
	Columns   uint16       `json:"columns"`
	Rows      uint16       `json:"rows"`
	AltScreen bool         `json:"alt_screen,omitzero"`
	Title     string       `json:"title,omitzero"`
	Cursor    ScreenCursor `json:"cursor"`
	Colors    ScreenColors `json:"colors"`
	Modes     ScreenModes  `json:"modes,omitzero"`
	Styles    []CellStyle  `json:"styles"`
}

func encodeScreenJSON(s *Screen) (jsontext.Value, error) {
	header, err := json.Marshal(screenHeader{
		ID:        s.ID,
		Epoch:     s.Epoch,
		Offset:    s.Offset,
		Columns:   s.Columns,
		Rows:      s.Rows,
		AltScreen: s.AltScreen,
		Title:     s.Title,
		Cursor:    s.Cursor,
		Colors:    s.Colors,
		Modes:     s.Modes,
		Styles:    s.Styles,
	})
	if err != nil {
		return nil, err
	}

	cellCount := 0
	for _, r := range s.Lines {
		cellCount += len(r.Cells)
	}

	for _, r := range s.Scrollback.Rows {
		cellCount += len(r.Cells)
	}

	buf := make([]byte, 0, len(header)+cellCount*16+128)
	buf = append(buf, header[:len(header)-1]...)
	buf = append(buf, `,"lines":`...)

	if buf, err = appendRowsJSON(buf, s.Lines); err != nil {
		return nil, err
	}

	buf = append(buf, `,"scrollback":{"total":`...)
	buf = strconv.AppendInt(buf, int64(s.Scrollback.Total), 10)
	buf = append(buf, `,"offset":`...)
	buf = strconv.AppendInt(buf, int64(s.Scrollback.Offset), 10)
	buf = append(buf, `,"rows":`...)

	if buf, err = appendRowsJSON(buf, s.Scrollback.Rows); err != nil {
		return nil, err
	}

	buf = append(buf, `}}`...)

	return jsontext.Value(buf), nil
}

func appendRowsJSON(buf []byte, rows []ScreenRow) ([]byte, error) {
	buf = append(buf, '[')

	for i := range rows {
		if i > 0 {
			buf = append(buf, ',')
		}

		buf = append(buf, `{"cells":[`...)

		cells := rows[i].Cells
		for j := range cells {
			if j > 0 {
				buf = append(buf, ',')
			}

			var err error
			if buf, err = appendCellJSON(buf, &cells[j]); err != nil {
				return nil, err
			}
		}

		buf = append(buf, ']')
		if rows[i].Wrapped {
			buf = append(buf, `,"wrapped":true`...)
		}

		buf = append(buf, '}')
	}

	return append(buf, ']'), nil
}

func appendCellJSON(buf []byte, c *ScreenCell) ([]byte, error) {
	buf = append(buf, '{')
	sep := byte(0)

	comma := func() {
		if sep != 0 {
			buf = append(buf, ',')
		}

		sep = ','
	}

	if c.Text != "" {
		comma()
		buf = append(buf, `"text":`...)

		if len(c.Text) == 1 && c.Text[0] >= 0x20 && c.Text[0] < 0x7f && c.Text[0] != '"' && c.Text[0] != '\\' {
			buf = append(buf, '"', c.Text[0], '"')
		} else {
			var err error
			if buf, err = jsontext.AppendQuote(buf, c.Text); err != nil {
				return nil, err
			}
		}
	}

	if c.Width != 0 {
		comma()
		buf = append(buf, `"width":`...)
		buf = strconv.AppendUint(buf, uint64(c.Width), 10)
	}

	if c.Spacer != "" {
		comma()
		buf = append(buf, `"spacer":"`...)
		buf = append(buf, c.Spacer...)
		buf = append(buf, '"')
	}

	if c.Style != 0 {
		comma()
		buf = append(buf, `"style":`...)
		buf = strconv.AppendInt(buf, int64(c.Style), 10)
	}

	if c.Hyperlink != "" {
		comma()
		buf = append(buf, `"hyperlink":`...)

		var err error
		if buf, err = jsontext.AppendQuote(buf, c.Hyperlink); err != nil {
			return nil, err
		}
	}

	return append(buf, '}'), nil
}

type rowStyleCache struct {
	lastID  uint16
	lastIdx int
	extra   map[uint16]int
}

func (c *rowStyleCache) reset() {
	c.lastID = 0
	c.lastIdx = 0

	if c.extra != nil {
		clear(c.extra)
	}
}

func (c *rowStyleCache) lookup(styleID uint16) (int, bool) {
	if styleID == 0 {
		return 0, false
	}

	if styleID == c.lastID {
		return c.lastIdx, true
	}

	if idx, ok := c.extra[styleID]; ok {
		c.lastID, c.lastIdx = styleID, idx
		return idx, true
	}

	return 0, false
}

func (c *rowStyleCache) put(styleID uint16, idx int) {
	if styleID == 0 {
		return
	}

	if c.lastID != 0 && c.lastID != styleID {
		if c.extra == nil {
			c.extra = map[uint16]int{c.lastID: c.lastIdx}
		}

		c.extra[styleID] = idx
	}

	c.lastID, c.lastIdx = styleID, idx
}

func trimBlankCells(cells []ScreenCell) []ScreenCell {
	end := len(cells)
	for end > 0 && cells[end-1] == (ScreenCell{}) {
		end--
	}

	if end == 0 {
		return []ScreenCell{}
	}

	return cells[:end]
}

func codepointRune(cp uint32) rune {
	if cp > utf8.MaxRune {
		return utf8.RuneError
	}

	return rune(cp)
}

type colorKey struct {
	tag     libghostty.StyleColorTag
	palette uint8
	rgb     libghostty.ColorRGB
}

type styleKey struct {
	fg            colorKey
	bg            colorKey
	underlineCol  colorKey
	underline     libghostty.SGRUnderline
	bold          bool
	italic        bool
	faint         bool
	blink         bool
	inverse       bool
	invisible     bool
	strikethrough bool
	overline      bool
}

type styleTable struct {
	styles []CellStyle
	index  map[styleKey]int
}

func (s *styleTable) intern(st *libghostty.Style, bgOverride colorKey) int {
	var key styleKey
	if st != nil && !st.IsDefault() {
		key = styleKey{
			fg:            toColorKey(st.FgColor()),
			bg:            toColorKey(st.BgColor()),
			underlineCol:  toColorKey(st.UnderlineColor()),
			underline:     st.Underline(),
			bold:          st.Bold(),
			italic:        st.Italic(),
			faint:         st.Faint(),
			blink:         st.Blink(),
			inverse:       st.Inverse(),
			invisible:     st.Invisible(),
			strikethrough: st.Strikethrough(),
			overline:      st.Overline(),
		}
	}

	if bgOverride.tag != libghostty.StyleColorNone {
		key.bg = bgOverride
	}

	if idx, ok := s.index[key]; ok {
		return idx
	}

	idx := len(s.styles)
	s.styles = append(s.styles, CellStyle{
		FG:             toCellColor(key.fg),
		BG:             toCellColor(key.bg),
		UnderlineColor: toCellColor(key.underlineCol),
		Bold:           key.bold,
		Italic:         key.italic,
		Faint:          key.faint,
		Blink:          key.blink,
		Inverse:        key.inverse,
		Invisible:      key.invisible,
		Strikethrough:  key.strikethrough,
		Overline:       key.overline,
		Underline:      underlineStyle(key.underline),
	})
	s.index[key] = idx

	return idx
}

func toColorKey(c libghostty.StyleColor) colorKey {
	switch c.Tag {
	case libghostty.StyleColorPalette:
		return colorKey{tag: libghostty.StyleColorPalette, palette: c.Palette}
	case libghostty.StyleColorRGB:
		return colorKey{tag: libghostty.StyleColorRGB, rgb: c.RGB}
	default:
		return colorKey{}
	}
}

func toCellColor(c colorKey) *CellColor {
	switch c.tag {
	case libghostty.StyleColorPalette:
		p := c.palette
		return &CellColor{Palette: &p}
	case libghostty.StyleColorRGB:
		return &CellColor{RGB: formatRGB(c.rgb)}
	default:
		return nil
	}
}

func formatRGB(c libghostty.ColorRGB) string {
	const hex = "0123456789abcdef"
	buf := [7]byte{'#', hex[c.R>>4], hex[c.R&0xf], hex[c.G>>4], hex[c.G&0xf], hex[c.B>>4], hex[c.B&0xf]}

	return string(buf[:])
}

func cursorShape(style libghostty.CursorStyle) CursorShape {
	switch style {
	case libghostty.CursorStyleBar:
		return CursorBar
	case libghostty.CursorStyleUnderline:
		return CursorUnderline
	case libghostty.CursorStyleBlockHollow:
		return CursorHollow
	default:
		return CursorBlock
	}
}

func underlineStyle(u libghostty.SGRUnderline) UnderlineStyle {
	switch u {
	case libghostty.UnderlineSingle:
		return UnderlineSingle
	case libghostty.UnderlineDouble:
		return UnderlineDouble
	case libghostty.UnderlineCurly:
		return UnderlineCurly
	case libghostty.UnderlineDotted:
		return UnderlineDotted
	case libghostty.UnderlineDashed:
		return UnderlineDashed
	default:
		return ""
	}
}
