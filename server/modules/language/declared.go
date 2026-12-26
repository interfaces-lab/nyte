package language

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
)

// Override is how a folder has a server of the table started there, as the
// folder's own file declares it and its owner lets it. The row stays the
// table's: what it serves, how it is found and what the engine asks of it.
type Override struct {
	Wrap     []string          `json:"wrap,omitzero" jsonschema:"words put before the server's command, such as sh and a script that sets up the build's environment and then runs what follows it; {folder} stands for the folder that holds the file"`
	Env      map[string]string `json:"env,omitzero" jsonschema:"variables added to the server's environment; {folder} in a value stands for the folder that holds the file"`
	Options  api.JSONObject    `json:"options,omitzero" jsonschema:"merged, object by object, over what the row starts the server with, its initializationOptions: for gopls its settings, such as buildFlags"`
	Settings api.JSONObject    `json:"settings,omitzero" jsonschema:"merged the same way over what the row answers workspace/configuration with, by section"`
}

// Diagnoser is a language server a folder declares for what it finds wrong
// in files, and for nothing else: no editor's request reaches it. It runs
// once for the folder, in the folder.
type Diagnoser struct {
	Command   []string          `json:"command" jsonschema:"the server's command and its arguments, looked for in the folder's node_modules/.bin and then on the PATH"`
	Languages map[string]string `json:"languages" jsonschema:"the LSP language ID it is told each file has, by the file's extension with its dot, or by its name"`
	Env       map[string]string `json:"env,omitzero" jsonschema:"variables added to the server's environment; {folder} in a value stands for the folder that holds the file"`
	Options   api.JSONObject    `json:"options,omitzero" jsonschema:"what the server is started with, its initializationOptions"`
	Settings  api.JSONObject    `json:"settings,omitzero" jsonschema:"what workspace/configuration is answered with, by section"`
	Ready     string            `json:"ready,omitzero" jsonschema:"refresh for a server that answers with no findings until it has loaded its configuration and then asks to be asked again (workspace/diagnostic/refresh), as oxlint does: it is not asked before that"`
}

// Valid says what is wrong with the row, as a clause.
func (d Diagnoser) Valid() error {
	switch {
	case len(d.Command) == 0 || d.Command[0] == "":
		return errors.New("command is empty")
	case len(d.Languages) == 0:
		return errors.New("languages is empty, so it is shown no file")
	case d.Ready != "" && d.Ready != "refresh":
		return fmt.Errorf("ready is %q; it is refresh or absent", d.Ready)
	}
	return nil
}

// Row says whether the table has a server of that name.
func Row(name string) bool {
	return slices.ContainsFunc(servers, func(s server) bool { return s.name == name })
}

// Declared is what a folder declares for the servers of the table.
type Declared struct {
	// Providers is how each is started there, by its name in the table.
	Providers map[string]Override
	// Unused is why none of it is used, as a clause: the folder is not
	// trusted, or its file can't be read. It is empty when it is used.
	Unused string
}

// without says what the folder declares for a server that it runs without,
// and why, as an answer about it says. It is empty when nothing is.
func (d Declared) without(name string) string {
	_, declares := d.Providers[name]
	switch {
	case d.Unused == "":
		return ""
	case declares:
		return ".nyte/code.json declares how " + name + " starts, not used: " + d.Unused
	case len(d.Providers) == 0:
		// A file that can't be read declares nothing that is known.
		return ".nyte/code.json not used: " + d.Unused
	}
	return ""
}

// starts is what a row a folder declared something for has beside the
// table's.
type starts struct {
	wrap, env []string
	// dir is where it is started, when that isn't its root, and environ all
	// of its environment, when that isn't Nyte's.
	dir     string
	environ []string
	// needs is the folders it loads something from, whose trust it was started
	// on, and leads those their links lead to, which it was started on not being denied. guarded says it
	// runs in a folder that isn't trusted.
	needs, leads []string
	guarded      bool
	// diagnoser says the server is one a folder declares for what it finds
	// in files, which no editor's request reaches. refreshes says it is
	// asked nothing until it has asked to be asked again.
	diagnoser, refreshes bool
	// id names what was declared, so that a server started with it is not
	// taken for one started without it, or with something else.
	id string
}

// started is a row as the folder has it started: the table's row, or a copy
// of it with what the folder declares for it.
func (d Declared) started(s *server, folder string) *server {
	over, ok := d.Providers[s.name]
	if !ok || d.Unused != "" {
		return s
	}
	row := *s
	row.options, row.settings = merged(s.options, over.Options), merged(s.settings, over.Settings)
	row.starts = starts{wrap: slices.Clone(over.Wrap), env: environment(over.Env, folder)}
	for i, word := range row.starts.wrap {
		row.starts.wrap[i] = strings.ReplaceAll(word, "{folder}", folder)
	}
	row.starts.id = named(folder, row.starts.wrap, row.starts.env, row.options, row.settings)
	return &row
}

// environment writes variables as a process takes them, in the order of
// their names.
func environment(vars map[string]string, folder string) []string {
	env := make([]string, 0, len(vars))
	for _, name := range slices.Sorted(maps.Keys(vars)) {
		env = append(env, name+"="+strings.ReplaceAll(vars[name], "{folder}", folder))
	}
	return env
}

// named is a name for what was declared, the same for the same things.
func named(declared ...any) string {
	written, _ := json.Marshal(declared, json.Deterministic(true))
	sum := sha256.Sum256(written)
	return hex.EncodeToString(sum[:8])
}

// merged is a row's JSON with more put over it, object by object.
func merged(row jsontext.Value, more api.JSONObject) jsontext.Value {
	if len(more) == 0 {
		return row
	}
	var merge func(into, from map[string]any)
	merge = func(into, from map[string]any) {
		for name, value := range from {
			inside, object := value.(map[string]any)
			if had, ok := into[name].(map[string]any); ok && object {
				merge(had, inside)
				continue
			}
			into[name] = value
		}
	}
	into, from := map[string]any{}, map[string]any{}
	_ = json.Unmarshal(row, &into)
	_ = json.Unmarshal(more, &from)
	merge(into, from)
	written, _ := json.Marshal(into, json.Deterministic(true))
	return written
}

// Diagnose answers with a server a folder declares for what it finds in
// files, named as the folder names it: started when it isn't running, waited
// for until it is ready, and shown every file of its languages an editor has
// open. The caller shows it each file it asks about. Nothing but this starts
// such a server, and only in a folder its owner trusts. When it can't answer,
// the error is an *UnservedError.
func (l *Language) Diagnose(ctx context.Context, folder, name string, row Diagnoser) (*Server, error) {
	t := target{folder: filepath.Clean(folder), path: "."}
	s := &server{name: name, commands: [][]string{row.Command}, languages: row.Languages, options: jsontext.Value(row.Options), settings: jsontext.Value(row.Settings)}
	s.starts = starts{env: environment(row.Env, t.folder), diagnoser: true, refreshes: row.Ready == "refresh"}
	s.starts.id = named(row.Command, row.Languages, s.starts.env, s.options, s.settings, row.Ready)
	l.mu.Lock()
	c := choice{server: s, root: t.folder, decided: l.decided, served: []string{t.folder}}
	l.mu.Unlock()
	decided, err := l.trusts.Trust(ctx, t.folder)
	if err != nil {
		return nil, err
	}
	if !decided.Trusted {
		const why = "the folder is not trusted"
		return nil, &UnservedError{Server: name, State: StateUntrusted, Why: why, err: &api.Error{Code: api.CodeConflict, Message: name + " is not started: " + why}}
	}
	argv, ok := s.find(t, t.folder, func(dir, found string) bool {
		where, led, err := l.keeps(ctx, t, dir, found)
		s.starts.leads = append(s.starts.leads, led)
		return err == nil && where.dir == ""
	})
	if !ok {
		return nil, &UnservedError{Server: name, State: StateMissing, Why: s.wanted(), err: &api.Error{Code: api.CodeNotFound, Message: fmt.Sprintf("%s is not installed: install %s", name, s.wanted())}}
	}
	c.argv = argv
	in, release, err := l.hold(c, t, restartFailed)
	if errors.Is(err, errDecided) {
		return l.Diagnose(ctx, folder, name, row)
	}
	if err != nil {
		return nil, err
	}
	failed := func() error {
		_, message := in.status()
		return &UnservedError{Server: name, State: StateFailed, Why: message, err: fmt.Errorf("%s failed: %s", name, message)}
	}
	select {
	case <-in.ready:
	case <-ctx.Done():
		release()
		return nil, ctx.Err()
	}
	if state, _ := in.status(); state == StateFailed {
		release()
		return nil, failed()
	}
	for in.server.starts.refreshes {
		in.mu.Lock()
		asked, again := in.refreshes > 0, in.refreshed
		in.mu.Unlock()
		if asked {
			break
		}
		select {
		case <-again:
		case <-in.dead:
			release()
			return nil, failed()
		case <-ctx.Done():
			release()
			return nil, ctx.Err()
		}
	}
	in.syncing.Lock()
	err = in.follow()
	in.syncing.Unlock()
	if err != nil {
		release()
		return nil, err
	}
	return l.server(in, t.folder, time.Now(), release), nil
}
