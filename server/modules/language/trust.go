package language

import (
	"cmp"
	"context"
	"encoding/json/v2"
	"fmt"
	"iter"
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/programs"
	"github.com/interfaces-lab/nyte/server/internal/trust"
)

// Trusts is what the owner decided about folders.
type Trusts interface {
	// Trust is what counts for a folder.
	Trust(ctx context.Context, folder string) (trust.Answer, error)
	// DeniedBelow is a folder below one that was denied, or nothing.
	DeniedBelow(ctx context.Context, folder string) (string, error)
}

func stands(a trust.Answer) bool { return a.Trusted || a.Own && a.Denied == "" }

const (
	askWithin = 10 * time.Second
	askedFor  = time.Minute
)

type choice struct {
	server     *server
	root       string
	argv       []string
	state      State
	why        string
	distrusted string
	unused     string
	decided    uint64
	served     []string
}

func (l *Language) choose(ctx context.Context, t target, s *server) (choice, error) {
	l.mu.Lock()
	c := choice{server: s, root: t.root(s), decided: l.decided}
	l.mu.Unlock()
	declared, err := l.declares(ctx, t.folder)
	if err != nil {
		return choice{}, err
	}
	guarded := func(where distrusted) (choice, error) {
		if _, declares := declared.Providers[s.name]; declares && declared.Unused == "" {
			declared.Unused = where.named + " is not trusted"
		}
		c.unused = declared.without(s.name)
		l.guarded(t, where, &c)
		return c, nil
	}
	served := t.servedFrom(c.root)
	needs, leads := []string(nil), []string(nil)
	note := func(dir, led string) { needs, leads = append(needs, dir), append(leads, led) }
	where, err := l.distrusts(ctx, t, c.root, served)
	if err == nil && where.dir == "" {
		where, err = l.versions(ctx, t, c.root, note)
	}
	if err != nil {
		return choice{}, err
	}
	if where.dir != "" {
		return guarded(where)
	}

	var skipped distrusted
	var failed error
	argv, ok := s.find(t, c.root, func(dir, found string) bool {
		where, led, err := l.keeps(ctx, t, dir, found)
		failed = cmp.Or(failed, err)
		if where.dir == "" && err == nil {
			note(dir, led)
			return true
		}
		if skipped.dir == "" {
			skipped = where
		}
		return false
	})
	switch {
	case failed != nil:
		return choice{}, failed
	case !ok && skipped.dir != "":
		return guarded(skipped)
	case !ok:
		c.state, c.why = StateMissing, "install "+s.wanted()+"; none is on the PATH or in node_modules/.bin"
		return c, nil
	}
	if s.loadedBy == "" || filepath.Base(argv[0]) == s.loadedBy {
		where, err := l.reaches(ctx, t, s, c.root, note)
		if err != nil {
			return choice{}, err
		}
		if where.dir != "" {
			return guarded(where)
		}
	}
	row := *s
	if s.trusted != nil {
		s.trusted(argv[0], &row)
	}
	row = *declared.started(&row, t.folder)
	if row.starts.id != "" {
		needs = append(needs, t.folder)
	}
	row.starts.needs, row.starts.leads = needs, leads
	if skipped.dir != "" {
		row.without, c.distrusted = skipped.without(), skipped.dir
	}
	c.server, c.argv, c.unused, c.served = &row, argv, declared.without(s.name), served
	return c, nil
}

type distrusted struct {
	dir, named string
	brought    string
	below      bool
	own        bool
}

func (d distrusted) without() string {
	return "runs without " + d.brought + ": " + d.named + " is not trusted"
}

func (t target) servedFrom(root string) []string {
	_, below := t.around(root)
	served := slices.Concat(below, []string{root})
	if leads, err := filepath.EvalSymlinks(t.file()); err == nil && !slices.Contains(served, filepath.Dir(leads)) {
		served = append(served, filepath.Dir(leads))
	}
	return served
}

func (l *Language) distrusts(ctx context.Context, t target, root string, served []string) (distrusted, error) {
	for _, dir := range served {
		here, err := l.trusts.Trust(ctx, standing(dir))
		if err != nil {
			return distrusted{}, err
		}
		if here.Trusted {
			continue
		}
		for _, above := range slices.Backward(slices.Collect(t.folders())) {
			if around, err := l.trusts.Trust(ctx, standing(above)); err != nil || !stands(around) {
				return distrusted{dir: above, named: t.named(above)}, err
			}
		}
		return distrusted{dir: dir, named: t.named(dir), own: here.Own}, nil
	}
	denied, err := l.trusts.DeniedBelow(ctx, standing(root))
	if err != nil || denied == "" {
		return distrusted{}, err
	}
	return distrusted{dir: denied, named: t.named(denied), below: true}, nil
}

func (l *Language) keeps(ctx context.Context, t target, dir, found string) (where distrusted, led string, err error) {
	here, err := l.trusts.Trust(ctx, dir)
	if err != nil {
		return distrusted{}, "", err
	}
	if !stands(here) {
		at := cmp.Or(here.Denied, dir)
		return distrusted{dir: at, named: t.named(at), brought: t.called(found)}, "", nil
	}
	led, err = filepath.EvalSymlinks(found)
	if err != nil {
		return distrusted{dir: dir, named: t.named(dir), brought: t.called(found)}, "", nil //nolint:nilerr // A link that leads nowhere is not followed.
	}
	if info, err := os.Stat(led); err != nil || !info.IsDir() {
		led = filepath.Dir(led)
	}
	there, err := l.trusts.Trust(ctx, led)
	if there.Denied != "" {
		return distrusted{dir: there.Denied, named: t.named(there.Denied), brought: t.called(found)}, "", err
	}
	return distrusted{}, led, err
}

func (l *Language) reaches(ctx context.Context, t target, s *server, root string, note func(dir, led string)) (distrusted, error) {
	for dir := range upward(root) {
		found := false
		for _, name := range s.loadsFrom {
			at := filepath.Join(dir, filepath.FromSlash(name))
			for _, at := range []string{at, filepath.Join(at, "tsserver.js")} {
				if _, err := os.Stat(at); err != nil {
					continue
				}
				found = true
				where, led, err := l.keeps(ctx, t, dir, at)
				if err != nil || where.dir != "" {
					return where, err
				}
				note(dir, led)
			}
		}
		if s.upward == reachRoot || s.upward == reachFirst && found {
			break
		}
	}
	return distrusted{}, nil
}

var byPath = regexp.MustCompile(`(?m)^[^#\n]*\spath:`)

func (l *Language) versions(ctx context.Context, t target, root string, note func(dir, led string)) (distrusted, error) {
	for dir := range upward(root) {
		at := filepath.Join(dir, ".tool-versions")
		text, err := os.ReadFile(at) //nolint:gosec // G304: only whether it names a program is read.
		if err != nil || !byPath.Match(text) {
			continue
		}
		where, led, err := l.keeps(ctx, t, dir, at)
		if err != nil || where.dir != "" {
			return where, err
		}
		note(dir, led)
	}
	return distrusted{}, nil
}

func upward(folder string) iter.Seq[string] {
	return func(yield func(string) bool) {
		names := []string{folder}
		if leads, err := filepath.EvalSymlinks(folder); err == nil && leads != folder {
			names = append(names, leads)
		}
		for _, dir := range names {
			for ; ; dir = filepath.Dir(dir) {
				if !yield(dir) {
					return
				}
				if dir == filepath.Dir(dir) {
					break
				}
			}
		}
	}
}

func (t target) named(dir string) string {
	if dir == t.folder {
		return "the folder"
	}
	return "the folder " + t.called(dir)
}

func (t target) called(path string) string {
	path = strings.TrimSuffix(strings.TrimSuffix(path, "/tsserver.js"), "/lib")
	if rel, err := filepath.Rel(t.folder, path); err == nil && filepath.IsLocal(rel) {
		path = filepath.ToSlash(rel)
	}
	return path
}

func standing(dir string) string {
	for {
		if _, err := os.Stat(dir); err == nil || dir == filepath.Dir(dir) {
			return dir
		}
		dir = filepath.Dir(dir)
	}
}

func (l *Language) guarded(t target, where distrusted, c *choice) {
	s := c.server
	if !where.below && !where.own {
		c.distrusted = where.dir
	}
	off := func(why string) { c.state, c.why = StateUntrusted, where.named+" is not trusted, "+why }
	switch {
	case s.runs != "" && where.below:
		off("and " + s.name + ", which reads all of the project, " + s.runs)
		return
	case s.runs != "":
		off("and " + s.name + " " + s.runs)
		return
	}
	if where.brought == "" {
		where.brought = t.brings(s, c.root)
	}
	brought := where.brought
	g := l.guard(where.dir, t)
	var why string
	for _, cmd := range s.commands {
		program := g.find(cmd[0])
		if program == "" {
			continue
		}
		row := *s
		row.starts = starts{dir: programs.Neutral, guarded: true}
		if s.guard != nil {
			if refused := s.guard(g, program, &row); refused != "" {
				why = cmp.Or(why, refused)
				continue
			}
		}
		row.starts.environ = g.environ()
		row.starts.id = named(where.dir, row.starts.environ, row.options, row.settings)
		c.server, c.argv = &row, append([]string{program}, cmd[1:]...)
		if brought != "" {
			row.without = where.without()
		} else {
			c.distrusted = ""
		}
		return
	}
	switch {
	case why != "":
		off("and " + why)
	case brought != "" && where.below:
		off(fmt.Sprintf("so nothing of the project around it is run, such as %s; install %s outside of the project, on the PATH", brought, s.wanted()))
	case brought != "":
		off(fmt.Sprintf("so %s is not run for it; install %s outside of it, on the PATH", brought, s.wanted()))
	default:
		c.state, c.why, c.distrusted = StateMissing, "install "+s.wanted()+"; none is on the PATH", ""
	}
}

func (t target) brings(s *server, root string) string {
	above, below := t.around(root)
	for _, dir := range slices.Concat(above, below) {
		names := slices.Clone(s.loadsFrom)
		for _, cmd := range s.commands {
			names = append(names, "node_modules/.bin/"+cmd[0])
		}
		for _, name := range names {
			at := filepath.Join(dir, filepath.FromSlash(name))
			if _, err := os.Stat(at); err == nil {
				return t.called(at)
			}
		}
	}
	return ""
}

type guard struct {
	l       *Language
	outside []string
	path    []string
	env     []string
}

func (l *Language) guard(dir string, t target) *guard {
	g := &guard{l: l, outside: []string{dir}}
	if leads, err := filepath.EvalSymlinks(t.file()); err == nil && !programs.Within(filepath.Dir(leads), g.outside) {
		if there, err := l.trusts.Trust(l.ctx, filepath.Dir(leads)); err != nil || !stands(there) {
			g.outside = append(g.outside, filepath.Dir(leads))
		}
	}
	g.outside = programs.Foreign(g.outside)
	for _, dir := range filepath.SplitList(os.Getenv("PATH")) {
		if filepath.IsAbs(dir) && !programs.Within(dir, g.outside) {
			g.path = append(g.path, dir)
		}
	}
	g.env = append(programs.Env(g.outside...), "PWD="+programs.Neutral)
	return g
}

func (g *guard) environ() []string {
	return slices.Concat(os.Environ(), g.env, []string{"PATH=" + strings.Join(g.path, string(os.PathListSeparator))})
}

func (g *guard) find(name string) string {
	for _, dir := range g.path {
		if found, err := exec.LookPath(filepath.Join(dir, name)); err == nil && !programs.Within(found, g.outside) {
			return found
		}
	}
	return ""
}

type said struct {
	text string
	at   time.Time
}

func (g *guard) ask(argv ...string) string {
	environ := g.environ()
	key := named(argv, environ)
	l := g.l
	l.asking.Lock()
	defer l.asking.Unlock()
	had, ok := l.asked[key]
	if ok && time.Since(had.at) < askedFor {
		return had.text
	}
	ctx, cancel := context.WithTimeout(l.ctx, askWithin)
	defer cancel()
	cmd := exec.CommandContext(ctx, argv[0], argv[1:]...) //nolint:gosec // G204: a program of the owner's, found on the PATH outside of the folder.
	cmd.Dir, cmd.Env, cmd.WaitDelay = programs.Neutral, environ, stopWithin
	out, err := cmd.Output()
	if err == nil {
		had.text = strings.TrimSpace(string(out))
	}
	l.asked[key] = said{text: had.text, at: time.Now()}
	return had.text
}

func guardGo(g *guard, _ string, _ *server) (why string) {
	found := g.find("go")
	if found == "" {
		return ""
	}
	root := g.ask(found, "env", "GOROOT")
	if root == "" {
		return "it can't be told which go gopls would run there"
	}
	flags := g.ask(found, "env", "GOFLAGS")
	g.path = slices.Insert(g.path, 0, filepath.Join(root, "bin"))
	g.env = append(g.env, "GOFLAGS="+strings.TrimSpace(flags+" -buildvcs=false"))
	return ""
}

const tsserverPathSince = 3

func guardTypeScript(g *guard, program string, row *server) (why string) {
	if filepath.Base(program) != "typescript-language-server" {
		return ""
	}
	major, _, _ := strings.Cut(g.ask(program, "--version"), ".")
	if version, err := strconv.Atoi(major); err != nil || version < tsserverPathSince {
		return fmt.Sprintf("typescript-language-server would load a TypeScript of the project's; install version %d or later", tsserverPathSince)
	}
	at := g.typescript(program)
	if at == "" {
		return "typescript-language-server would load a TypeScript of the project's, since there is none outside of it; install typescript outside of it"
	}
	path, _ := json.Marshal(map[string]any{"tsserver": map[string]any{"path": at}})
	row.options = merged(row.options, api.JSONObject(path))
	return ""
}

func (g *guard) typescript(program string) string {
	var packages []string
	if leads, err := filepath.EvalSymlinks(program); err == nil {
		for dir := filepath.Dir(leads); dir != filepath.Dir(dir); dir = filepath.Dir(dir) {
			packages = append(packages, filepath.Join(dir, "node_modules", "typescript"))
		}
	}
	for _, name := range []string{"tsserver", "tsc"} {
		if leads, err := filepath.EvalSymlinks(g.find(name)); err == nil {
			packages = append(packages, filepath.Dir(filepath.Dir(leads)))
		}
	}
	usable := func(dir string) string {
		at, err := filepath.EvalSymlinks(filepath.Join(dir, "lib", "tsserver.js"))
		if err != nil || programs.Within(at, g.outside) {
			return ""
		}
		text, err := os.ReadFile(filepath.Join(filepath.Dir(filepath.Dir(at)), "package.json"))
		var is struct {
			Version string `json:"version"`
		}
		if err != nil || json.Unmarshal(text, &is) != nil || is.Version == "" {
			return ""
		}
		return at
	}
	for _, dir := range packages {
		if at := usable(dir); at != "" {
			return at
		}
	}
	if npm := g.find("npm"); npm != "" {
		if root := g.ask(npm, "root", "-g"); filepath.IsAbs(root) {
			return usable(filepath.Join(root, "typescript"))
		}
	}
	return ""
}

// trustedTypeScript has tsc and tsgo run the content mappers a tsconfig.json
// names: programs of the project's that make TypeScript of its other files.
// typescript-language-server has a TypeScript without them.
func trustedTypeScript(program string, row *server) {
	if filepath.Base(program) != "typescript-language-server" {
		row.options = merged(row.options, api.JSONObject(`{"runExternalCode": true}`))
	}
}

// guardPython names the owner's Python to pyright, which otherwise asks the one
// a shim finds for the folder, and basedpyright the one in its .venv.
func guardPython(g *guard, _ string, row *server) (why string) {
	for _, name := range []string{"python3", "python"} {
		found := g.find(name)
		if found == "" {
			continue
		}
		python := g.ask(found, "-I", "-c", "import sys; print(sys.executable)")
		if filepath.IsAbs(python) && !programs.Within(python, g.outside) {
			path, _ := json.Marshal(map[string]any{"python": map[string]any{"pythonPath": python}})
			row.settings = merged(row.settings, api.JSONObject(path))
			return ""
		}
	}
	return "it could run a Python that is the folder's, since none was found outside of it"
}

func (in *instance) forbidden(method string, params any) error {
	if method != "workspace/executeCommand" || !in.server.starts.guarded {
		return nil
	}
	written, err := json.Marshal(params)
	if err != nil {
		return err
	}
	var fields map[string]any
	_ = json.Unmarshal(written, &fields)
	var asked []string
	for name, value := range fields {
		if strings.EqualFold(name, "command") {
			asked = append(asked, fmt.Sprint(value))
		}
	}
	if len(asked) == 1 && slices.Contains(in.server.harmless, asked[0]) {
		return nil
	}
	return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("%s is not asked to run %s: that could run the folder's code, and the folder is not trusted", in.server.name, cmp.Or(strings.Join(asked, " and "), "a command with no name"))}
}

// Recheck ends each server started with what is a folder's where the folder isn't trusted any more.
func (l *Language) Recheck() {
	l.mu.Lock()
	l.decide()
	running := maps.Clone(l.running)
	l.mu.Unlock()

	ctx, cancel := context.WithTimeout(l.ctx, stopWithin)
	defer cancel()
	var ending []*instance
	for k, in := range running {
		if l.holds(ctx, in) {
			continue
		}
		l.mu.Lock()
		if l.running[k] == in {
			delete(l.running, k)
		}
		l.mu.Unlock()
		ending = append(ending, in)
		go in.shutdown(ctx)
	}
	for _, in := range ending {
		<-in.done
	}
}

func (l *Language) holds(ctx context.Context, in *instance) bool {
	if in.server.starts.guarded {
		return true
	}
	l.mu.Lock()
	served := slices.Collect(maps.Keys(in.served))
	l.mu.Unlock()
	for _, dir := range served {
		if here, err := l.trusts.Trust(ctx, standing(dir)); err != nil || !here.Trusted {
			return false
		}
	}
	if denied, err := l.trusts.DeniedBelow(ctx, standing(in.root)); err != nil || denied != "" {
		return false
	}
	for _, dir := range in.server.starts.needs {
		if here, err := l.trusts.Trust(ctx, dir); err != nil || !stands(here) {
			return false
		}
	}
	for _, dir := range in.server.starts.leads {
		if there, err := l.trusts.Trust(ctx, dir); err != nil || there.Denied != "" {
			return false
		}
	}
	return true
}

func (l *Language) decide() {
	l.decided++
	close(l.moved)
	l.moved = make(chan struct{})
}

// Decisions is closed once the servers that serve a file may have changed.
func (l *Language) Decisions() <-chan struct{} {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.moved
}
