package resources_test

import (
	"fmt"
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

func TestAClaimSaysWhatIsNotTrustedWholeAndNamesTheFoldersToDistrustWhereTheOwnerDeniedOne(t *testing.T) {
	t.Parallel()
	app := nytetest.New(t)
	owner, engine := app.Owner(), enginetest.New(app)
	repo := func() string {
		t.Helper()
		r := gittest.New(t)
		r.Write("app/main.go", "package main\n")
		r.Commit("Start")
		return r.Dir
	}
	temp := func() string {
		t.Helper()
		dir, err := filepath.EvalSymlinks(t.TempDir())
		if err != nil {
			t.Fatal(err)
		}
		return dir
	}
	made := 0
	worktree := func(of string) string {
		t.Helper()
		made++
		dir := temp()
		gittest.At(t, of).Git("worktree", "add", "-q", "-b", fmt.Sprintf("side%d", made), dir+"/side")
		return dir + "/side"
	}
	link := func(to, at string) {
		t.Helper()
		if err := os.Symlink(to, at); err != nil {
			t.Fatal(err)
		}
	}

	trusted, denied, undecided, outer, out := repo(), repo(), repo(), repo(), repo()
	first, second := worktree(trusted), worktree(trusted)
	ofDenied, itself := worktree(denied), worktree(denied)
	link(out, outer+"/link")
	hidden := temp() + "/hidden"
	gittest.At(t, denied).Git("clone", "-q", "--no-checkout", denied, hidden)
	ofHidden := worktree(hidden)
	loose := temp() + "/loose"
	gittest.At(t, denied).Git("clone", "-q", "--no-checkout", denied, loose)
	ofLoose := worktree(loose)
	kept := temp()
	gittest.At(t, denied).Git("clone", "-q", "--separate-git-dir", kept+"/git", denied, kept+"/other")
	ofKept := worktree(kept + "/other")
	around := repo()
	beside := func() string {
		t.Helper()
		dir := temp()
		gittest.At(t, trusted).Git("clone", "-q", "--bare", trusted, dir+"/.bare")
		put(t, dir+"/.git", "gitdir: ./.bare\n")
		gittest.At(t, dir+"/.bare").Git("worktree", "add", "-q", "-b", "tree", dir+"/tree")
		return dir
	}
	bare, plain := beside(), beside()
	part := repo()
	if err := os.Mkdir(part+"/.git/modules", 0o755); err != nil {
		t.Fatal(err)
	}
	gittest.At(t, part).Git("init", "-q", "--separate-git-dir", part+"/.git/modules/sub", part+"/sub")
	holed, mixed, alone := repo(), repo(), temp()
	link(trusted+"/app", undecided+"/link")

	for _, folder := range []string{holed, mixed + "/app", ofKept, alone, trusted, outer, itself, around + "/app", bare + "/.bare", bare + "/tree", plain + "/.bare", plain + "/tree", part + "/sub"} {
		owner.Call("workspace.trust", params{"folder": folder, "trusted": true}).AssertOK()
	}
	for _, folder := range []string{holed + "/vendor", denied, second, out, hidden, around, bare} {
		owner.Call("workspace.trust", params{"folder": folder}).AssertOK()
	}

	for _, c := range []struct {
		name, folder string
		untrusted    bool
		has, lacks   []string
	}{
		{name: "a folder nobody decided on", folder: undecided, untrusted: true},
		{name: "a worktree of a repository nobody decided on, which can't be told", folder: ofLoose, untrusted: true},
		{name: "a trusted worktree beside its trusted bare repository, in a folder nobody decided on", folder: plain + "/tree", untrusted: true},
		{name: "a trusted folder of a repository nobody decided on", folder: mixed + "/app", untrusted: true},
		{name: "a trusted worktree of a repository nobody decided on, which can't be told", folder: ofKept, untrusted: true},
		{name: "a folder of a trusted repository with another that is denied", folder: holed + "/app", untrusted: true},
		{name: "a link into a trusted repository, in one nobody decided on", folder: undecided + "/link", untrusted: true},
		{name: "no folder", untrusted: true},
		{name: "a trusted folder outside of any repository", folder: alone},
		{name: "a trusted repository", folder: trusted},
		{name: "a folder of a trusted repository", folder: trusted + "/app"},
		{name: "a worktree of it, while another is denied", folder: first},
		{name: "a trusted submodule of a repository nobody decided on", folder: part + "/sub"},
		{name: "a denied repository", folder: denied, untrusted: true, has: []string{denied}},
		{name: "a folder of it", folder: denied + "/app", untrusted: true, has: []string{denied + "/app", denied}},
		{name: "a denied worktree of a trusted repository", folder: second, untrusted: true, has: []string{second, trusted}},
		{name: "a folder in that worktree", folder: second + "/app", untrusted: true, has: []string{second + "/app", second, trusted}},
		{name: "a worktree of a denied repository", folder: ofDenied, untrusted: true, has: []string{ofDenied, denied}},
		{name: "a trusted worktree of a denied repository, whose hooks it would run", folder: itself, untrusted: true, has: []string{itself, denied}},
		{name: "a worktree of a denied repository, which can't be told", folder: ofHidden, untrusted: true, has: []string{ofHidden, hidden}},
		{name: "a link in a trusted repository to a denied one", folder: outer + "/link", untrusted: true, has: []string{outer + "/link", outer, out}},
		{name: "a trusted folder of a denied repository", folder: around + "/app", untrusted: true, has: []string{around}, lacks: []string{around + "/app"}},
		{name: "a trusted worktree beside its trusted bare repository, in a denied folder", folder: bare + "/tree", untrusted: true, has: []string{bare}, lacks: []string{bare + "/tree/app"}},
	} {
		chat := nytetest.NewID("chat")
		made := params{"id": chat}
		if c.folder != "" {
			made["folder"] = c.folder
		}
		owner.Call("chats.create", made).AssertOK()
		owner.Call("chats.send", params{"chat": chat, "id": nytetest.NewID("entry"), "text": "hello"}).AssertOK()
		run := engine.Claim()
		run.Finish()
		got := run.Decode[struct {
			Untrusted bool     `json:"untrusted"`
			Distrust  []string `json:"distrust"`
		}]("")
		if got.Untrusted != c.untrusted {
			t.Errorf("%s: the claim has untrusted %t, want %t", c.name, got.Untrusted, c.untrusted)
		}
		if len(c.has) == 0 && len(got.Distrust) > 0 {
			t.Errorf("%s: the claim has %q to distrust, want nothing", c.name, got.Distrust)
		}
		for _, folder := range c.has {
			if !slices.Contains(got.Distrust, folder) {
				t.Errorf("%s: the claim has %q to distrust, want %s among them", c.name, got.Distrust, folder)
			}
		}
		for _, folder := range c.lacks {
			if slices.Contains(got.Distrust, folder) {
				t.Errorf("%s: the claim has %s to distrust, which the owner trusts", c.name, folder)
			}
		}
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
