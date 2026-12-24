package code_test

import (
	"net/url"
	"path/filepath"
	"slices"
	"strings"
)

// named is an item of a hierarchy, as the fake server answers one and reads
// one back.
type named struct {
	Name           string `json:"name"`
	Kind           int    `json:"kind"`
	URI            string `json:"uri"`
	Range          span   `json:"range"`
	SelectionRange span   `json:"selectionRange"`
}

// extent is where the text of a word's declaration ends: after the last call
// a def makes, and after the last line of a class, which are its is lines,
// its methods and their calls.
func extent(words []word, i int) point {
	last := i
	for j := i + 1; j < len(words); j++ {
		w := words[j]
		inside := w.of == i
		if words[i].verb == "class" {
			inside = inside || w.class == words[i].name && w.verb == "def" || w.how == "call" && w.of > i
		}
		if !inside {
			break
		}
		last = j
	}
	return point{words[last].line, words[last].column + len(words[last].name)}
}

func (f *fake) item(file string, w word) named {
	words := f.words(file)
	at := located(file, w)
	found := named{Name: w.name, Kind: 12, URI: at.URI, Range: span{Start: at.Range.Start, End: extent(words, slices.Index(words, w))}, SelectionRange: at.Range}
	switch {
	case w.verb == "class":
		found.Kind = 5
	case w.class != "":
		found.Kind = 6
	}
	return found
}

// hierarchy answers the requests about what calls what and what is a kind of
// what, for the symbol at a place or the one an item names.
func (f *fake) hierarchy(method, file string, at point, held named) any {
	if method == "textDocument/signatureHelp" {
		for _, w := range f.words(file) {
			if w.how == "call" && strings.HasSuffix(w.name, "!") && w.line == at.Line && w.column+len(w.name) == at.Character {
				return map[string]any{"signatures": []any{map[string]string{"label": w.name}}}
			}
		}
		return nil
	}
	// A question about an item is answered from the view of the item's file.
	if parsed, err := url.Parse(held.URI); err == nil && held.URI != "" {
		file, at = parsed.Path, held.SelectionRange.Start
		_, shown := f.open[file]
		f.other = shown && unloaded(file)
	}
	asked, ok := f.at(file, at)
	if !ok {
		return nil
	}
	target, declared, ok := f.resolve(file, asked)
	if !ok {
		return nil
	}
	// Each use of the symbol in the files the server answers from, with the
	// file it is in and that file's words.
	type use struct {
		file  string
		words []word
		word
	}
	var uses []use
	for _, each := range f.loaded(target) {
		words := f.words(each)
		for _, w := range words {
			if to, what, ok := f.resolve(each, w); ok && to == target && what == declared && w.verb == "use" {
				uses = append(uses, use{each, words, w})
			}
		}
	}
	// The classes that are a kind of a class.
	kinds := func(of word) []use {
		var found []use
		for _, each := range f.loaded(target) {
			words := f.words(each)
			for _, w := range words {
				if to, what, ok := f.resolve(each, w); ok && to == target && what == of && w.how == "is" && w.of >= 0 {
					found = append(found, use{each, words, words[w.of]})
				}
			}
		}
		return found
	}

	switch method {
	case "textDocument/prepareCallHierarchy":
		if declared.verb != "def" {
			return nil
		}
		return []named{f.item(target, declared)}
	case "textDocument/prepareTypeHierarchy":
		if declared.verb != "class" {
			return nil
		}
		return []named{f.item(target, declared)}
	case "textDocument/implementation":
		found := []spot{}
		if declared.verb == "class" {
			for _, kind := range kinds(declared) {
				found = append(found, located(kind.file, kind.word))
			}
			return found
		}
		// A method is implemented by the methods of its name in the classes
		// that are a kind of its class.
		for _, class := range f.words(target) {
			if class.verb != "class" || class.name != declared.class {
				continue
			}
			for _, kind := range kinds(class) {
				for _, w := range kind.words {
					if w.verb == "def" && w.class == kind.name && w.name == declared.name {
						found = append(found, located(kind.file, w))
					}
				}
			}
		}
		return found
	case "typeHierarchy/subtypes":
		found := []named{}
		for _, kind := range kinds(declared) {
			found = append(found, f.item(kind.file, kind.word))
		}
		return found
	case "typeHierarchy/supertypes":
		found := []named{}
		words := f.words(target)
		for _, w := range words {
			if w.how != "is" || w.of < 0 || words[w.of] != declared {
				continue
			}
			if to, what, ok := f.resolve(target, w); ok {
				found = append(found, f.item(to, what))
			}
		}
		return found
	case "callHierarchy/incomingCalls":
		type calling struct {
			From       named  `json:"from"`
			FromRanges []span `json:"fromRanges"`
		}
		found := []calling{}
		for _, call := range uses {
			if call.how != "call" {
				continue
			}
			// A call outside any def is the file's.
			from := named{Name: filepath.Base(call.file), Kind: 2, URI: located(call.file, call.word).URI}
			if call.of >= 0 {
				from = f.item(call.file, call.words[call.of])
			}
			at := slices.IndexFunc(found, func(c calling) bool { return c.From == from })
			if at < 0 {
				at, found = len(found), append(found, calling{From: from})
			}
			found[at].FromRanges = append(found[at].FromRanges, located(call.file, call.word).Range)
		}
		return found
	case "callHierarchy/outgoingCalls":
		type called struct {
			To         named  `json:"to"`
			FromRanges []span `json:"fromRanges"`
		}
		found := []called{}
		words := f.words(target)
		for _, w := range words {
			if w.how != "call" || w.of < 0 || words[w.of] != declared {
				continue
			}
			file, what, ok := f.resolve(target, w)
			if !ok || what.verb != "def" {
				continue
			}
			to := f.item(file, what)
			at := slices.IndexFunc(found, func(c called) bool { return c.To == to })
			if at < 0 {
				at, found = len(found), append(found, called{To: to})
			}
			found[at].FromRanges = append(found[at].FromRanges, located(target, w).Range)
		}
		return found
	}
	return nil
}
