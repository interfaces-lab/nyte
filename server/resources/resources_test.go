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
)

type params = map[string]any

type contextFile struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Scope string `json:"scope"`
	Path  string `json:"path"`
}

type skill struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	Scope       string `json:"scope"`
	Path        string `json:"path"`
}

type catalog struct {
	Trusted      bool          `json:"trusted"`
	ContextFiles []contextFile `json:"context_files"`
	Skills       []skill       `json:"skills"`
}

type section struct {
	ID    string `json:"id"`
	Order int    `json:"order"`
	Text  string `json:"text"`
}

type instructions struct {
	Sections []section `json:"sections"`
	System   string    `json:"system"`
	Append   string    `json:"append"`
}

// rig is a server on real sockets with a home of its own, a client as the
// owner and one as the engine.
type rig struct {
	owner  *client.Client
	engine *client.Client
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
		deadline := time.Now().Add(10 * time.Second)

		for {
			c, err := client.Dial(t.Context(), socket)
			if err == nil {
				t.Cleanup(func() { _ = c.Close() })

				return c
			}

			if time.Now().After(deadline) {
				t.Fatalf("the server never listened on %s: %v", socket, err)
			}

			time.Sleep(time.Millisecond)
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

// world is a home and a project inside a work folder, each with the files
// the old server's tests seeded.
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

	put(t, w.home+"/.nyte/AGENTS.md", "User rules.\n")
	put(t, w.home+"/.nyte/SYSTEM.md", "User system.\n")
	put(t, w.home+"/.nyte/skills/review/SKILL.md", "---\nname: review\ndescription: \"Reviews diffs.\"\n---\n\nUse review.\n")
	put(t, w.home+"/.agents/skills/shared/SKILL.md", "---\nname: shared\ndescription: >-\n  The home's,\n  folded.\nmetadata:\n  owner: ada\n---\n")
	put(t, w.work+"/CLAUDE.md", "Work claude.\n")
	put(t, w.work+"/AGENTS.md", "Work rules.\n")
	put(t, w.project+"/AGENTS.md", "Project agents.\n")
	put(t, w.project+"/AGENTS.override.md", "Project override.\n")
	put(t, w.project+"/.agents/skills/shared/SKILL.md", "---\nname: shared\ndescription: The project's.\n---\n")
	put(t, w.project+"/.nyte/skills/lint/SKILL.md", "No front matter.\n")
	put(t, w.project+"/.nyte/APPEND_SYSTEM.md", "Project append.\n")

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

	contexts := []contextFile{
		{ID: "context:user:AGENTS.md", Name: "AGENTS.md", Scope: "user", Path: w.home + "/.nyte/AGENTS.md"},
		{ID: "context:ancestor:" + w.work + "/AGENTS.md", Name: "AGENTS.md", Scope: "ancestor", Path: w.work + "/AGENTS.md"},
		{ID: "context:project:AGENTS.override.md", Name: "AGENTS.override.md", Scope: "project", Path: w.project + "/AGENTS.override.md"},
	}

	review := skill{Name: "review", Description: "Reviews diffs.", Scope: "user", Path: w.home + "/.nyte/skills/review/SKILL.md"}

	skills := []skill{
		{Name: "lint", Scope: "project", Path: w.project + "/.nyte/skills/lint/SKILL.md"},
		review,
		{Name: "shared", Description: "The project's.", Scope: "project", Path: w.project + "/.agents/skills/shared/SKILL.md"},
	}

	untrusted := catalog{ContextFiles: contexts[:1], Skills: skills}

	var got catalog

	r.call(t, "catalog.read", params{"folder": w.project}, &got)

	if !reflect.DeepEqual(got, untrusted) {
		t.Errorf("an untrusted folder's catalog is\n%+v\nwant\n%+v", got, untrusted)
	}

	trusted := catalog{Trusted: true, ContextFiles: contexts, Skills: skills}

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
	events := make(chan catalog)
	ended := make(chan error, 1)

	go func() {
		ended <- r.owner.Stream(ctx, "catalog.watch", params{"folder": w.project}, func(event jsontext.Value) error {
			var got catalog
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

	names := func(got catalog) []string {
		var named []string
		for _, found := range got.Skills {
			named = append(named, found.Scope+" "+found.Name)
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

	claim := func() instructions {
		t.Helper()
		r.call(t, "chats.send", params{"chat": chat, "id": "entry_" + uuid.NewV7().String(), "text": "hello"}, nil)

		var claimed struct {
			Run struct {
				ID string `json:"id"`
			} `json:"run"`
			Instructions instructions `json:"instructions"`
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

	untrusted := instructions{
		Sections: []section{
			{ID: "project-context", Order: 10, Text: "Instructions from the user and the project, in order; later files are more specific:\n\n" +
				"# " + w.home + "/.nyte/AGENTS.md" + "\n\nUser rules."},
			{ID: "skills", Order: 90, Text: "Skills: read a skill's file when its description matches the task.\n" +
				"- review: Reviews diffs. (" + w.home + "/.nyte/skills/review/SKILL.md" + ")\n" +
				"- shared: The home's, folded. (" + w.home + "/.agents/skills/shared/SKILL.md" + ")"},
		},
		System: "User system.\n",
	}

	if got := claim(); !reflect.DeepEqual(got, untrusted) {
		t.Errorf("an untrusted folder's claim has the instructions\n%+v\nwant\n%+v", got, untrusted)
	}

	r.call(t, "workspace.trust", params{"folder": w.project, "trusted": true}, nil)

	want := instructions{
		Sections: []section{
			{ID: "project-context", Order: 10, Text: "Instructions from the user and the project, in order; later files are more specific:\n\n" +
				"# " + w.home + "/.nyte/AGENTS.md" + "\n\nUser rules.\n\n" +
				"# " + w.work + "/AGENTS.md" + "\n\nWork rules.\n\n" +
				"# " + w.project + "/AGENTS.override.md" + "\n\nProject override."},
			{ID: "skills", Order: 90, Text: "Skills: read a skill's file when its description matches the task.\n" +
				"- lint: (no description) (" + w.project + "/.nyte/skills/lint/SKILL.md" + ")\n" +
				"- review: Reviews diffs. (" + w.home + "/.nyte/skills/review/SKILL.md" + ")\n" +
				"- shared: The project's. (" + w.project + "/.agents/skills/shared/SKILL.md" + ")"},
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

	var got catalog

	r.call(t, "catalog.read", params{"folder": w.project}, &got)

	want := []skill{
		{Name: "lint", Scope: "project", Path: w.project + "/.nyte/skills/lint/SKILL.md"},
		{Name: "review", Description: "Reviews diffs.", Scope: "user", Path: w.home + "/.nyte/skills/review/SKILL.md"},
		{Name: "review/references/strict", Description: "Reviews strictly.", Scope: "user", Path: w.home + "/.nyte/skills/review/references/strict/SKILL.md"},
		{Name: "shared", Description: "The project's.", Scope: "project", Path: w.project + "/.agents/skills/shared/SKILL.md"},
		{Name: "tools/format", Scope: "user", Path: w.home + "/.agents/skills/tools/format/SKILL.md"},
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

	var got catalog

	r.call(t, "catalog.read", params{"folder": worktree}, &got)

	want := []contextFile{{ID: "context:project:AGENTS.md", Name: "AGENTS.md", Scope: "project", Path: worktree + "/AGENTS.md"}}
	if !reflect.DeepEqual(got.ContextFiles, want) {
		t.Errorf("the worktree's context files are %+v, want only its own %+v", got.ContextFiles, want)
	}

	r.call(t, "catalog.read", params{"folder": main.Dir + "/.worktrees"}, &got)

	want = []contextFile{{ID: "context:ancestor:" + main.Dir + "/AGENTS.md", Name: "AGENTS.md", Scope: "ancestor", Path: main.Dir + "/AGENTS.md"}}
	if !reflect.DeepEqual(got.ContextFiles, want) {
		t.Errorf("a folder of the checkout outside the worktree has the context files %+v, want the checkout's %+v", got.ContextFiles, want)
	}
}
