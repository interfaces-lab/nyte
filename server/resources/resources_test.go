package resources_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"
	"uuid"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/app"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/gittest"
	"github.com/interfaces-lab/nyte/server/resources"
)

type params = map[string]any

type rig struct {
	owner, engine *client.Client
}

func start(t *testing.T, home string) rig {
	t.Helper()
	sockets, err := os.MkdirTemp("/tmp", "nr-") //nolint:usetesting // t.TempDir is too long for a Unix socket path.
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(sockets) })

	server, err := app.New(t.Context(), app.Options{Version: "test", Build: "test", Database: filepath.Join(t.TempDir(), "nyte.db"), Workspace: t.TempDir(), Home: home, Stop: func() {}})
	if err != nil {
		t.Fatal(err)
	}

	log := slog.New(slog.NewTextHandler(t.Output(), &slog.HandlerOptions{Level: slog.LevelWarn}))
	ownerSocket, engineSocket := filepath.Join(sockets, "o"), filepath.Join(sockets, "e")
	serving, stopServing := context.WithCancel(context.Background())
	served := make(chan error, 1)
	go func() {
		served <- connections.Serve(serving, server.API, log,
			connections.Socket{Path: ownerSocket, Admit: connections.Owner},
			connections.Socket{Path: engineSocket, Admit: connections.Engine})
	}()
	t.Cleanup(func() {
		stopServing()
		if err := errors.Join(<-served, server.Close()); err != nil {
			t.Errorf("the server stopped with %v", err)
		}
	})

	dial := func(socket string) *client.Client {
		for deadline := time.Now().Add(10 * time.Second); ; time.Sleep(time.Millisecond) {
			if c, err := client.Dial(t.Context(), socket); err == nil {
				t.Cleanup(func() { _ = c.Close() })
				return c
			} else if time.Now().After(deadline) {
				t.Fatalf("the server never listened on %s: %v", socket, err)
			}
		}
	}
	return rig{owner: dial(ownerSocket), engine: dial(engineSocket)}
}

func (r rig) call(t *testing.T, method string, input params, result any) {
	t.Helper()
	if err := r.owner.Call(t.Context(), method, input, result); err != nil {
		t.Fatalf("%s %v: %v", method, input, err)
	}
}

type world struct {
	home, work, project string
}

func seed(t *testing.T) world {
	t.Helper()
	resolve := func(dir string) string {
		resolved, err := filepath.EvalSymlinks(dir)
		if err != nil {
			t.Fatal(err)
		}
		return resolved
	}
	w := world{home: resolve(t.TempDir()), work: resolve(t.TempDir())}
	w.project = w.work + "/project"
	for path, content := range map[string]string{
		w.home + "/.nyte/AGENTS.md":                   "User rules.\n",
		w.home + "/.nyte/SYSTEM.md":                   "User system.\n",
		w.home + "/.nyte/skills/review/SKILL.md":      "---\nname: review\ndescription: \"Reviews diffs.\"\n---\n\nUse review.\n",
		w.home + "/.agents/skills/shared/SKILL.md":    "---\nname: shared\ndescription: >-\n  The home's,\n  folded.\nmetadata:\n  owner: ada\n---\n",
		w.work + "/CLAUDE.md":                         "Work claude.\n",
		w.work + "/AGENTS.md":                         "Work rules.\n",
		w.project + "/AGENTS.md":                      "Project agents.\n",
		w.project + "/AGENTS.override.md":             "Project override.\n",
		w.project + "/.agents/skills/shared/SKILL.md": "---\nname: shared\ndescription: The project's.\n---\n",
		w.project + "/.nyte/skills/lint/SKILL.md":     "No front matter.\n",
		w.project + "/.nyte/APPEND_SYSTEM.md":         "Project append.\n",
	} {
		put(t, path, content)
	}
	return w
}

func put(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestTheCatalogHoldsEverySkillAndTheFoldersContextFilesOnlyOnceTrusted(t *testing.T) {
	t.Parallel()
	w := seed(t)
	r := start(t, w.home)

	contexts := []resources.ContextFile{
		{ID: "context:user:AGENTS.md", Name: "AGENTS.md", Scope: resources.ScopeUser, Path: w.home + "/.nyte/AGENTS.md"},
		{ID: "context:ancestor:" + w.work + "/AGENTS.md", Name: "AGENTS.md", Scope: resources.ScopeAncestor, Path: w.work + "/AGENTS.md"},
		{ID: "context:project:AGENTS.override.md", Name: "AGENTS.override.md", Scope: resources.ScopeProject, Path: w.project + "/AGENTS.override.md"},
	}
	skills := []resources.Skill{
		{Name: "lint", Scope: resources.ScopeProject, Path: w.project + "/.nyte/skills/lint/SKILL.md"},
		{Name: "review", Description: "Reviews diffs.", Scope: resources.ScopeUser, Path: w.home + "/.nyte/skills/review/SKILL.md"},
		{Name: "shared", Description: "The project's.", Scope: resources.ScopeProject, Path: w.project + "/.agents/skills/shared/SKILL.md"},
	}
	untrusted := resources.Catalog{ContextFiles: contexts[:1], Skills: skills}
	trusted := resources.Catalog{Trusted: true, ContextFiles: contexts, Skills: skills}

	var got resources.Catalog
	r.call(t, "catalog.read", params{"folder": w.project}, &got)
	if !reflect.DeepEqual(got, untrusted) {
		t.Errorf("an untrusted folder's catalog is\n%+v\nwant\n%+v", got, untrusted)
	}

	r.call(t, "workspace.trust", params{"folder": w.work, "trusted": true}, nil)
	r.call(t, "catalog.read", params{"folder": w.project}, &got)
	if !reflect.DeepEqual(got, trusted) {
		t.Errorf("once the folder above it is trusted the catalog is\n%+v\nwant\n%+v", got, trusted)
	}

	r.call(t, "workspace.trust", params{"folder": w.project}, nil)
	r.call(t, "catalog.read", params{"folder": w.project}, &got)
	if !reflect.DeepEqual(got, untrusted) {
		t.Errorf("a folder distrusted under a trusted one has the catalog\n%+v\nwant\n%+v", got, untrusted)
	}

	err := r.owner.Call(t.Context(), "workspace.trust", params{"folder": w.home, "trusted": true}, nil)
	if refused, ok := errors.AsType[*api.Error](err); !ok || refused.Code != api.CodeBadRequest {
		t.Errorf("trusting the home answered %v, want bad_request", err)
	}
}

func TestTheCatalogWatchSendsAgainWhenTrustOrASkillChanges(t *testing.T) {
	t.Parallel()
	w := seed(t)
	r := start(t, w.home)

	ctx, cancel := context.WithCancel(t.Context())
	events := make(chan resources.Catalog)
	ended := make(chan error, 1)
	go func() {
		ended <- r.owner.Stream(ctx, "catalog.watch", params{"folder": w.project}, func(event jsontext.Value) error {
			var got resources.Catalog
			if err := json.Unmarshal(event, &got); err != nil {
				return err
			}
			events <- got
			return nil
		}, nil)
	}()
	t.Cleanup(func() {
		cancel()
		if err := <-ended; !errors.Is(err, context.Canceled) {
			t.Errorf("the watch ended with %v, want it canceled", err)
		}
	})

	names := func(got resources.Catalog) []string {
		var named []string
		for _, s := range got.Skills {
			named = append(named, string(s.Scope)+" "+s.Name)
		}
		return named
	}

	if first := <-events; first.Trusted || len(first.ContextFiles) != 1 || !reflect.DeepEqual(names(first), []string{"project lint", "user review", "project shared"}) {
		t.Fatalf("the first event is %+v, want the untrusted catalog", first)
	}

	r.call(t, "workspace.trust", params{"folder": w.project, "trusted": true}, nil)
	if got := <-events; !got.Trusted || len(got.ContextFiles) != 3 {
		t.Fatalf("after workspace.trust the watch sent %+v, want the trusted catalog", got)
	}

	put(t, w.project+"/.nyte/skills/lint/SKILL.md", "---\ndescription: Lints the diff.\n---\n")
	if got := <-events; got.Skills[0].Description != "Lints the diff." {
		t.Fatalf("after a skill's description changed the watch sent %+v", got)
	}

	put(t, w.home+"/.gemini/skills/zebra/SKILL.md", "---\nname: zebra\n---\n")
	if got := <-events; !reflect.DeepEqual(names(got), []string{"project lint", "user review", "project shared", "user zebra"}) {
		t.Fatalf("after a skill was added to the home the watch sent %+v", got)
	}
}

func TestAClaimCarriesTheFoldersSectionsInOrder(t *testing.T) {
	t.Parallel()
	w := seed(t)
	r := start(t, w.home)

	chat := "chat_" + uuid.NewV7().String()
	r.call(t, "chats.create", params{"id": chat, "folder": w.project}, nil)

	claim := func() resources.Instructions {
		t.Helper()
		r.call(t, "chats.send", params{"chat": chat, "id": "entry_" + uuid.NewV7().String(), "text": "hello"}, nil)
		var claimed struct {
			Run struct {
				ID string `json:"id"`
			} `json:"run"`
			Instructions resources.Instructions `json:"instructions"`
		}
		err := r.engine.Stream(t.Context(), "runs.claim", params{"wait": true}, func(event jsontext.Value) error {
			if err := json.Unmarshal(event, &claimed); err != nil {
				return err
			}
			return r.engine.Call(t.Context(), "runs.finish", params{"run": claimed.Run.ID}, nil)
		}, nil)
		if err != nil {
			t.Fatalf("claiming the run: %v", err)
		}
		return claimed.Instructions
	}

	untrusted := resources.Instructions{
		Sections: []resources.Section{
			{ID: "project-context", Order: 10, Text: "Instructions from the user and the project, in order; later files are more specific:\n\n" +
				"# " + w.home + "/.nyte/AGENTS.md\n\nUser rules."},
			{ID: "skills", Order: 90, Text: "Skills: read a skill's file when its description matches the task.\n" +
				"- review: Reviews diffs. (" + w.home + "/.nyte/skills/review/SKILL.md)\n" +
				"- shared: The home's, folded. (" + w.home + "/.agents/skills/shared/SKILL.md)"},
		},
		System: "User system.\n",
	}
	if got := claim(); !reflect.DeepEqual(got, untrusted) {
		t.Errorf("an untrusted folder's claim has the instructions\n%+v\nwant\n%+v", got, untrusted)
	}

	r.call(t, "workspace.trust", params{"folder": w.project, "trusted": true}, nil)
	want := resources.Instructions{
		Sections: []resources.Section{
			{ID: "project-context", Order: 10, Text: "Instructions from the user and the project, in order; later files are more specific:\n\n" +
				"# " + w.home + "/.nyte/AGENTS.md\n\nUser rules.\n\n" +
				"# " + w.work + "/AGENTS.md\n\nWork rules.\n\n" +
				"# " + w.project + "/AGENTS.override.md\n\nProject override."},
			{ID: "skills", Order: 90, Text: "Skills: read a skill's file when its description matches the task.\n" +
				"- lint: (no description) (" + w.project + "/.nyte/skills/lint/SKILL.md)\n" +
				"- review: Reviews diffs. (" + w.home + "/.nyte/skills/review/SKILL.md)\n" +
				"- shared: The project's. (" + w.project + "/.agents/skills/shared/SKILL.md)"},
		},
		System: "User system.\n",
		Append: "Project append.\n",
	}
	if got := claim(); !reflect.DeepEqual(got, want) {
		t.Errorf("a trusted folder's claim has the instructions\n%+v\nwant\n%+v", got, want)
	}
}

func TestASkillsFolderHoldsSubSkillsNamedByTheirPath(t *testing.T) {
	t.Parallel()
	w := seed(t)
	r := start(t, w.home)

	put(t, w.home+"/.nyte/skills/review/references/strict/SKILL.md", "---\nname: strict\ndescription: Reviews strictly.\n---\n")
	put(t, w.home+"/.nyte/skills/review/.cache/old/SKILL.md", "Hidden.\n")
	put(t, w.home+"/.nyte/skills/review/node_modules/dep/SKILL.md", "A dependency's.\n")
	put(t, w.home+"/.agents/skills/tools/format/SKILL.md", "Formats.\n")

	var got resources.Catalog
	r.call(t, "catalog.read", params{"folder": w.project}, &got)

	want := []resources.Skill{
		{Name: "lint", Scope: resources.ScopeProject, Path: w.project + "/.nyte/skills/lint/SKILL.md"},
		{Name: "review", Description: "Reviews diffs.", Scope: resources.ScopeUser, Path: w.home + "/.nyte/skills/review/SKILL.md"},
		{Name: "review/references/strict", Description: "Reviews strictly.", Scope: resources.ScopeUser, Path: w.home + "/.nyte/skills/review/references/strict/SKILL.md"},
		{Name: "shared", Description: "The project's.", Scope: resources.ScopeProject, Path: w.project + "/.agents/skills/shared/SKILL.md"},
		{Name: "tools/format", Scope: resources.ScopeUser, Path: w.home + "/.agents/skills/tools/format/SKILL.md"},
	}
	if !reflect.DeepEqual(got.Skills, want) {
		t.Errorf("the skills are\n%+v\nwant\n%+v", got.Skills, want)
	}
}

func TestAWorktreeInsideItsCheckoutLoadsOnlyItsOwnCopyOfTheContextFile(t *testing.T) {
	t.Parallel()
	main := gittest.New(t)
	main.Write("AGENTS.md", "Main rules.\n")
	main.Commit("Add the rules")
	main.Git("worktree", "add", "-q", "-b", "side", ".worktrees/side")

	r := start(t, "")
	worktree := main.Dir + "/.worktrees/side"
	r.call(t, "workspace.trust", params{"folder": main.Dir, "trusted": true}, nil)

	var got resources.Catalog
	r.call(t, "catalog.read", params{"folder": worktree}, &got)
	want := []resources.ContextFile{{ID: "context:project:AGENTS.md", Name: "AGENTS.md", Scope: resources.ScopeProject, Path: worktree + "/AGENTS.md"}}
	if !reflect.DeepEqual(got.ContextFiles, want) {
		t.Errorf("the worktree's context files are %+v, want only its own %+v", got.ContextFiles, want)
	}

	r.call(t, "catalog.read", params{"folder": main.Dir + "/.worktrees"}, &got)
	want = []resources.ContextFile{{ID: "context:ancestor:" + main.Dir + "/AGENTS.md", Name: "AGENTS.md", Scope: resources.ScopeAncestor, Path: main.Dir + "/AGENTS.md"}}
	if !reflect.DeepEqual(got.ContextFiles, want) {
		t.Errorf("a folder of the checkout outside the worktree has the context files %+v, want the checkout's %+v", got.ContextFiles, want)
	}
}

func TestASkillFixedInPlaceAppearsInTheNextCatalog(t *testing.T) {
	t.Parallel()
	w := seed(t)
	r := start(t, w.home)

	broken := w.home + "/.nyte/skills/fixme/SKILL.md"
	nested := w.home + "/.nyte/skills/review/a/b/c/SKILL.md"
	put(t, broken, "---\nname: fixme\ndescription: Br\xffken.\n---\n")
	put(t, nested, "---\ndescription: Deep one.\n---\n")

	past := time.Now().Add(-time.Hour)
	age := func() {
		t.Helper()
		err := filepath.WalkDir(w.home, func(path string, _ os.DirEntry, err error) error {
			if err != nil {
				return err
			}
			return os.Chtimes(path, past, past)
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	skill := func(name string) (resources.Skill, bool) {
		t.Helper()
		var got resources.Catalog
		r.call(t, "catalog.read", params{"folder": w.project}, &got)
		for _, s := range got.Skills {
			if s.Name == name {
				return s, true
			}
		}
		return resources.Skill{}, false
	}

	age()
	if s, ok := skill("fixme"); ok {
		t.Fatalf("a SKILL.md that isn't UTF-8 is in the catalog as %+v", s)
	}
	if s, _ := skill("review/a/b/c"); s.Description != "Deep one." {
		t.Fatalf("the nested skill is %+v, want the description Deep one.", s)
	}

	// The same size and time as the broken file, so no stamp can tell them apart.
	if err := os.WriteFile(broken, []byte("---\nname: fixme\ndescription: Broken.\n---\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(broken, past, past); err != nil {
		t.Fatal(err)
	}
	if s, ok := skill("fixme"); !ok || s.Description != "Broken." {
		t.Errorf("after the SKILL.md was fixed in place the skill is %+v, %t; want it with the description Broken.", s, ok)
	}

	if err := os.WriteFile(nested, []byte("---\ndescription: Deep two.\n---\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if s, _ := skill("review/a/b/c"); s.Description != "Deep two." {
		t.Errorf("after a same-size edit three folders down the skill is %+v, want the description Deep two.", s)
	}
}
