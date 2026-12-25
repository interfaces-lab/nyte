# The suite merged: tasks from recently merged pull requests

## The rule that picks a task

Written on 2026-12-24, before any list of pull requests was looked at. A script, `merged/select.py`, applies 1 to 6, `-admit` and `-selfcheck` apply 7 and 8, and a reader applies 9. The script logs why each candidate before the one taken was passed over.

1. **Repositories**, in this order: `kubernetes/kubernetes`, `go-gitea/gitea`, and `hashicorp/terraform` if the first two leave a place empty. All are Go, large, and build on macOS.
2. **Merged** into the default branch from 2026-11-01 to 2026-12-24 23:28 UTC, when the list was first taken, so after the training data of every model in the pilot. Not by a bot, and not a backport, a cherry-pick, a revert or an update of a dependency.
3. **Six places**, one for each of the first two repositories and each kind:
   - `fix`: labelled as a bug, 3 to 9 source files.
   - `feature`: labelled as a feature or an enhancement, 3 to 9 source files.
   - `wide`: 10 or more source files, whatever its label.

   A place its repository can't fill goes to the next repository in the list, with the same kind.
4. **A source file** is a Go file that is no test, not generated, not vendored and not in a folder of tests. A pull request has 40 to 1,000 changed lines in them.
5. **Nothing generated**: no file marked as generated, no `go.mod`, `go.sum`, `vendor/` or API description. An agent would need tools that reach a network to make them.
6. **Not one mechanical move**: in at least three source files the removed and the added lines differ by more than names, which is to say they still differ with every identifier masked.
7. **Its own tests**: at least one `_test.go` file outside the folders of end-to-end and integration tests, and in it at least one test that fails without the change and passes with it on this machine, with no network. A graded package takes at most five minutes.
8. **Few names to give away**: the hidden tests need at most ten names or signatures the base lacks. With more, a statement that says them all is a design and not an issue.
9. **A statement can be written** from the issue and the description that a maintainer would accept as the issue, that says every name the tests need, and that nothing in the tests contradicts.
10. **Order**: the latest merged first. The first that meets 1 to 9 is taken, and none is replaced for what a model does on it.

### One amendment

Made on 2026-12-24 after the first candidate of each place was seen, before any was run by a model, and for one reason that has nothing to do with how hard a task is. Point 2 asks when a pull request was merged, to be past the training data. The first Kubernetes candidate for `wide`, #139277, was merged on 2026-11-20 and has been public since 2026-05-25, five months before the training data of two of the three models ends. So:

2a. **Opened** from 2026-11-01 too.

It changes that one place. The first candidates of the other five were all opened in November or December.
