package resources_test

import (
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"testing"
	"time"

	"golang.org/x/sys/unix"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/internal/gittest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/internal/nytetest/enginetest"
	"github.com/interfaces-lab/nyte/server/modules/resources"
)

type params = nytetest.Params

type world struct {
	home, work, project string
}

func seed(t *testing.T, home string) world {
	t.Helper()
	resolve := func(dir string) string {
		resolved, err := filepath.EvalSymlinks(dir)
		if err != nil {
			t.Fatal(err)
		}
		return resolved
	}
	w := world{home: home, work: resolve(t.TempDir())}
	w.project = w.work + "/project"
	for path, content := range map[string]string{
		w.home + "/.nyte/AGENTS.md":                   "User rules.\n",
		w.home + "/.nyte/SYSTEM.md":                   "User system.\n",
		w.home + "/.nyte/skills/review/SKILL.md":      "---\nname: review\ndescription:\n  \"Reviews diffs.\"\n---\n\nUse review.\n",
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
	app := nytetest.New(t)
	w := seed(t, app.UserHome())
	owner := app.Owner()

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
	both := append(slices.Clone(skills), resources.Skill{Name: "shared", Description: "The home's, folded.", Scope: resources.ScopeUser, Path: w.home + "/.agents/skills/shared/SKILL.md"})
	untrusted := resources.Catalog{Home: w.home, ContextFiles: contexts[:1], Skills: both}
	trusted := resources.Catalog{Home: w.home, Trusted: true, ContextFiles: contexts, Skills: skills}

	got := owner.First("catalog.watch", params{"folder": w.project}).Decode[resources.Catalog]("")
	if !reflect.DeepEqual(got, untrusted) {
		t.Errorf("an untrusted folder's catalog is\n%+v\nwant\n%+v", got, untrusted)
	}

	owner.Call("workspace.trust", params{"folder": w.work, "trusted": true}).AssertOK()
	got = owner.First("catalog.watch", params{"folder": w.project}).Decode[resources.Catalog]("")
	if !reflect.DeepEqual(got, trusted) {
		t.Errorf("once the folder above it is trusted the catalog is\n%+v\nwant\n%+v", got, trusted)
	}

	owner.Call("workspace.trust", params{"folder": w.project}).AssertOK()
	got = owner.First("catalog.watch", params{"folder": w.project}).Decode[resources.Catalog]("")
	if !reflect.DeepEqual(got, untrusted) {
		t.Errorf("a folder distrusted under a trusted one has the catalog\n%+v\nwant\n%+v", got, untrusted)
	}

	owner.Call("workspace.trust", params{"folder": w.home, "trusted": true}).AssertCode(api.CodeBadRequest)
}

func TestTheCatalogWatchSendsAgainWhenTrustOrASkillChanges(t *testing.T) {
	t.Parallel()
	app := nytetest.New(t)
	w := seed(t, app.UserHome())
	owner := app.Owner()

	events := owner.Watch("catalog.watch", params{"folder": w.project})

	names := func(got resources.Catalog) []string {
		var named []string
		for _, s := range got.Skills {
			named = append(named, string(s.Scope)+" "+s.Name)
		}
		return named
	}

	if first := events.Next().Decode[resources.Catalog](""); first.Trusted || len(first.ContextFiles) != 1 || !reflect.DeepEqual(names(first), []string{"project lint", "user review", "project shared", "user shared"}) {
		t.Fatalf("the first event is %+v, want the untrusted catalog", first)
	}

	owner.Call("workspace.trust", params{"folder": w.project, "trusted": true}).AssertOK()
	if got := events.Next().Decode[resources.Catalog](""); !got.Trusted || len(got.ContextFiles) != 3 {
		t.Fatalf("after workspace.trust the watch sent %+v, want the trusted catalog", got)
	}

	put(t, w.project+"/.nyte/skills/lint/SKILL.md", "---\ndescription: Lints the diff.\n---\n")
	if got := events.Next().Decode[resources.Catalog](""); got.Skills[0].Description != "Lints the diff." {
		t.Fatalf("after a skill's description changed the watch sent %+v", got)
	}

	put(t, w.home+"/.gemini/skills/zebra/SKILL.md", "---\nname: zebra\n---\n")
	if got := events.Next().Decode[resources.Catalog](""); !reflect.DeepEqual(names(got), []string{"project lint", "user review", "project shared", "user zebra"}) {
		t.Fatalf("after a skill was added to the home the watch sent %+v", got)
	}
	events.Cancel()
	events.End().AssertCode(api.CodeCanceled)
}

func TestAClaimCarriesTheFoldersSectionsInOrder(t *testing.T) {
	t.Parallel()
	app := nytetest.New(t)
	w := seed(t, app.UserHome())
	owner := app.Owner()

	chat := nytetest.NewID("chat")
	owner.Call("chats.create", params{"id": chat, "folder": w.project}).AssertOK()

	engine := enginetest.New(app)
	claim := func() resources.Instructions {
		t.Helper()
		owner.Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "hello"}).AssertOK()
		run := engine.Claim()
		run.Finish()
		return run.Decode[resources.Instructions]("instructions")
	}

	untrusted := resources.Instructions{
		Sections: []resources.Section{
			{ID: "project-context", Order: 10, Text: "Instructions from the user and the project, in order; later files are more specific:\n\n" +
				"# " + w.home + "/.nyte/AGENTS.md\n\nUser rules."},
			{ID: "skills", Order: 90, Text: "Skills: when a skill's name or description matches the task, read <folder>/<skill>/SKILL.md. Use one marked * only when the user names it.\n" +
				"In ~/.agents/skills: shared\n" +
				"In ~/.nyte/skills: review"},
		},
		System: "User system.\n",
	}
	if got := claim(); !reflect.DeepEqual(got, untrusted) {
		t.Errorf("an untrusted folder's claim has the instructions\n%+v\nwant\n%+v", got, untrusted)
	}

	owner.Call("workspace.trust", params{"folder": w.project, "trusted": true}).AssertOK()
	want := resources.Instructions{
		Sections: []resources.Section{
			{ID: "project-context", Order: 10, Text: "Instructions from the user and the project, in order; later files are more specific:\n\n" +
				"# " + w.home + "/.nyte/AGENTS.md\n\nUser rules.\n\n" +
				"# " + w.work + "/AGENTS.md\n\nWork rules.\n\n" +
				"# " + w.project + "/AGENTS.override.md\n\nProject override."},
			{ID: "skills", Order: 90, Text: "Skills: when a skill's name or description matches the task, read <folder>/<skill>/SKILL.md. Use one marked * only when the user names it.\n" +
				"In " + w.project + "/.agents/skills:\n- shared: The project's.\n" +
				"In " + w.project + "/.nyte/skills:\n- lint\n" +
				"In ~/.nyte/skills: review"},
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
	app := nytetest.New(t)
	w := seed(t, app.UserHome())
	owner := app.Owner()

	put(t, w.home+"/.nyte/skills/review/references/strict/SKILL.md", "---\nname: strict\ndescription: Reviews strictly.\n---\n")
	put(t, w.home+"/.nyte/skills/review/.cache/old/SKILL.md", "Hidden.\n")
	put(t, w.home+"/.nyte/skills/review/node_modules/dep/SKILL.md", "A dependency's.\n")
	put(t, w.home+"/.agents/skills/tools/format/SKILL.md", "Formats.\n")
	put(t, w.home+"/.agents/skills/.trash/1796/old-review/SKILL.md", "Deleted.\n")

	got := owner.First("catalog.watch", params{"folder": w.project}).Decode[resources.Catalog]("")

	want := []resources.Skill{
		{Name: "lint", Scope: resources.ScopeProject, Path: w.project + "/.nyte/skills/lint/SKILL.md"},
		{Name: "review", Description: "Reviews diffs.", Scope: resources.ScopeUser, Path: w.home + "/.nyte/skills/review/SKILL.md"},
		{Name: "review/references/strict", Description: "Reviews strictly.", Scope: resources.ScopeUser, Path: w.home + "/.nyte/skills/review/references/strict/SKILL.md"},
		{Name: "shared", Description: "The project's.", Scope: resources.ScopeProject, Path: w.project + "/.agents/skills/shared/SKILL.md"},
		{Name: "shared", Description: "The home's, folded.", Scope: resources.ScopeUser, Path: w.home + "/.agents/skills/shared/SKILL.md"},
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

	owner := nytetest.New(t).Owner()
	worktree := main.Dir + "/.worktrees/side"
	owner.Call("workspace.trust", params{"folder": main.Dir, "trusted": true}).AssertOK()

	got := owner.First("catalog.watch", params{"folder": worktree}).Decode[resources.Catalog]("")
	want := []resources.ContextFile{{ID: "context:project:AGENTS.md", Name: "AGENTS.md", Scope: resources.ScopeProject, Path: worktree + "/AGENTS.md"}}
	if !reflect.DeepEqual(got.ContextFiles, want) {
		t.Errorf("the worktree's context files are %+v, want only its own %+v", got.ContextFiles, want)
	}

	got = owner.First("catalog.watch", params{"folder": main.Dir + "/.worktrees"}).Decode[resources.Catalog]("")
	want = []resources.ContextFile{{ID: "context:ancestor:" + main.Dir + "/AGENTS.md", Name: "AGENTS.md", Scope: resources.ScopeAncestor, Path: main.Dir + "/AGENTS.md"}}
	if !reflect.DeepEqual(got.ContextFiles, want) {
		t.Errorf("a folder of the checkout outside the worktree has the context files %+v, want the checkout's %+v", got.ContextFiles, want)
	}
}

func TestAWorktreeIsTrustedAsItsMainCheckoutIsUntilItIsDecidedOnItself(t *testing.T) {
	t.Parallel()
	main := gittest.New(t)
	main.Write("AGENTS.md", "Main rules.\n")
	main.Commit("Add the rules")
	worktree := t.TempDir() + "/side"
	main.Git("worktree", "add", "-q", "-b", "side", worktree)
	forged := t.TempDir()
	link, err := os.ReadFile(worktree + "/.git")
	if err != nil {
		t.Fatal(err)
	}
	put(t, forged+"/.git", string(link))
	put(t, forged+"/AGENTS.md", "Forged rules.\n")

	owner := nytetest.New(t).Owner()
	trusted := func(folder string) bool {
		t.Helper()
		return owner.First("catalog.watch", params{"folder": folder}).Decode[resources.Catalog]("").Trusted
	}

	if trusted(worktree) {
		t.Error("a worktree is trusted before its main checkout is")
	}
	owner.Call("workspace.trust", params{"folder": main.Dir, "trusted": true}).AssertOK()
	if !trusted(worktree) {
		t.Error("a worktree of a trusted checkout is not trusted")
	}
	if trusted(forged) {
		t.Error("a folder that only says it is a worktree of a trusted checkout is trusted")
	}

	type folders struct {
		Folders []string `json:"folders"`
	}
	if got := owner.Call("workspace.trusted", nil).Decode[folders](""); !slices.Equal(got.Folders, []string{main.Dir}) {
		t.Errorf("the trusted folders are %q, want only %q", got.Folders, main.Dir)
	}
	owner.Call("workspace.trust", params{"folder": worktree}).AssertOK()
	if trusted(worktree) {
		t.Error("a worktree stays trusted after the owner took it back")
	}
	owner.Call("workspace.trust", params{"folder": main.Dir}).AssertOK()
	if got := owner.Call("workspace.trusted", nil).Decode[folders](""); len(got.Folders) != 0 {
		t.Errorf("the trusted folders are %q after each was taken back, want none", got.Folders)
	}
}

func TestASkillFixedInPlaceAppearsInTheNextCatalog(t *testing.T) {
	t.Parallel()
	app := nytetest.New(t)
	w := seed(t, app.UserHome())
	owner := app.Owner()

	broken := w.home + "/.nyte/skills/fixme/SKILL.md"
	nested := w.home + "/.nyte/skills/review/a/b/c/SKILL.md"
	put(t, broken, "---\nname: fixme\ndescription: Br\xffken.\n---\n")
	put(t, nested, "---\ndescription: Deep one.\n---\n")
	put(t, w.home+"/.nyte/skills/quoted/SKILL.md", "---\r\nname: 'alpha''s'\r\ndescription: |\r\n  line one\r\n  line two\r\n---\r\nbody\r\n")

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
		got := owner.First("catalog.watch", params{"folder": w.project}).Decode[resources.Catalog]("")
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
	if s, _ := skill("alpha's"); s.Description != "line one\nline two" {
		t.Errorf("a skill with CRLF lines and a quoted name is %+v, want the description line one, line two", s)
	}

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

	put(t, w.home+"/.gemini/skills/late/SKILL.md", "---\ndescription: Late.\n---\n")
	if s, _ := skill("late"); s.Description != "Late." {
		t.Errorf("after a skills folder that wasn't there appeared, its skill is %+v, want the description Late.", s)
	}
}

func TestALinkedSkillReturnsWhenItsTargetReappears(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	skills := filepath.Join(app.UserHome(), ".agents", "skills")
	if err := os.MkdirAll(skills, 0o700); err != nil {
		t.Fatal(err)
	}
	target := filepath.Join(t.TempDir(), "external")
	put(t, filepath.Join(target, "SKILL.md"), "---\nname: external\n---\n")
	link := filepath.Join(skills, "external")
	if err := os.Symlink(target, link); err != nil {
		t.Fatal(err)
	}

	past := unix.NsecToTimespec(time.Now().Add(-time.Hour).UnixNano())
	for _, path := range []string{skills, link} {
		if err := unix.UtimesNanoAt(unix.AT_FDCWD, path, []unix.Timespec{past, past}, unix.AT_SYMLINK_NOFOLLOW); err != nil {
			t.Fatal(err)
		}
	}

	folder := t.TempDir()
	read := func() *nytetest.JSON {
		t.Helper()
		return app.Owner().First("catalog.watch", params{"folder": folder}).JSON()
	}
	read().Count("skills", 1).Equals("skills.0.name", "external")
	if err := os.Rename(target, target+".away"); err != nil {
		t.Fatal(err)
	}
	read().Count("skills", 0)
	if err := os.Rename(target+".away", target); err != nil {
		t.Fatal(err)
	}
	read().Count("skills", 1).Equals("skills.0.name", "external")
}
