package terminals

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"slices"
	"unicode"
	"unicode/utf8"

	"github.com/google/jsonschema-go/jsonschema"
	"go.mitchellh.com/libghostty"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/id"
)

const inputDescription = "Type into a terminal, one part after another in a single write. Each part has exactly one of text, paste, key or wheel. text is typed as it is, as an input method commits it. paste is pasted: wrapped in bracketed paste when the program asked for it, and with its newlines as carriage returns. key is a key pressed with mods held, encoded the way the program asked for, as legacy escape sequences, application cursor keys or the kitty keyboard protocol. Its name is libghostty's, such as enter, backspace, tab, escape, arrow_up, page_down, f1 or key_c, and text is what the key types with those mods, such as \"A\" for key_a with shift, when it types anything. wheel scrolls lines over a cell: a program that tracks the mouse gets wheel events there, a full-screen program on the alternate screen gets that many arrow keys, and otherwise nothing is written, so scroll your own history. The answer says how many bytes were written. A terminal that has exited is a conflict."

var errRemoved = errors.New("the terminal was removed")

// Mod is a modifier key held with a key press.
type Mod string

const (
	// ModShift is the Shift key.
	ModShift Mod = "shift"
	// ModCtrl is the Control key.
	ModCtrl Mod = "ctrl"
	// ModAlt is the Option key on a Mac, Alt elsewhere.
	ModAlt Mod = "alt"
	// ModSuper is the Command key on a Mac, Super elsewhere.
	ModSuper Mod = "super"
)

// JSONSchema returns the JSON Schema the API checks a Mod against.
func (Mod) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{ModShift, ModCtrl, ModAlt, ModSuper}}
}

// Key is a key press, as terminals.input takes it.
type Key struct {
	Name string `json:"name" jsonschema:"libghostty's name for the key, such as enter, arrow_up or key_c"`
	Mods []Mod  `json:"mods,omitzero" jsonschema:"the modifiers held"`
	Text string `json:"text,omitzero" jsonschema:"what the key types with those modifiers, if anything"`
}

// Wheel is a scroll over the screen, as terminals.input takes it.
type Wheel struct {
	Lines  int    `json:"lines" jsonschema:"how far, negative up and positive down"`
	Column uint16 `json:"column,omitzero" jsonschema:"the column scrolled over, from 0"`
	Row    uint16 `json:"row,omitzero" jsonschema:"the row scrolled over, from 0"`
}

// InputPart is one part of what terminals.input types: text, a paste, a key
// or a scroll.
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

// Typed is the answer to terminals.input.
type Typed struct {
	api.Object

	Bytes int `json:"bytes" jsonschema:"how many bytes reached the terminal"`
}

func (t *Terminals) input(_ context.Context, _ api.Owner, p inputParams) (Typed, error) {
	term, err := t.findRunning(p.ID)
	if err != nil {
		return Typed{}, err
	}

	term.mu.Lock()
	encoded, err := term.encode(p.Parts)
	term.mu.Unlock()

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

	term.armSettle()

	if slices.ContainsFunc(p.Parts, func(part InputPart) bool { return part.Wheel == nil }) {
		t.changeStatus(term, (*statusSet).seen)
	}

	return Typed{Bytes: n}, nil
}

// ensureKeyEncoder returns the terminal's key encoder and key event, made on
// first use and kept so a key press allocates nothing in libghostty. It sets
// the encoder to the modes the screen is in now. The caller holds term.mu.
func (term *terminal) ensureKeyEncoder() (*libghostty.KeyEncoder, *libghostty.KeyEvent, error) {
	if term.keyEncoder == nil {
		enc, err := libghostty.NewKeyEncoder()
		if err != nil {
			return nil, nil, err
		}
		ev, err := libghostty.NewKeyEvent()
		if err != nil {
			enc.Close()
			return nil, nil, err
		}
		term.keyEncoder, term.keyEvent = enc, ev
	}
	if err := term.keyEncoder.SetFromTerminal(term.screen); err != nil {
		return nil, nil, err
	}
	return term.keyEncoder, term.keyEvent, nil
}

// ensureMouseEncoder returns the terminal's mouse encoder and mouse event,
// made on first use and kept. It sets the encoder to the modes the screen is
// in now. The caller holds term.mu.
func (term *terminal) ensureMouseEncoder() (*libghostty.MouseEncoder, *libghostty.MouseEvent, error) {
	if term.mouseEncoder == nil {
		enc, err := libghostty.NewMouseEncoder()
		if err != nil {
			return nil, nil, err
		}
		ev, err := libghostty.NewMouseEvent()
		if err != nil {
			enc.Close()
			return nil, nil, err
		}
		term.mouseEncoder, term.mouseEvent = enc, ev
	}
	if err := term.mouseEncoder.SetFromTerminal(term.screen); err != nil {
		return nil, nil, err
	}
	return term.mouseEncoder, term.mouseEvent, nil
}

// encode turns parts into what the program reads, in the modes its screen is
// in now. The caller holds term.mu.
func (term *terminal) encode(parts []InputPart) ([]byte, error) {
	if term.screen == nil {
		return nil, errRemoved
	}

	var (
		out      []byte
		keyReady bool
	)

	for i, part := range parts {
		given := 0
		if part.Text != "" {
			given++
		}
		if part.Paste != "" {
			given++
		}
		if part.Key != nil {
			given++
		}
		if part.Wheel != nil {
			given++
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
			if !keyReady {
				if _, _, err := term.ensureKeyEncoder(); err != nil {
					return nil, err
				}
				keyReady = true
			}

			pressed, err := pressKey(term.keyEncoder, term.keyEvent, *part.Key)
			if err != nil {
				return nil, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("part %d: %v", i, err)}
			}

			out = append(out, pressed...)
		}
	}

	return out, nil
}

// pressKey encodes a press of key with encoder, using event to describe it.
// It fails for a key name or modifier libghostty doesn't know.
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

	if err := event.SetAction(libghostty.KeyActionPress); err != nil {
		return nil, err
	}
	if err := event.SetKey(name); err != nil {
		return nil, err
	}
	if err := event.SetMods(mods); err != nil {
		return nil, err
	}
	if err := event.SetConsumedMods(consumed); err != nil {
		return nil, err
	}
	if err := event.SetUTF8(key.Text); err != nil {
		return nil, err
	}
	if err := event.SetUnshiftedCodepoint(unshifted); err != nil {
		return nil, err
	}

	return encoder.Encode(event)
}

// wheel encodes a scroll as the program on the screen asked for one: wheel
// events for a program that tracks the mouse, arrow keys on the alternate
// screen, and nothing otherwise.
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

	encoder, event, err := term.ensureKeyEncoder()
	if err != nil {
		return nil, err
	}

	name := "arrow_down"
	if w.Lines < 0 {
		name = "arrow_up"
	}

	arrow, err := pressKey(encoder, event, Key{Name: name})
	if err != nil {
		return nil, err
	}

	return bytes.Repeat(arrow, max(w.Lines, -w.Lines)), nil
}

// wheelEvents encodes a scroll as one mouse wheel press per line, over the
// cell w names.
func (term *terminal) wheelEvents(w Wheel) ([]byte, error) {
	encoder, event, err := term.ensureMouseEncoder()
	if err != nil {
		return nil, err
	}

	// The server has no pixels: each cell counts as one.
	err = encoder.SetSize(libghostty.MouseEncoderSize{ScreenWidth: uint32(term.Columns), ScreenHeight: uint32(term.Rows), CellWidth: 1, CellHeight: 1})
	if err != nil {
		return nil, err
	}

	button := libghostty.MouseButtonFive
	if w.Lines < 0 {
		button = libghostty.MouseButtonFour
	}

	column, row := min(w.Column, max(term.Columns, 1)-1), min(w.Row, max(term.Rows, 1)-1)
	err = event.SetAction(libghostty.MouseActionPress)
	if err != nil {
		return nil, err
	}
	err = event.SetButton(button)
	if err != nil {
		return nil, err
	}
	err = event.SetPosition(libghostty.MousePosition{X: float32(column) + 0.5, Y: float32(row) + 0.5})
	if err != nil {
		return nil, err
	}

	report, err := encoder.Encode(event)
	if err != nil {
		return nil, err
	}

	return bytes.Repeat(report, max(w.Lines, -w.Lines)), nil
}
