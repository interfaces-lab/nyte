package cli

import (
	"cmp"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"math"
	"slices"
	"strconv"
	"strings"
	"sync"

	"github.com/spf13/cobra"

	"github.com/interfaces-lab/nyte/server/api"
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
	return e.codeCommand(name+" <SYMBOL>...", short, long+"\n\n"+severalHelp+"\n\n"+symbolHelp+"\n\n"+answerHelp, example, some("a symbol, or several"),
		func(cmd *cobra.Command, s codeScope, args []string, limit int) error {
			q := ask(s)
			return e.showEach(cmd, s, args, q, func(each []codeResult, _ string) []string {
				if len(each) > 1 && limit < math.MaxInt {
					limit = max(5, 2*limit/len(each))
				}
				texts := make([]string, len(each))
				for i, r := range each {
					texts[i] = q.text(r, limit)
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
func (e *env) showEach(cmd *cobra.Command, s codeScope, symbols []string, q codeQuestion, text func(each []codeResult, state string) []string) error {
	answered := make([][]codeGroup, len(symbols))
	free := make(chan struct{}, askedAtOnce)
	var asking sync.WaitGroup
	for i, symbol := range symbols {
		free <- struct{}{}
		asking.Go(func() {
			defer func() { <-free }()
			answered[i] = e.askNamed(cmd, s, q, symbol)
		})
	}
	asking.Wait()

	groups := slices.Concat(answered...)
	if len(groups) == 1 {
		if groups[0].err != nil {
			return groups[0].err
		}
		r := groups[0].result
		return e.print(r, text([]codeResult{r}, r.Answer.State)[0])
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

// askNamed asks about one symbol. For the uses of a name that several symbols
// share, each of them is asked about, up to sharedLimit: a reader who has the
// name from the code can't always say which is meant. Those that share a use
// are one answer, and any other is one of its own, so that no answer adds up
// the uses of symbols that only have a name in common.
func (e *env) askNamed(cmd *cobra.Command, s codeScope, q codeQuestion, symbol string) []codeGroup {
	address, err := s.address(symbol)
	if err != nil {
		return []codeGroup{{asked: symbol, err: err}}
	}
	own := q.params
	maps.Copy(address, own)
	q.asked, q.params = symbol, address
	r, err := e.ask(cmd, s, q)
	if err == nil && q.method == "code.show" {
		if err = json.Unmarshal(r.raw, &r.shown); err == nil && !e.json {
			return s.shownApart(symbol, r)
		}
	}
	if !q.uses {
		return []codeGroup{{symbol, r, err}}
	}

	var (
		each []codeResult
		uses [][]string
		at   []string
	)
	for _, d := range e.sharing(cmd, s, symbol, err) {
		q.params = map[string]any{"path": d.Path, "line": d.Line, "column": d.Column}
		maps.Copy(q.params, own)
		one, err := e.ask(cmd, s, q)
		if err != nil {
			return []codeGroup{{asked: symbol, err: err}}
		}
		var used []string
		for _, row := range one.rows {
			if !row.Declaration {
				used = append(used, s.at(row))
			}
		}
		each, uses, at = append(each, one), append(uses, used), append(at, s.at(d.codeRow))
	}
	if len(each) == 0 {
		return []codeGroup{{symbol, r, err}}
	}
	return apart(symbol, at, uses, func(family []int) (codeResult, error) {
		var members []codeResult
		for _, i := range family {
			members = append(members, each[i])
		}
		return together(q, members)
	})
}

// sharing are the declarations of a name that was refused because several
// symbols have it, when they are not too many to ask about each.
func (e *env) sharing(cmd *cobra.Command, s codeScope, symbol string, refusal error) []codeDeclaration {
	failed, ok := errors.AsType[*failure](refusal)
	if !ok || failed.refused == nil || failed.refused.Code != api.CodeBadRequest {
		return nil
	}
	named, err := s.address(symbol)
	if err != nil {
		return nil
	}
	r, err := e.ask(cmd, s, codeQuestion{method: "code.show", params: named, rows: "declarations"})
	if err != nil || json.Unmarshal(r.raw, &r.shown) != nil || len(r.shown.Declarations) > sharedLimit {
		return nil
	}
	return r.shown.Declarations
}

// shownApart is an answer of code.show for a name, as an answer for each of the
// symbols that have it but don't share a use.
func (s codeScope) shownApart(symbol string, r codeResult) []codeGroup {
	uses, at := make([][]string, len(r.shown.Declarations)), make([]string, len(r.shown.Declarations))
	for i, d := range r.shown.Declarations {
		at[i] = s.at(d.codeRow)
	}
	for _, d := range r.shown.Users {
		for _, use := range d.Uses {
			for _, i := range use.Of {
				uses[i] = append(uses[i], fmt.Sprintf("%s:%d", d.Path, use.Line))
			}
		}
	}
	if len(r.shown.Users) == 0 {
		return []codeGroup{{asked: symbol, result: r}}
	}
	return apart(symbol, at, uses, func(family []int) (codeResult, error) {
		one := r
		one.shown = shownCode{}
		for _, i := range family {
			one.shown.Declarations = append(one.shown.Declarations, r.shown.Declarations[i])
		}
		for _, d := range r.shown.Users {
			var theirs []codeUse
			for _, use := range d.Uses {
				if slices.ContainsFunc(use.Of, func(i int) bool { return slices.Contains(family, i) }) {
					theirs = append(theirs, use)
				}
			}
			if d.Uses = theirs; len(theirs) > 0 {
				one.shown.Users = append(one.shown.Users, d)
			}
		}
		return one, nil
	})
}

// apart makes one group of all symbols of a name that share a use, directly or
// through another. An interface's method and those that implement it are used by
// the same code, and two functions that only have a name in common by none.
func apart(name string, at []string, uses [][]string, answer func(family []int) (codeResult, error)) []codeGroup {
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
		var family []int
		for i := range of {
			if of[i] == head {
				family = append(family, i)
			}
		}
		if len(family) == 0 {
			continue
		}
		one := codeGroup{asked: name + " at " + at[head]}
		one.result, one.err = answer(family)
		groups = append(groups, one)
	}
	if len(groups) == 1 {
		groups[0].asked = name
	}
	return groups
}

// together makes one answer of those about several symbols: their rows, each
// place once and in path order, as complete as the least complete of them.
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
	slices.SortFunc(one.Answer.Unchecked, func(a, b codeUnchecked) int {
		return cmp.Or(cmp.Compare(a.What, b.What), cmp.Compare(a.Why, b.Why))
	})
	one.Answer.Unchecked = slices.CompactFunc(one.Answer.Unchecked, func(a, b codeUnchecked) bool { return a.What == b.What && a.Why == b.Why })
	if len(each) > 1 {
		one.shared = len(each)
	}
	one.Answer.State = "complete"
	if len(one.Answer.Unchecked) > 0 {
		one.Answer.State = "partial"
	}
	var err error
	one.raw, err = json.Marshal(map[string]any{q.rows: raws, "outside": one.Outside, "answer": one.Answer}, json.Deterministic(true))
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
	whole.raw, err = json.Marshal(map[string]any{"symbols": parts, "answer": map[string]any{"state": whole.Answer.State}}, json.Deterministic(true))
	return whole, err
}

// unanswered is why the server refused a symbol, in one line.
func unanswered(err error) string {
	failed, _ := errors.AsType[*failure](err)
	said, _, _ := strings.Cut(failed.refused.Message, "\n")
	return printable(said)
}

func groupedText(groups []codeGroup, whole codeAnswer, texts []string) string {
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
		said := strings.TrimSuffix(texts[i], "\n")
		rows, last := "", said
		if at := strings.LastIndexByte(said, '\n'); at >= 0 {
			rows, last = said[:at+1], said[at+1:]
		}
		out.WriteString("== " + printable(group.asked) + ": " + last + "\n" + rows)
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
}

// codeUse is a line that uses a symbol, and which of the declarations in the
// answer it uses.
type codeUse struct {
	Line int   `json:"line"`
	Of   []int `json:"of"`
}

// shownCode is an answer of code.show.
type shownCode struct {
	Declarations []codeDeclaration `json:"declarations"`
	Users        []codeDeclaration `json:"users"`
}

func (e *env) showCommand() *cobra.Command {
	var refs bool
	cmd := e.codeCommand("show <SYMBOL>...", "Print the code of symbols, and the code that uses them",
		"Each declaration is printed whole, with the comment above it, under a line\nwith <PATH>:<LINE>-<LINE>, its kind and its name path. A name that no\nsymbol has in full stands for every symbol whose name path ends in it, so\nRequest finds Language.Request, and a name several symbols share prints\neach.\n\n--refs prints what uses the symbols too: each function or other declaration\nwith a use in it, once, with the lines the uses are on. One of more than 24\nlines is cut to its first lines and the 3 lines around each use, and\n... <LINE>-<LINE> stands for what is left out. The more there is, the fewer\nlines around each use are printed. A use outside any declaration, as in an\nimport, is that line alone.\n\nAt most 20,000 characters are printed, and 9,000 of an answer that isn't\ncomplete. A declaration that doesn't fit is cut, which the last line\nsays, and --all prints everything whole.\n\n"+symbolHelp+"\n\nThe last line says how much was checked: complete, partial with what was not\nand why, or unavailable with why. Several symbols are answered in the order\ngiven, each under a line that begins with == and has the symbol and how its\nanswer ends. Exit codes: 0 complete, 4 partial, 5 unavailable.",
		"  Read three functions:\n    nyte code show env.report newCodeScope Language.Request\n\n  Read a function and all that calls it:\n    nyte code show newCodeScope --refs",
		some("a symbol, or several"),
		func(cmd *cobra.Command, s codeScope, args []string, limit int) error {
			q := codeQuestion{method: "code.show", params: map[string]any{}, rows: "declarations"}
			if refs {
				q.params["uses"] = true
			}
			return e.showEach(cmd, s, args, q, func(each []codeResult, state string) []string {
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
// declarations take what they need of it, up to half when what uses them is to
// follow, and what uses each symbol an equal share of the rest.
func (s codeScope) code(each []codeResult, refs bool, room int) []string {
	texts, cut := make([]string, len(each)), make([]int, len(each))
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
		texts[i] = out.String()
	}
	for i, r := range each {
		if r.Answer.State == "unavailable" {
			texts[i] = codeQuestion{}.text(r, rowLimit)
			continue
		}
		said := counted(len(r.shown.Declarations), "declaration")
		if refs {
			uses := 0
			for _, d := range r.shown.Users {
				uses += len(d.Uses)
			}
			said += fmt.Sprintf("; %s in %s under %s", counted(uses, "use"), counted(len(r.shown.Users), "place"), s.shown(""))
			code, printed := s.users(r.shown.Users, room/len(each))
			texts[i] += code
			if printed < len(r.shown.Users) {
				said += fmt.Sprintf("; printed the first %d, --all prints every one", printed)
			}
		}
		if cut[i] > 0 {
			said += fmt.Sprintf("; %d cut, which --all prints whole", cut[i])
		}
		last := codeQuestion{found: func(codeResult) string { return said }}
		texts[i] += last.text(codeResult{Answer: r.Answer}, rowLimit)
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
	for i, use := range d.Uses {
		lead := ", "
		if i == 0 {
			lead = ", uses on "
		}
		out.WriteString(lead + strconv.Itoa(use.Line))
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
