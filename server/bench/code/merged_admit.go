//go:build codebench

package main

import (
	"bytes"
	"cmp"
	"context"
	"errors"
	"fmt"
	"go/ast"
	"go/build"
	"go/parser"
	"go/printer"
	"go/token"
	"io"
	"maps"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// A source is a Go file at a commit, parsed.
type source struct {
	name string
	file *ast.File
	set  *token.FileSet
}

func (b bench) parsed(ctx context.Context, t mergedTask, commit, name string) (source, bool) {
	text, err := sweGit(ctx, b.upstream(t.Repo), "show", commit+":"+name)
	if err != nil {
		return source{}, false
	}
	set := token.NewFileSet()
	file, err := parser.ParseFile(set, name, text, parser.ParseComments)
	return source{name, file, set}, err == nil
}

func (s source) text(node any) string {
	var out bytes.Buffer
	_ = printer.Fprint(&out, s.set, node)
	return out.String()
}

// funcs are the functions and methods a file declares, each with its text.
func (s source) funcs() map[string]string {
	found := map[string]string{}
	for _, d := range s.file.Decls {
		if f, ok := d.(*ast.FuncDecl); ok {
			found[f.Name.Name] += s.text(f)
		}
	}
	return found
}

var testName = regexp.MustCompile(`^(Test|Example|Fuzz)`)

// rewrote lists the tests of the hidden patch that the base has not, or has
// with another text, or that call a helper of which that is true.
func (b bench) rewrote(ctx context.Context, t mergedTask, hidden string) ([]string, error) {
	type folder struct{ before, after map[string]string }
	folders := map[string]folder{}
	for _, f := range filesOf(hidden) {
		if f.Gone || !strings.HasSuffix(f.To, "_test.go") {
			continue
		}
		after, ok := b.parsed(ctx, t, t.Merge, f.To)
		if !ok {
			return nil, fmt.Errorf("%s: %s can't be read at the merge", t.ID, f.To)
		}
		in := path.Dir(f.To)
		if folders[in].after == nil {
			folders[in] = folder{map[string]string{}, map[string]string{}}
		}
		maps.Copy(folders[in].after, after.funcs())
		if was, ok := b.parsed(ctx, t, t.Base, f.From); ok {
			maps.Copy(folders[in].before, was.funcs())
		}
	}
	var names []string
	for in, f := range folders {
		changed := map[string]bool{}
		for name, text := range f.after {
			changed[name] = f.before[name] != text
		}
		for grew := true; grew; {
			grew = false
			for name, text := range f.after {
				if changed[name] {
					continue
				}
				for _, called := range regexp.MustCompile(`\w+`).FindAllString(text, -1) {
					if changed[called] {
						changed[name], grew = true, true
						break
					}
				}
			}
		}
		for name, is := range changed {
			if is && testName.MatchString(name) && name != "TestMain" {
				names = append(names, in+"."+name)
			}
		}
	}
	slices.Sort(names)
	return names, nil
}

// declared are the names a file gives to something another file can use, each
// with what it is: a function's signature, a type, a field, a constant.
func (s source) declared() map[string]string {
	found := map[string]string{}
	add := func(name *ast.Ident, what string) {
		if name != nil && name.Name != "_" {
			found[name.Name] = strings.Join(strings.Fields(what), " ")
		}
	}
	fields := func(of string, list *ast.FieldList) {
		if list == nil {
			return
		}
		for _, field := range list.List {
			for _, name := range field.Names {
				add(name, "in "+of+": "+name.Name+" "+s.text(field.Type))
			}
		}
	}
	for _, d := range s.file.Decls {
		switch d := d.(type) {
		case *ast.FuncDecl:
			on := ""
			if d.Recv != nil && len(d.Recv.List) > 0 {
				on = "(" + strings.TrimPrefix(s.text(d.Recv.List[0].Type), "*") + ") "
			}
			add(d.Name, "func "+on+d.Name.Name+"("+s.types(d.Type.Params)+") ("+s.types(d.Type.Results)+")")
		case *ast.GenDecl:
			for _, spec := range d.Specs {
				switch spec := spec.(type) {
				case *ast.TypeSpec:
					switch of := spec.Type.(type) {
					case *ast.StructType:
						add(spec.Name, "type "+spec.Name.Name+" struct")
						fields(spec.Name.Name, of.Fields)
					case *ast.InterfaceType:
						add(spec.Name, "type "+spec.Name.Name+" interface")
						fields(spec.Name.Name, of.Methods)
					default:
						add(spec.Name, "type "+spec.Name.Name+" "+s.text(spec.Type))
					}
				case *ast.ValueSpec:
					for _, name := range spec.Names {
						what := d.Tok.String() + " " + name.Name
						if spec.Type != nil {
							what += " " + s.text(spec.Type)
						}
						add(name, what)
					}
				}
			}
		}
	}
	return found
}

// owner is the type a declaration belongs to. A method that moved to a type of
// another name is called the same way, and the type's name is counted itself.
var owner = regexp.MustCompile(`^(func )\([^)]*\) |^in [^:]*: `)

func ownerless(declaration string) string { return owner.ReplaceAllString(declaration, "$1") }

// types are the types of parameters or results, without the names, which no
// caller depends on.
func (s source) types(list *ast.FieldList) string {
	if list == nil {
		return ""
	}
	var all []string
	for _, field := range list.List {
		for range max(1, len(field.Names)) {
			all = append(all, s.text(field.Type))
		}
	}
	return strings.Join(all, ", ")
}

// uses are the names a test file uses and doesn't make itself, and the strings
// it holds.
func (s source) uses() (names map[string]bool, texts map[string]bool) {
	names, texts = map[string]bool{}, map[string]bool{}
	own := map[string]bool{}
	mine := func(list ...*ast.Ident) {
		for _, name := range list {
			own[name.Name] = true
		}
	}
	keys := map[*ast.Ident]bool{}
	ast.Inspect(s.file, func(n ast.Node) bool {
		switch n := n.(type) {
		case *ast.AssignStmt:
			if n.Tok == token.DEFINE {
				for _, left := range n.Lhs {
					if name, ok := left.(*ast.Ident); ok {
						mine(name)
					}
				}
			}
		case *ast.RangeStmt:
			for _, left := range []ast.Expr{n.Key, n.Value} {
				if name, ok := left.(*ast.Ident); ok && n.Tok == token.DEFINE {
					mine(name)
				}
			}
		case *ast.Field:
			mine(n.Names...)
		case *ast.ValueSpec:
			mine(n.Names...)
		case *ast.TypeSpec:
			mine(n.Name)
		case *ast.FuncDecl:
			mine(n.Name)
		case *ast.KeyValueExpr:
			// A key can be a field of a type under test, whatever is local.
			if name, ok := n.Key.(*ast.Ident); ok {
				keys[name] = true
			}
		case *ast.SelectorExpr:
			keys[n.Sel] = true
			// What a package of the standard library declares is nobody's to say.
			if from, ok := n.X.(*ast.Ident); ok && s.standard(from.Name) {
				keys[n.Sel] = false
			}
		case *ast.BasicLit:
			if n.Kind == token.STRING {
				if text, err := strconv.Unquote(n.Value); err == nil {
					texts[text] = true
				}
			}
		}
		return true
	})
	skip := map[*ast.Ident]bool{}
	for name, wanted := range keys {
		if wanted {
			names[name.Name] = true
		}
		skip[name] = true
	}
	ast.Inspect(s.file, func(n ast.Node) bool {
		if name, ok := n.(*ast.Ident); ok && !skip[name] && !own[name.Name] {
			names[name.Name] = true
		}
		return true
	})
	return names, texts
}

// built says whether go builds the file on this machine.
func (s source) built(tags string) bool {
	here := build.Default
	here.BuildTags = strings.Split(tags, ",")
	here.OpenFile = func(string) (io.ReadCloser, error) { return io.NopCloser(strings.NewReader(s.text(s.file))), nil }
	ok, err := here.MatchFile(path.Split(s.name))
	return ok && err == nil
}

func (s source) standard(name string) bool {
	for _, imported := range s.file.Imports {
		of, _ := strconv.Unquote(imported.Path.Value)
		if imported.Name == nil && path.Base(of) == name || imported.Name != nil && imported.Name.Name == name {
			first, _, _ := strings.Cut(of, "/")
			return !strings.Contains(first, ".")
		}
	}
	return false
}

// A need is something the hidden tests need that an agent can't read in the
// base tree.
type need struct {
	// What is name, signature, text, removed or deprecated.
	What string
	Name string
	// Is is the declaration, and Was the base's.
	Is, Was string
	// Said says the statement has the name.
	Said bool
}

// needs compares what the hidden tests use with what the solution declares.
// It sees names, signatures, fields and the strings both hold. It doesn't see
// a behaviour the tests expect and nobody states: that is for a reader.
func (b bench) needs(ctx context.Context, t mergedTask, p pulled) ([]need, error) {
	names, texts := map[string]bool{}, map[string]bool{}
	for _, f := range filesOf(p.Hidden) {
		if f.Gone || !strings.HasSuffix(f.To, ".go") {
			continue
		}
		s, ok := b.parsed(ctx, t, t.Merge, f.To)
		if !ok {
			return nil, fmt.Errorf("%s: %s can't be read at the merge", t.ID, f.To)
		}
		// A test for another system is built by nobody here.
		if !s.built(t.Runner.Tags) {
			continue
		}
		some, held := s.uses()
		maps.Copy(names, some)
		// Only what the pull request wrote: a string that was there before is
		// the base's to say.
		for text := range held {
			if strings.Contains(p.Hidden, strings.Trim(strconv.Quote(text), `"`)) || strings.Contains(p.Hidden, text) {
				texts[text] = true
			}
		}
	}
	inBase := func(text string, word bool) bool {
		args := []string{"grep", "--quiet", "--fixed-strings"}
		if word {
			args = append(args, "--word-regexp")
		}
		_, err := sweGit(ctx, b.upstream(t.Repo), append(args, "-e", text, t.Base)...)
		return err == nil
	}
	statement := t.statement()
	says := func(name string) bool {
		return regexp.MustCompile(`(^|\W)` + regexp.QuoteMeta(name) + `(\W|$)`).MatchString(statement)
	}
	var found []need
	seen := map[string]bool{}
	for _, f := range filesOf(p.Solution) {
		if !strings.HasSuffix(f.To, ".go") {
			continue
		}
		before, after := map[string]string{}, map[string]string{}
		was, had := b.parsed(ctx, t, t.Base, f.From)
		if had {
			before = was.declared()
		}
		if !f.Gone {
			s, ok := b.parsed(ctx, t, t.Merge, f.To)
			if !ok {
				return nil, fmt.Errorf("%s: %s can't be read at the merge", t.ID, f.To)
			}
			after = s.declared()
			ast.Inspect(s.file, func(n ast.Node) bool {
				lit, ok := n.(*ast.BasicLit)
				if !ok || lit.Kind != token.STRING {
					return true
				}
				text, err := strconv.Unquote(lit.Value)
				if err != nil || len(text) < 4 || !texts[text] || seen["text "+text] {
					return true
				}
				seen["text "+text] = true
				if !inBase(strings.TrimSpace(strings.SplitN(text, "\n", 2)[0]), false) {
					found = append(found, need{What: "text", Name: text, Said: strings.Contains(statement, text)})
				}
				return true
			})
		}
		for _, name := range slices.Sorted(maps.Keys(after)) {
			if !names[name] || seen[name] || ownerless(after[name]) == ownerless(before[name]) {
				continue
			}
			seen[name] = true
			switch {
			case before[name] != "":
				if strings.HasSuffix(before[name], " struct") || strings.HasSuffix(before[name], " interface") {
					continue
				}
				found = append(found, need{What: "signature", Name: name, Is: after[name], Was: before[name], Said: says(name)})
			case !inBase(name, true):
				found = append(found, need{What: "name", Name: name, Is: after[name], Said: says(name)})
			}
		}
		if had {
			// What flowcraft-84 taught: a statement that has a deprecated thing
			// removed, and tests that go on using it.
			for _, d := range was.file.Decls {
				f, ok := d.(*ast.FuncDecl)
				if ok && f.Doc != nil && strings.Contains(f.Doc.Text(), "Deprecated:") && names[f.Name.Name] {
					found = append(found, need{What: "deprecated", Name: f.Name.Name, Was: before[f.Name.Name], Said: says(f.Name.Name)})
				}
			}
		}
	}
	return found, nil
}

var (
	linkIn   = regexp.MustCompile(`https?://\S+|(?:^|\s)#\d{2,}\b|\b(?:PR|pull request) ?#?\d+|\b[0-9a-f]{10,40}\b`)
	filePath = regexp.MustCompile(`\b[\w.-]+(?:/[\w.-]+)+\.(?:go|ts|tsx|yaml|tmpl)\b`)
)

// A lack is one thing the compiler finds missing or different when it builds
// the hidden tests on the base.
type lack struct {
	Name string `json:"name"`
	Said string `json:"said"`
}

var (
	compiled = regexp.MustCompile(`(?m)^\S+\.go:\d+(?::\d+)?: (.*(?:\n\t(?:have|want) .*)*)`)
	missing  = []*regexp.Regexp{
		regexp.MustCompile(`^undefined: (?:\w+\.)?(\w+)`),
		regexp.MustCompile(`has no field or method (\w+)`),
		regexp.MustCompile(`missing method (\w+)`),
		regexp.MustCompile(`^unknown field (\w+) in struct literal`),
		regexp.MustCompile(`arguments in call to (?:[\w().*\[\]]+\.)?(\w+)`),
		regexp.MustCompile(`^assignment mismatch: .* but (?:[\w().*\[\]]+\.)?(\w+)(?:\(.*\))? returns`),
		regexp.MustCompile(`^cannot use .* in argument to (?:[\w().*\[\]]+\.)?(\w+)`),
		regexp.MustCompile(`(?:no required module provides package|cannot find package|cannot find module providing package|package) ([\w.-]+/[\w./-]+)`),
		regexp.MustCompile(`^cannot use .* as (\S+) value`),
	}
)

// missingIn reads what the compiler says into one lack for each name.
func missingIn(said string) []lack {
	var found []lack
	for _, message := range compiled.FindAllStringSubmatch(said, -1) {
		for _, form := range missing {
			name := form.FindStringSubmatch(message[1])
			if name == nil {
				continue
			}
			if !slices.ContainsFunc(found, func(l lack) bool { return l.Name == name[1] }) {
				found = append(found, lack{name[1], strings.Join(strings.Fields(message[1]), " ")})
			}
			break
		}
	}
	slices.SortFunc(found, func(a, b lack) int { return strings.Compare(a.Name, b.Name) })
	return found
}

// lacks builds the hidden tests on the base, with every error printed, and
// runs none.
func (b bench) lacks(ctx context.Context, in instance, base string) ([]lack, error) {
	var said strings.Builder
	err := b.withHidden(ctx, in, base, false, func(applied error) error {
		if applied != nil {
			return applied
		}
		env := append(b.goEnv(b.cacheDir()), in.env...)
		for _, args := range in.goTests() {
			// It exits 1 for what is missing, which is what is asked for.
			printed, _ := offline(ctx, filepath.Join(b.copyDir(), in.module), env, "go", slices.Concat([]string{"test", "-gcflags=-e", "-run", "^$"}, args)...)
			said.Write(printed)
		}
		return ctx.Err()
	})
	return missingIn(said.String()), err
}

// lacksAlone is lacks on a copy of its own.
func (b bench) lacksAlone(ctx context.Context, in instance) (found []lack, err error) {
	defer func() { err = errors.Join(err, b.clear(), removeAll(b.cacheDir())) }()
	if err := b.clear(); err != nil {
		return nil, err
	}
	base, err := b.sweCopy(ctx, in)
	if err != nil {
		return nil, err
	}
	return b.lacks(ctx, in, base)
}

// admit prints what a reader needs to accept a task, and fails for what no
// reader may accept: a name the tests need that the statement doesn't say, or a link.
func (b bench) admit(ctx context.Context, w io.Writer, t mergedTask) error {
	in, err := b.loadMerged([]mergedTask{t})
	if err != nil {
		return err
	}
	p := pulled{Solution: in[0].Patch, Hidden: in[0].graded, Rewrote: in[0].rewrote}
	found, err := b.needs(ctx, t, p)
	if err != nil {
		return err
	}
	fmt.Fprintf(w, "%s  %s of %s, merged %s\n  solution %d files, hidden %d files, %d tests new or changed\n", t.ID, t.Kind, t.Repo, t.Merged, len(filesOf(p.Solution)), len(filesOf(p.Hidden)), len(p.Rewrote))
	var refused []string
	says := func(name string) bool {
		return regexp.MustCompile(`(^|\W)` + regexp.QuoteMeta(name) + `(\W|$)`).MatchString(t.statement())
	}
	state := func(what, name string, said bool) string {
		if said {
			return "said"
		}
		if why, ok := t.Known[name]; ok {
			return "left out: " + why
		}
		refused = append(refused, what+" "+strconv.Quote(name))
		return "NOT SAID"
	}
	proven, err := b.readProofs()
	if err != nil {
		return err
	}
	of, ok := proven[t.ID]
	if !ok {
		// Not proven yet: the build alone says whether a proof is worth its time.
		if of.Lacks, err = b.lacksAlone(ctx, in[0]); err != nil {
			return err
		}
	}
	is := map[string]string{}
	for _, n := range found {
		if n.What == "name" || n.What == "signature" {
			is[n.Name] = n.Is
			continue
		}
		fmt.Fprintf(w, "  %-10s %-9s %q\n", n.What, state(n.What, n.Name, n.Said), n.Name)
	}
	for _, l := range of.Lacks {
		fmt.Fprintf(w, "  %-10s %-9s %s\n             is: %s\n", "compiler", state("name", l.Name, says(l.Name)), l.Said, cmp.Or(is[l.Name], "declared nowhere under this name in the solution's files"))
	}
	names := len(of.Lacks)
	statement := t.statement()
	for _, link := range linkIn.FindAllString(statement, -1) {
		refused = append(refused, "a link or a number of an issue: "+strings.TrimSpace(link))
	}
	for _, f := range filesOf(p.Solution) {
		if strings.Contains(statement, f.To) {
			refused = append(refused, "a file of the solution: "+f.To)
		}
	}
	for _, file := range filePath.FindAllString(statement, -1) {
		fmt.Fprintf(w, "  the statement names the file %s\n", file)
	}
	fmt.Fprintf(w, "  %d names or signatures the base lacks\n", names)
	if len(refused) > 0 {
		return fmt.Errorf("%s: %s", t.ID, strings.Join(refused, "; "))
	}
	return nil
}
