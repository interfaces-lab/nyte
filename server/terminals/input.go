package terminals

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"unicode"
	"unicode/utf8"

	"github.com/google/jsonschema-go/jsonschema"
	"go.mitchellh.com/libghostty"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
)

const inputDescription = "Type into a terminal, one part after another in a single write. Each part has exactly one of text, paste, key or wheel. text is typed as it is, as an input method commits it. paste is pasted: wrapped in bracketed paste when the program asked for it, and with its newlines as carriage returns. key is a key pressed with mods held, encoded the way the program asked for, as legacy escape sequences, application cursor keys or the kitty keyboard protocol. Its name is libghostty's, such as enter, backspace, tab, escape, arrow_up, page_down, f1 or key_c, and text is what the key types with those mods, such as \"A\" for key_a with shift, when it types anything. wheel scrolls lines over a cell: a program that tracks the mouse gets wheel events there, a full-screen program on the alternate screen gets that many arrow keys, and otherwise nothing is written, so scroll your own history. The answer says how many bytes were written. A terminal that has exited is a conflict."

var errRemoved = errors.New("the terminal was removed")

type Mod string

const (
	ModShift Mod = "shift"
	ModCtrl  Mod = "ctrl"
	ModAlt   Mod = "alt"
	ModSuper Mod = "super"
)

func (Mod) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{ModShift, ModCtrl, ModAlt, ModSuper}}
}

type Key struct {
	Name string `json:"name" jsonschema:"libghostty's name for the key, such as enter, arrow_up or key_c"`
	Mods []Mod  `json:"mods,omitzero" jsonschema:"the modifiers held"`
	Text string `json:"text,omitzero" jsonschema:"what the key types with those modifiers, if anything"`
}

type Wheel struct {
	Lines  int    `json:"lines" jsonschema:"how far, negative up and positive down"`
	Column uint16 `json:"column,omitzero" jsonschema:"the column under the finger, from 0"`
	Row    uint16 `json:"row,omitzero" jsonschema:"the row under the finger, from 0"`
}

type InputPart struct {
	Text  string `json:"text,omitzero" jsonschema:"typed as it is"`
	Paste string `json:"paste,omitzero" jsonschema:"pasted, as the program asked for pastes"`
	Key   *Key   `json:"key,omitzero" jsonschema:"one key press"`
	Wheel *Wheel `json:"wheel,omitzero" jsonschema:"a scroll over the screen"`
}

type inputParams struct {
	api.Object

	ID    id.Terminal `json:"id"`
	Parts []InputPart `json:"parts"`
}

type Typed struct {
	api.Object

	Bytes int `json:"bytes" jsonschema:"how many bytes reached the terminal"`
}

func (t *Terminals) input(_ context.Context, _ api.Owner, p inputParams) (Typed, error) {
	term, err := t.findRunning(p.ID)
	if err != nil {
		return Typed{}, err
	}

	t.mu.Lock()
	encoded, err := term.encode(p.Parts)
	t.mu.Unlock()

	if errors.Is(err, errRemoved) {
		return Typed{}, &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("terminal %s has exited", p.ID)}
	}

	if err != nil {
		return Typed{}, err
	}

	n, err := term.master.Write(encoded)
	if err != nil {
		return Typed{Bytes: n}, err
	}

	term.settle.Reset(settleFor)

	return Typed{Bytes: n}, nil
}

// encode turns parts into what the program reads, in the modes its screen is
// in now. The caller holds mu.
func (term *terminal) encode(parts []InputPart) ([]byte, error) {
	var (
		out     []byte
		encoder *libghostty.KeyEncoder
		event   *libghostty.KeyEvent
	)

	defer func() {
		if encoder != nil {
			encoder.Close()
			event.Close()
		}
	}()

	if term.screen == nil {
		return nil, errRemoved
	}

	for i, part := range parts {
		given := 0
		for _, set := range []bool{part.Text != "", part.Paste != "", part.Key != nil, part.Wheel != nil} {
			if set {
				given++
			}
		}

		if given != 1 {
			return nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("part %d has %d of text, paste, key and wheel; give exactly one", i, given)}
		}

		switch {
		case part.Text != "":
			out = append(out, part.Text...)
		case part.Paste != "":
			bracketed, err := term.screen.Mode(libghostty.ModeBracketedPaste)
			if err != nil {
				return nil, err
			}

			pasted, err := libghostty.PasteEncode([]byte(part.Paste), bracketed)
			if err != nil {
				return nil, err
			}

			out = append(out, pasted...)
		case part.Wheel != nil:
			rolled, err := term.wheel(*part.Wheel)
			if err != nil {
				return nil, err
			}

			out = append(out, rolled...)
		default:
			if encoder == nil {
				var err error
				if encoder, err = libghostty.NewKeyEncoder(); err != nil {
					return nil, err
				}

				if event, err = libghostty.NewKeyEvent(); err != nil {
					encoder.Close()
					encoder = nil

					return nil, err
				}

				if set := encoder.SetFromTerminal(term.screen); set != nil {
					return nil, set
				}
			}

			pressed, err := pressKey(encoder, event, *part.Key)
			if err != nil {
				return nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("part %d: %v", i, err)}
			}

			out = append(out, pressed...)
		}
	}

	return out, nil
}

func pressKey(encoder *libghostty.KeyEncoder, event *libghostty.KeyEvent, key Key) ([]byte, error) {
	name, err := libghostty.ParseKey(key.Name)
	if err != nil {
		return nil, err
	}

	var mods libghostty.Mods

	for _, mod := range key.Mods {
		switch mod {
		case ModShift:
			mods |= libghostty.ModShift
		case ModCtrl:
			mods |= libghostty.ModCtrl
		case ModAlt:
			mods |= libghostty.ModAlt
		case ModSuper:
			mods |= libghostty.ModSuper
		default:
			return nil, fmt.Errorf("%q isn't a modifier; give shift, ctrl, alt or super", mod)
		}
	}

	var (
		consumed  libghostty.Mods
		unshifted rune
	)

	if r, size := utf8.DecodeRuneInString(key.Text); size == len(key.Text) && size > 0 {
		unshifted = unicode.ToLower(r)
		consumed = mods & libghostty.ModShift
	}

	for _, set := range []error{
		event.SetAction(libghostty.KeyActionPress),
		event.SetKey(name),
		event.SetMods(mods),
		event.SetConsumedMods(consumed),
		event.SetUTF8(key.Text),
		event.SetUnshiftedCodepoint(unshifted),
	} {
		if set != nil {
			return nil, set
		}
	}

	return encoder.Encode(event)
}

// wheel encodes a scroll as the program on the screen asked for one.
func (term *terminal) wheel(w Wheel) ([]byte, error) {
	if w.Lines == 0 {
		return nil, nil
	}

	tracking, err := term.screen.MouseTracking()
	if err != nil {
		return nil, err
	}

	if tracking {
		return term.wheelEvents(w)
	}

	active, err := term.screen.ActiveScreen()
	if err != nil || active != libghostty.ScreenAlternate {
		return nil, err
	}

	encoder, err := libghostty.NewKeyEncoder()
	if err != nil {
		return nil, err
	}
	defer encoder.Close()

	event, err := libghostty.NewKeyEvent()
	if err != nil {
		return nil, err
	}
	defer event.Close()

	if set := encoder.SetFromTerminal(term.screen); set != nil {
		return nil, set
	}

	name := "arrow_down"
	if w.Lines < 0 {
		name = "arrow_up"
	}

	arrow, err := pressKey(encoder, event, Key{Name: name})
	if err != nil {
		return nil, err
	}

	return bytes.Repeat(arrow, abs(w.Lines)), nil
}

func (term *terminal) wheelEvents(w Wheel) ([]byte, error) {
	encoder, err := libghostty.NewMouseEncoder()
	if err != nil {
		return nil, err
	}
	defer encoder.Close()

	event, err := libghostty.NewMouseEvent()
	if err != nil {
		return nil, err
	}
	defer event.Close()

	// The server has no pixels: each cell counts as one.
	if set := encoder.SetFromTerminal(term.screen); set != nil {
		return nil, set
	}

	if set := encoder.SetSize(libghostty.MouseEncoderSize{ScreenWidth: uint32(term.Columns), ScreenHeight: uint32(term.Rows), CellWidth: 1, CellHeight: 1}); set != nil {
		return nil, set
	}

	button := libghostty.MouseButtonFive
	if w.Lines < 0 {
		button = libghostty.MouseButtonFour
	}

	column, row := min(w.Column, max(term.Columns, 1)-1), min(w.Row, max(term.Rows, 1)-1)
	for _, set := range []error{
		event.SetAction(libghostty.MouseActionPress),
		event.SetButton(button),
		event.SetPosition(libghostty.MousePosition{X: float32(column) + 0.5, Y: float32(row) + 0.5}),
	} {
		if set != nil {
			return nil, set
		}
	}

	report, err := encoder.Encode(event)
	if err != nil {
		return nil, err
	}

	return bytes.Repeat(report, abs(w.Lines)), nil
}

func abs(n int) int {
	return max(n, -n)
}
