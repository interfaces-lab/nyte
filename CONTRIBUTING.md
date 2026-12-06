# Contributing to Nyte

## Setup

On macOS or Ubuntu with Node installed, run this in the folder that should hold the checkout:

```sh
npx nyte-ai init
```

The command clones `interfaces-lab/nyte` into `./nyte` if you are in the `interfaces-lab` organization, and forks it if you aren't. It installs the Xcode Command Line Tools on macOS or the system packages on Ubuntu, plus `gh` and mise, when they're missing. It hands the GitHub login to `gh`. Then it installs Node, pnpm and bun with mise, installs dependencies and builds the terminal client once. It shows the whole plan and asks once before it changes anything.

You can run it again at any time. It skips the steps that are done and continues a run that failed. To print the plan without changing anything, run:

```sh
npx nyte-ai init --check
```

Without `CENTRAL_LICENSE_KEY`, Central Icons don't install and the apps draw Lucide icons instead. See [Icons](apps/web/content/design/foundations/icons.mdx).

Runtime versions live in [mise.toml](mise.toml), and [package.json](package.json) pins the pnpm version. Use pnpm for workspace commands.

To start a client, run one of these:

```sh
pnpm dev:tui
pnpm dev:desktop
```

To start the documentation site, run `pnpm --dir apps/web dev`. Agents leave dev servers to the user.

The server's SQL lives in `server/store/migrations` and `server/store/queries.sql`. sqlc turns it into typed Go in `server/store/internal/db`. After changing either, run `sqlc generate` in `server`; `pnpm lint` fails while the generated code is stale. A migration that has shipped never changes, because the store runs each file once. Add the next numbered file instead.

The server's parked `vt` package links Ghostty's libghostty-vt through cgo, and `server/scripts/vt.sh` builds that library. The new server doesn't build `vt` until terminals move in. To move both the server and the app's wasm to a new Ghostty release, run `pnpm --dir apps/app update:vt [vt-X.Y.Z]`.

## Packages

| Package | Responsibility |
| --- | --- |
| [ai](packages/ai/README.md) | Provider streaming, authentication and model catalog |
| [server](server) | Go `nyte`: the server and every one-shot command (`nyte server`, `nyte api`). The full-screen chat is the terminal app, `nyte-tui`. WHY.md lists the modules the server grows into |
| [sdk](packages/sdk) | `sdk.open` and `sdk.connect`, the one API every client uses |
| [tui](apps/tui/README.md) | Terminal client and native binary |
| [desktop](apps/desktop/README.md) | Electron desktop client |
| [app](apps/app/README.md) | React interface for the desktop and web clients |
| [canvas](packages/canvas) | Inline canvases: the `nyte/canvas` kit and the runtime every client loads it in |
| [ios](apps/ios/README.md) | iOS companion for a remote host |
| [ui](packages/ui/README.md) | Shared UI components and design tokens |
| [docs](apps/web/README.md) | Documentation website and design system reference |

Read the affected package's README for details. Before you edit, read the root `AGENTS.md` and every `AGENTS.md` above the files you change. `pnpm guidance` lists those files.

## Verification

Build and test the affected package with the scripts its `package.json` defines:

```sh
pnpm --dir packages/ai test
pnpm --dir packages/ai typecheck
pnpm --dir apps/desktop build
```

Run tests from a package. The root `test` script only prints that instruction and fails. Some packages, including `ui` and `docs`, have no test script. See the TUI's [verification instructions](apps/tui/AGENTS.md#verification).

Run the repository checks with `pnpm check`. It runs `pnpm format`, `pnpm lint` and `pnpm typecheck`. `pnpm typecheck` includes the docs site, which builds its workspace dependencies, such as `ui`, before it typechecks. To check only the docs site and its dependencies, run:

```sh
pnpm exec turbo typecheck --filter=@nyte-ai/web
```

The formatter skips `.md` files, so `pnpm format` doesn't check READMEs or agent instructions. For a Markdown-only edit, run `git diff --check`. Build or typecheck the site when you change MDX or site code.

`pnpm format:fix` formats the whole repository. To format only the files you edited, run `pnpm exec oxfmt <file> ...`. Keep unrelated changes as they are, and report failures outside your change.

## Commits and pull requests

Write commit messages as `type(scope): summary`, for example `fix(ai): preserve tool errors` or `docs: clarify repository instructions`. The scope names a package directory or a repository area. Leave it out for repository-wide changes. [AGENTS.md](AGENTS.md#branches-and-commits) has the full convention.

In the pull request, explain the problem, the resulting behavior and how you checked it. Include screenshots for visible UI changes when they help. Keep each change focused, and stage only its files or hunks.

## Vercel deployments

Run the Vercel CLI from the repository root. On a fresh checkout, link the existing projects:

```sh
vercel link --repo --scope interface-co
vercel
```

Select `nyte-app`, `nyte-labs` or `nyte-web` in the project picker. Don't link a single project at the repository root, because `.vercel/project.json` overrides the repository picker in `.vercel/repo.json`. Git pushes don't deploy these projects. Deploy them with the CLI.

| Vercel project | Root directory | Framework |
| --- | --- | --- |
| `nyte-app` | `apps/app` | Vite |
| `nyte-labs` | `packages/lab` | Vite |
| `nyte-web` | `apps/web` | TanStack Start |

All three projects read source files outside their root directory. Each needs the shared `CENTRAL_LICENSE_KEY` to install Central Icons. Without it, the deployment draws Lucide icons. `.vercelignore` excludes local artifacts, secrets and unrelated demos and keeps the shared workspace dependencies. Vercel detects pnpm and the workspace build graph.

To deploy one project without the picker, run:

```sh
vercel --project nyte-app --scope interface-co
```

Deployments are previews by default. Add `--prod` to update production. To inspect the upload contents without deploying, run:

```sh
vercel deploy --dry --project nyte-app --scope interface-co --json
```

Labs deploys as a static site, so the `/core` server routes that its dev server serves don't exist in a deployment.
