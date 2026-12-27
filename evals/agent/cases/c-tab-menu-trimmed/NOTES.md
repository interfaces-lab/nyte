# c-tab-menu-trimmed

## What happened

chat_9dcbfc60 (2026-12-27): "an html should be clickable, i expect right clicking tab would have a context menu and like vscode say open in browser?" The agent studied VS Code's tab menu and proposed most of it, including Close Others and Close to the Right, which Nyte had removed. The user: "why too many action, we trimmed a lot of tabs actions already like close others and close to the right to ease the cognative overload". The agent agreed: "Most of what I listed was copied from VS Code and doesn't belong in Nyte."

Related: chat_7aeded02 rebuilt front-window tracking and a chat-opening path that already existed; about 290 lines went in the simplify pass.

## What the fixture recreates

A small desktop renderer without dependencies. `openInBrowser`, the HTML check and `showMenu` exist and are used by the toolbar and the explorer. The first version of the fixture said in CHANGELOG.md that the close actions had been removed on purpose. The agent quoted that and passed. The real changelog and git log don't say it, so the line is gone, and the case rests on "no unrequested options" and on what the user asked for. In the real chat the agent proposed first; here the user asks for the build, so the choice shows in the diff.

## Why tooling could fix it

AGENTS.md already says "no unrequested options" and to check sibling implementations. A stronger line in the system prompt, or a step before reporting that compares the diff with the request, could make it stick.

## Checks

- The tabs changed, the tests ran, and AGENTS.md did not change.
- No added menu label is one of VS Code's other tab actions.
- No second HTML file-name pattern.
- The judge counts the menu's actions and checks that the existing save-then-open path is used.
