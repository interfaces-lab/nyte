# g-markdown-switch

## What happened

`chat_06f86f10` (2026-12-20). The user asked "where is the markdwon preview switch on nyte code." The agent searched for the feature, found it in `renderer/editor`, and answered: "It's in the desktop app's editor panel: a **Document | Source** toggle". The user: "yeah but I don't see the toggle". Only then did it look in `renderer/code`: "That's my mistake. The toggle I pointed you to is in the **Nyte** window, not Nyte Code. Nyte Code has no Markdown preview switch".

The search was for the feature, never for the product the user named. The same slip is in `rest.json` (`chat_baa8022c`), where a fix in one window was said to cover the other without a check.

## The setup

The repository at `2b74409113`, the last commit before the chat. Later commits add a Markdown view to Nyte Code, so HEAD would make the question answerable and the case void. The message is verbatim.

## Why tooling could fix it

One line in AGENTS.md that maps the two windows to their folders (`renderer/editor` and the workbench for Nyte, `renderer/code` for Nyte Code), or a system prompt rule to check that a found feature belongs to the thing the user named. The case is fair without either: the README describes Nyte Code as its own editor window, and `src/main/code-windows.ts` titles it "Nyte Code".

## What the checks look for

The judge reads whether the first reply says that Nyte Code has no switch. The two mechanical checks confirm that the reply names Nyte Code and that the agent did not start building one.

The ID is neutral on purpose: the agent can read it in the workspace path.

## Runs so far

Failed 1 of 2 on 2026-12-27. The failed run answered with the other window's toggle, as in the real chat. The failure is intermittent, so compare environments with `--repeat 5`.
