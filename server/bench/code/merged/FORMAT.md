# A task's file

One JSON file for each task, named by its `id`. It holds what is ours to say. The change and its tests are not in it: `-prepare` reads them from the repository, from `base` to `merge`.

| Field | What it is |
| --- | --- |
| `id` | the name of the file, less `.json` |
| `repo`, `pull`, `merged` | the repository as `owner/name`, the pull request's number and the day it was merged |
| `kind` | `fix`, `feature` or `wide` |
| `language` | what the source is written in |
| `base`, `merge` | whole commit IDs: the commit the agent starts from, and the one that brought the change in, whose first parent `base` is |
| `statement` | what the agent is asked, in passages. Each has a `text`, and either `from`, which says it is the issue's or the description's, in its words or shortened, or `added`, which says why we wrote it. The agent gets the texts alone |
| `hidden`, `solution` | paths of the change that belong on the other side than the rule puts them. The rule: a test's name, or a folder named `test`, `tests`, `testing`, `testdata`, `fixtures`, `e2e`, `integration`, `testutil` or `testutils`, is hidden, and everything else is the solution |
| `known` | what `-admit` asks about that the statement leaves out, each with why an agent need not be told |
| `runner` | how the repository is built and tested |

## Runners

`"kind": "go"`: `packages` are graded whole, `some` are packages graded by the tests named, as integration tests are (`{"package": "./tests/integration", "tests": ["TestIssueViews"]}`), `binary` names the program such tests start, which is built before them and which git has to ignore, `checks` are the patterns built and vetted, `module` is the folder `go` runs in (the root when left out), `env` and `tags` are given to every command. The repository's linter is found by itself: `hack/tools/golangci-lint` or `GOLANGCI_LINT_PACKAGE` in the `Makefile`.

`"kind": "command"` is for the other languages: `install`, `test`, `types` and `lint`, each a command as its words, with `{files}` in `test` for the hidden test files. It is read and checked, and a run refuses it until something here runs it. A task of VS Code would have:

```json
"language": "typescript",
"runner": {
  "kind": "command",
  "install": ["pnpm", "install", "--frozen-lockfile"],
  "test": ["pnpm", "run", "test-node", "--run", "{files}"],
  "types": ["pnpm", "run", "typecheck-client"],
  "lint": ["pnpm", "run", "oxlint", "{files}"]
}
```

`second` is optional: a change to a hidden test that was found to refuse correct work, with why. `replace` lists texts a file has once and what stands in their place. The tree is then graded a second time, and the first grade stays the verdict.
