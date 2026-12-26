package cli

import (
	"cmp"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"math"
	"os"
	"os/signal"
	"slices"
	"strconv"
	"strings"
	"sync"

	"github.com/spf13/cobra"
)

const (
	// codeLimit is the most code nyte code show prints, in bytes, and
	// partialLimit the most when the command ends with an exit code that isn't
	// 0. Claude Code shows an agent 30,000 characters of what a shell line
	// printed, and cuts the middle out of more than 10,000 when it failed.
	codeLimit    = 20_000
	partialLimit = 9_000
	// signatureLines is the most lines a declaration's first ones are taken to
	// go on for.
	signatureLines = 12
	// severalRows is how many rows the answers about several symbols share.
	severalRows = 200
	// askedAtOnce is how many symbols of one command the server is asked about
	// at a time.
	askedAtOnce = 8
	// sharedLimit is the most symbols of one name that are each asked about, as
	// many as code.show finds the uses of.
	sharedLimit = 12
)

// codeGroup is what a command that takes several symbols was answered about
// one of them: a result, or why there is none.
type codeGroup struct {
	asked  string
	result codeResult
	err    error
	// each says the symbols of the name were asked about one by one.
	each bool
}

// some takes one argument or more, none of them empty.
func some(what string) cobra.PositionalArgs {
	return func(cmd *cobra.Command, args []string) error {
		if len(args) > 0 && !slices.Contains(args, "") {
			return nil
		}
		return usageFor(cmd, cmd.CommandPath()+" takes "+what)
	}
}

// symbolAction is a command that asks one method about each symbol it is given.
func (e *env) symbolAction(name, short, long, example string, ask func(codeScope) codeQuestion) *cobra.Command {
	address := symbolHelp
	if ask(codeScope{}).uses {
		address = usesHelp
	}
	return e.codeCommand(name+" <SYMBOL>...", short, long+"\n\n"+severalHelp+"\n\n"+address+"\n\n"+answerHelp, example, some("a symbol, or several"),
		func(cmd *cobra.Command, s codeScope, args []string, limit int) error {
			q := ask(s)
			return e.showEach(cmd, s, args, q, func(each []codeResult, _ string) []codeText {
				share := limit
				if len(each) > 1 && limit < math.MaxInt {
					share = max(5, severalRows/len(each))
				}
				texts := make([]codeText, len(each))
				for i, r := range each {
					texts[i] = q.printed(r, share)
				}
				return texts
			})
		})
}

const severalHelp = `Several symbols are answered in one go: each under a line that begins with ==
and has the symbol and how its answer ends, and the last line is for all of
them. They share 200 rows, and none gets fewer than 5.`

// showEach asks about each symbol and prints the answers in the order the
// symbols were given. text writes the answers, knowing how the whole ends.
func (e *env) showEach(cmd *cobra.Command, s codeScope, symbols []string, q codeQuestion, text func(each []codeResult, state string) []codeText) error {
	// One interrupt ends every question, those not asked yet too.
	ctx, release := signal.NotifyContext(cmd.Context(), os.Interrupt)
	defer release()

	answered := make([][]codeGroup, len(symbols))
	free := make(chan struct{}, askedAtOnce)
	var asking sync.WaitGroup
	for i, symbol := range symbols {
		select {
		case free <- struct{}{}:
		case <-ctx.Done():
		}
		if ctx.Err() != nil {
			break
		}
		asking.Go(func() {
			defer func() { <-free }()
			answered[i] = e.askNamed(ctx, cmd, s, q, symbol)
		})
	}
	asking.Wait()
	if ctx.Err() != nil {
		return stopped("Stopped waiting.")
	}

	groups := slices.Concat(answered...)
	// --json prints the wrapper whenever the CLI asked about each symbol of a
	// name, so the shape doesn't depend on how many groups came of it.
	asIs := len(groups) == 1 && (!e.json || !groups[0].each)
	if asIs {
		if groups[0].err != nil {
			return groups[0].err
		}
		r := groups[0].result
		printed := text([]codeResult{r}, r.Answer.State)[0]
		return e.print(r, printed.rows+printed.last)
	}
	for _, group := range groups {
		// Only the server's refusal is about one symbol.
		if failed, ok := errors.AsType[*failure](group.err); group.err != nil && (!ok || failed.refused == nil) {
			return group.err
		}
	}
	whole, err := grouped(groups)
	if err != nil {
		return err
	}
	each := make([]codeResult, len(groups))
	for i, group := range groups {
		each[i] = group.result
	}
	return e.print(whole, groupedText(groups, whole.Answer, text(each, whole.Answer.State)))
}

// askNamed asks about a symbol as it is named, and answers with a group for each
// symbol the name can mean: a reader who has it from the code can't always say
// which is meant. Those that share a use are one group, so that no answer adds
// up the uses of symbols that only have a name in common.
func (e *env) askNamed(ctx context.Context, cmd *cobra.Command, s codeScope, q codeQuestion, symbol string) []codeGroup {
	address, err := s.address(symbol)
	if err != nil {
		return []codeGroup{{asked: symbol, err: err}}
	}
	options := q.params
	q.asked, q.params = symbol, maps.Clone(address)
	// The command's own params (outside, uses) go with every address.
	maps.Copy(q.params, options)
	r, err := e.ask(ctx, cmd, s, q)
	if err == nil && q.method == "code.show" {
		err = json.Unmarshal(r.raw, &r.shown)
	}
	failed, refused := errors.AsType[*failure](err)
	switch {
	case err == nil && q.method == "code.show" && !e.json:
		return s.shownByFamily(symbol, r)
	case refused && failed.several && q.uses:
		if groups := e.usesOfEach(ctx, cmd, s, q, symbol, address, options); len(groups) > 0 {
			return groups
		}
	}
	return []codeGroup{{asked: symbol, result: r, err: err}}
}

// usesOfEach asks for the uses of each symbol that has a name. It answers with
// none when the server refuses to list their declarations or they are more than
// sharedLimit.
func (e *env) usesOfEach(ctx context.Context, cmd *cobra.Command, s codeScope, q codeQuestion, symbol string, address, options map[string]any) []codeGroup {
	declared, err := e.ask(ctx, cmd, s, codeQuestion{method: "code.show", params: address, rows: "declarations"})
	if failed, ok := errors.AsType[*failure](err); ok && failed.refused != nil || len(declared.rows) > sharedLimit {
		return nil
	}
	if err != nil {
		return []codeGroup{{asked: symbol, err: err}}
	}
	other := strings.TrimPrefix(declared.Answer.others(), "; ")
	each, uses, at := make([]codeResult, len(declared.rows)), make([][]string, len(declared.rows)), make([]string, len(declared.rows))
	for i, row := range declared.rows {
		q.params = map[string]any{"path": row.Path, "line": row.Line, "column": row.Column}
		maps.Copy(q.params, options)
		if each[i], err = e.ask(ctx, cmd, s, q); err != nil {
			return []codeGroup{{asked: symbol, err: err}}
		}
		if other != "" {
			if each[i].Answer.Checked != "" {
				each[i].Answer.Checked += "; "
			}
			each[i].Answer.Checked += other
		}
		at[i] = s.at(row)
		for _, use := range each[i].rows {
			if !use.Declaration {
				uses[i] = append(uses[i], s.at(use))
			}
		}
	}
	groups := byFamily(symbol, at, uses, func(family []int) (codeResult, error) {
		members := make([]codeResult, len(family))
		for n, i := range family {
			members[n] = each[i]
		}
		return together(q, members)
	})
	for i := range groups {
		groups[i].each = true
	}
	return groups
}

// shownByFamily is an answer of code.show for a name, as an answer for each
// family of the symbols that have it.
func (s codeScope) shownByFamily(symbol string, r codeResult) []codeGroup {
	uses, at := make([][]string, len(r.shown.Declarations)), make([]string, len(r.shown.Declarations))
	for i, d := range r.shown.Declarations {
		at[i] = s.at(d.codeRow)
	}
	for _, d := range r.shown.Users {
		for _, use := range d.Uses {
			for _, i := range use.Of {
				uses[i] = append(uses[i], fmt.Sprintf("%s:%d:%d", d.Path, use.Line, use.Column))
			}
		}
	}
	if len(r.shown.Users) == 0 {
		return []codeGroup{{asked: symbol, result: r}}
	}
	// A gap no row has is of the whole answer: split it only when the rows hold
	// all of them.
	var held []codeUnchecked
	for _, d := range slices.Concat(r.shown.Declarations, r.shown.Users) {
		held = append(held, d.Unchecked...)
	}
	if slices.ContainsFunc(r.Answer.Unchecked, func(a codeUnchecked) bool {
		return !slices.ContainsFunc(held, func(b codeUnchecked) bool { return a.What == b.What && a.Why == b.Why })
	}) {
		return []codeGroup{{asked: symbol, result: r}}
	}
	return byFamily(symbol, at, uses, func(family []int) (codeResult, error) { return r.shownOf(family), nil })
}

// shownOf is the part of an answer of code.show that is about some of its
// declarations: them, what uses them, and what was not checked of either.
func (r codeResult) shownOf(family []int) codeResult {
	one := codeResult{Answer: codeAnswer{Declared: r.Answer.Declared, Untrusted: r.Answer.Untrusted, Checked: strings.TrimPrefix(r.Answer.others(), "; ")}}
	if len(family) > 1 {
		one.shared = len(family)
	}
	for _, i := range family {
		one.shown.Declarations = append(one.shown.Declarations, r.shown.Declarations[i])
	}
	for _, d := range r.shown.Users {
		d.Uses = slices.DeleteFunc(slices.Clone(d.Uses), func(use codeUse) bool {
			return !slices.ContainsFunc(use.Of, func(i int) bool { return slices.Contains(family, i) })
		})
		if len(d.Uses) > 0 {
			one.shown.Users = append(one.shown.Users, d)
		}
	}
	for _, d := range slices.Concat(one.shown.Declarations, one.shown.Users) {
		one.Answer.Unchecked = append(one.Answer.Unchecked, d.Unchecked...)
	}
	one.Answer.settle()
	return one
}

// settle sorts what an answer joined of others leaves unchecked, each once, and
// says whether that is anything.
func (a *codeAnswer) settle() {
	slices.SortFunc(a.Unchecked, func(a, b codeUnchecked) int {
		return cmp.Or(cmp.Compare(a.What, b.What), cmp.Compare(a.Why, b.Why))
	})
	a.Unchecked = slices.CompactFunc(a.Unchecked, func(a, b codeUnchecked) bool { return a.What == b.What && a.Why == b.Why })
	a.State = "complete"
	if len(a.Unchecked) > 0 {
		a.State = "partial"
	}
}

// byFamily makes one group of all symbols of a name that share a use, directly
// or through another. An interface's method and those that implement it are used
// by the same code, and two functions that only have a name in common by none.
// A use is told by its column too, because one line can use both.
func byFamily(name string, at []string, uses [][]string, answer func(family []int) (codeResult, error)) []codeGroup {
	// of has the first symbol of each one's family so far. Joining two families
	// gives the later one's symbols the first of the earlier.
	of := make([]int, len(uses))
	first := map[string]int{}
	for i := range uses {
		of[i] = i
		for _, use := range uses[i] {
			had, seen := first[use]
			if !seen {
				first[use] = i
				continue
			}
			from, to := max(of[had], of[i]), min(of[had], of[i])
			for k := range i + 1 {
				if of[k] == from {
					of[k] = to
				}
			}
		}
	}
	var groups []codeGroup
	for head := range uses {
		var (
			family []int
			places []string
		)
		for i := range of {
			if of[i] == head {
				family = append(family, i)
				places = append(places, at[i])
			}
		}
		if len(family) == 0 {
			continue
		}
		one := codeGroup{asked: name + " at " + strings.Join(places, ", ")}
		one.result, one.err = answer(family)
		groups = append(groups, one)
	}
	if len(groups) == 1 {
		groups[0].asked = name
	}
	return groups
}

// together makes one answer of those about several symbols: their rows, each
// place once and in path order, as complete as the least complete of them. It
// has no provider and no count of what was checked, which are each answer's own.
func together(q codeQuestion, each []codeResult) (codeResult, error) {
	type found struct {
		codeRow
		raw jsontext.Value
	}
	var (
		rows []found
		one  codeResult
		none int
	)
	for _, r := range each {
		if r.Answer.State == "unavailable" {
			none++
			one.Answer.Unchecked = append(one.Answer.Unchecked, codeUnchecked{What: "one of the symbols", Why: r.Answer.Reason})
			continue
		}
		var parts map[string]jsontext.Value
		var raws []jsontext.Value
		if err := errors.Join(json.Unmarshal(r.raw, &parts), json.Unmarshal(parts[q.rows], &raws)); err != nil {
			return one, fmt.Errorf("read the result of %s: %w", q.method, err)
		}
		for i, row := range r.rows {
			rows = append(rows, found{row, raws[i]})
		}
		one.Outside = max(one.Outside, r.Outside)
		one.Answer.Unchecked = append(one.Answer.Unchecked, r.Answer.Unchecked...)
		one.Answer.Declared = cmp.Or(one.Answer.Declared, r.Answer.Declared)
		one.Answer.Untrusted = cmp.Or(one.Answer.Untrusted, r.Answer.Untrusted)
		one.Answer.Checked = cmp.Or(one.Answer.Checked, strings.TrimPrefix(r.Answer.others(), "; "))
	}
	if none == len(each) {
		return each[0], nil
	}
	place := func(a, b found) int {
		return cmp.Or(cmp.Compare(a.Path, b.Path), cmp.Compare(a.Line, b.Line), cmp.Compare(a.Column, b.Column))
	}
	// A place that one symbol is declared at and another is used at is a
	// declaration.
	slices.SortStableFunc(rows, func(a, b found) int {
		if a.Declaration != b.Declaration && place(a, b) == 0 {
			if a.Declaration {
				return -1
			}
			return 1
		}
		return place(a, b)
	})
	rows = slices.CompactFunc(rows, func(a, b found) bool { return place(a, b) == 0 })
	raws := []jsontext.Value{}
	for _, row := range rows {
		one.rows, raws = append(one.rows, row.codeRow), append(raws, row.raw)
	}
	one.Answer.settle()
	if len(each) > 1 {
		one.shared = len(each)
	}
	var err error
	one.raw, err = json.Marshal(map[string]any{q.rows: raws, "outside": one.Outside, "answer": one.Answer}, json.Deterministic(true), json.OmitZeroStructFields(true))
	return one, err
}

// grouped is the answer for all of several symbols: complete when each one is,
// unavailable when none was answered, and partial otherwise, with the symbols
// that were not.
func grouped(groups []codeGroup) (codeResult, error) {
	type part struct {
		Asked  string         `json:"asked"`
		Result jsontext.Value `json:"result,omitzero"`
		Error  string         `json:"error,omitzero"`
	}
	var (
		parts []part
		whole codeResult
		none  int
	)
	for _, group := range groups {
		one := part{Asked: group.asked, Result: group.result.raw}
		why := ""
		switch {
		case group.err != nil:
			one.Error = unanswered(group.err)
			why = one.Error
			none++
		case group.result.Answer.State == "unavailable":
			why = "unavailable"
			none++
		case group.result.Answer.State == "partial":
			why = "partial"
		}
		if why != "" {
			whole.Answer.Unchecked = append(whole.Answer.Unchecked, codeUnchecked{What: group.asked, Why: why})
		}
		parts = append(parts, one)
	}
	whole.Answer.State = "complete"
	switch {
	case none == len(groups):
		whole.Answer = codeAnswer{State: "unavailable", Reason: "none of the symbols was answered, each for the reason on its line"}
	case len(whole.Answer.Unchecked) > 0:
		whole.Answer.State = "partial"
	}
	var err error
	whole.raw, err = json.Marshal(map[string]any{"symbols": parts, "answer": whole.Answer}, json.Deterministic(true), json.OmitZeroStructFields(true))
	return whole, err
}

// unanswered is why the server refused a symbol, in one line. showEach lets
// only refusals through.
func unanswered(err error) string {
	failed, _ := errors.AsType[*failure](err)
	said, _, _ := strings.Cut(failed.refused.Message, "\n")
	return printable(said)
}

func groupedText(groups []codeGroup, whole codeAnswer, texts []codeText) string {
	var out strings.Builder
	for i, group := range groups {
		if group.err != nil {
			out.WriteString("== " + printable(group.asked) + ": " + unanswered(group.err) + "\n")
			failed, _ := errors.AsType[*failure](group.err)
			for _, listed := range failed.rows {
				if listedPlace.MatchString(listed.value) {
					out.WriteString(listed.value + "\n")
				}
			}
			continue
		}
		out.WriteString("== " + printable(group.asked) + ": " + texts[i].last + texts[i].rows)
	}
	out.WriteString(whole.State + ": ")
	if whole.State == "unavailable" {
		out.WriteString(whole.Reason + "\n")
		return out.String()
	}
	out.WriteString(counted(len(groups), "symbol"))
	for i, gap := range whole.Unchecked {
		lead := ", "
		if i == 0 {
			lead = "; not all of: "
		}
		out.WriteString(lead + printable(gap.What))
	}
	out.WriteString("\n")
	return out.String()
}

// closeness is how much of a declaration that uses a symbol is printed: all of
// one of up to whole lines, and else its first lines and those within near of
// each use.
type closeness struct{ whole, near int }

// closer are the ways to print what uses a symbol, the closest look first. All
// that uses one symbol is printed one way, the first that fits.
var closer = []closeness{{24, 3}, {10, 1}, {3, 0}}

// codeDeclaration is a declaration as code.show answers it.
type codeDeclaration struct {
	codeRow
	Begins  int       `json:"begins"`
	EndLine int       `json:"end_line"`
	Code    string    `json:"code"`
	Uses    []codeUse `json:"uses"`
	// Unchecked is what the answer leaves unchecked of this declaration.
	Unchecked []codeUnchecked `json:"unchecked"`
}

// codeUse is a use of a symbol, and which of the declarations in the answer it
// is of.
type codeUse struct {
	Line   int   `json:"line"`
	Column int   `json:"column"`
	Of     []int `json:"of"`
}

// shownCode is an answer of code.show.
type shownCode struct {
	Declarations []codeDeclaration `json:"declarations"`
	Users        []codeDeclaration `json:"users"`
}

func (e *env) showCommand() *cobra.Command {
	var refs bool
	cmd := e.codeCommand("show <SYMBOL>...", "Print the code of symbols, and the code that uses them",
		"Each declaration is printed whole, with the comment above it, under a line\nwith <PATH>:<LINE>-<LINE>, its kind and its name path. A name that no\nsymbol has in full stands for every symbol whose name path ends in it, so\nRequest finds Language.Request. Without --refs, a name that several symbols\nshare prints each, however many they are.\n\n--refs prints what uses the symbols too: each function or other declaration\nwith a use in it, once, with the lines the uses are on. One of more than 24\nlines is cut to its first lines and the 3 lines around each use, and\n... <LINE>-<LINE> stands for what is left out. The more there is, the fewer\nlines around each use are printed. A use outside any declaration, as in an\nimport, is that line alone.\n\nAt most 20,000 bytes are printed, and 9,000 of an answer that isn't\ncomplete. A declaration that doesn't fit is cut, which the last line\nsays, and --all prints everything whole.\n\n"+usesHelp+"\n\nThe last line says how much was checked: complete, partial with what was not\nand why, or unavailable with why. Several symbols are answered in the order\ngiven, each under a line that begins with == and has the symbol and how its\nanswer ends. Exit codes: 0 complete, 4 partial, 5 unavailable.",
		"  Read three functions:\n    nyte code show env.report newCodeScope Language.Request\n\n  Read a function and all that calls it:\n    nyte code show newCodeScope --refs",
		some("a symbol, or several"),
		func(cmd *cobra.Command, s codeScope, args []string, limit int) error {
			q := codeQuestion{method: "code.show", params: map[string]any{}, rows: "declarations"}
			if refs {
				q.params["uses"] = true
			}
			return e.showEach(cmd, s, args, q, func(each []codeResult, state string) []codeText {
				room := codeLimit
				switch {
				case limit == math.MaxInt:
					room = math.MaxInt
				case state != "complete":
					room = partialLimit
				}
				return s.code(each, refs, room)
			})
		})
	cmd.Flags().BoolVar(&refs, "refs", false, "print the code around every use of the symbols too")
	return cmd
}

// code writes answers of code.show, in the room given for all of them. The
// declarations take what they need of it in the order given, up to half when
// what uses them is to follow, and what uses each symbol an equal share of the
// rest.
func (s codeScope) code(each []codeResult, refs bool, room int) []codeText {
	texts, cut := make([]codeText, len(each)), make([]int, len(each))
	kept := 0
	if refs {
		kept = room / 2
	}
	for i, r := range each {
		var out strings.Builder
		for _, d := range r.shown.Declarations {
			title, lines := s.title(d), d.lines()
			fits := 0
			for size := len(title); fits < len(lines) && size+len(lines[fits]) < room-kept; fits++ {
				size += len(lines[fits]) + 1
			}
			if fits < len(lines) {
				cut[i]++
				lines = append(lines[:fits:fits], fmt.Sprintf("... %d-%d", d.Begins+fits, d.EndLine))
			}
			written := title + strings.Join(lines, "\n") + "\n"
			out.WriteString(written)
			room = max(0, room-len(written))
		}
		texts[i].rows = out.String()
	}
	for i, r := range each {
		said := counted(len(r.shown.Declarations), "declaration")
		if refs {
			uses := 0
			for _, d := range r.shown.Users {
				uses += len(d.Uses)
			}
			said += "; " + counted(uses, "use")
			if uses > 0 {
				said += " in " + counted(len(r.shown.Users), "place")
			}
			said += " under " + s.shown("")
			if r.shared > 0 {
				said += fmt.Sprintf("; the uses are of the %d declarations together, which have uses in common", r.shared)
			}
			code, printed := s.users(r.shown.Users, room/len(each))
			texts[i].rows += code
			if printed < len(r.shown.Users) {
				said += fmt.Sprintf("; printed the first %d, --all prints every one", printed)
			}
		}
		if cut[i] > 0 {
			said += fmt.Sprintf("; %d cut, which --all prints whole", cut[i])
		}
		texts[i].last = r.Answer.lastLine(said)
	}
	return texts
}

// users writes what uses a symbol, all of it as closely as the room allows, and
// counts what it wrote: when even the farthest look at all of it doesn't fit,
// that is the first of it that does.
func (s codeScope) users(users []codeDeclaration, room int) (text string, printed int) {
	ways := closer
	if room > codeLimit {
		ways = []closeness{{whole: math.MaxInt}}
	}
	for _, how := range ways {
		text, printed = "", 0
		for _, d := range users {
			written := s.title(d) + strings.Join(d.around(how), "\n") + "\n"
			if d.Name == "" {
				// A use in no declaration, whose line is all there is to print.
				written = fmt.Sprintf("%s:%d %s\n", s.shown(d.Path), d.Line, strings.TrimSpace(d.lines()[0]))
			}
			if len(text)+len(written) > room {
				break
			}
			text += written
			printed++
		}
		if printed == len(users) {
			break
		}
	}
	return text, printed
}

// title is the line above a declaration's code.
func (s codeScope) title(d codeDeclaration) string {
	var out strings.Builder
	fmt.Fprintf(&out, "%s:%d", s.shown(d.Path), d.Begins)
	if d.EndLine > d.Begins {
		fmt.Fprintf(&out, "-%d", d.EndLine)
	}
	out.WriteString(" " + d.Kind + " " + namePath(d.codeRow))
	lead, last := ", uses on ", 0
	for _, use := range d.Uses {
		if use.Line != last {
			out.WriteString(lead + strconv.Itoa(use.Line))
			lead, last = ", ", use.Line
		}
	}
	out.WriteString("\n")
	return out.String()
}

func (d codeDeclaration) lines() []string {
	lines := strings.Split(d.Code, "\n")
	for i, line := range lines {
		parts := strings.Split(line, "\t")
		for n, part := range parts {
			parts[n] = printable(part)
		}
		lines[i] = strings.Join(parts, "\t")
	}
	return lines
}

// around is the code of a declaration as closely as asked: of a long one its
// first lines, up to where the parenthesis they open is closed, and the lines
// around each use. What is left out is one line that says where it is.
func (d codeDeclaration) around(how closeness) []string {
	lines := d.lines()
	if len(lines) <= how.whole {
		return lines
	}
	kept := make([]bool, len(lines))
	open := 0
	for i := range min(len(lines), signatureLines) {
		kept[i] = true
		if open += strings.Count(lines[i], "(") - strings.Count(lines[i], ")"); open <= 0 {
			break
		}
	}
	for _, use := range d.Uses {
		at := use.Line - d.Begins
		for i := max(0, at-how.near); i <= min(len(lines)-1, at+how.near); i++ {
			kept[i] = true
		}
	}
	var short []string
	for i := 0; i < len(lines); i++ {
		first := i
		for i < len(lines) && !kept[i] {
			i++
		}
		switch i - first {
		case 0:
		case 1:
			// One line is no longer than the line that would stand for it.
			short = append(short, lines[first])
		default:
			short = append(short, fmt.Sprintf("... %d-%d", d.Begins+first, d.Begins+i-1))
		}
		if i < len(lines) {
			short = append(short, lines[i])
		}
	}
	return short
}
