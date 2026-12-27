# Nyte

November 2026. Technical decisions and current status live in [WHY.md](WHY.md).

Nyte is a local workspace where you and your coding agents share the same files, terminals, language servers, and chats across your desktop, terminal, web browser, and phone. Everything runs on your own machine, so you can work with any model and step away from your desk without moving your codebase to someone else's cloud.

## Why we're building it

Coding agents have gotten good, yet the way we run them still feels taped together. You kick off a task in a terminal tab, open the same file in your editor, and the two sides have no idea what the other is doing. The agent misses your unsaved edits, your editor only finds out what changed after the file hits disk, and the moment you leave your desk you either lose sight of the work or rely on a single vendor's cloud app to check in.

The industry's default answer is to move your workspace into a rented cloud sandbox. That makes it easy to reach from a phone, at the cost of turning your laptop back into a thin client billed by the hour behind another login.

Your laptop already has the files, the tools, and the speed. What it lacked was an easy way for your other devices to reach it, and Tailscale already solved that. What is still missing is a single background host on your machine that lets both your editor and your agents work in the same place.

## How Nyte works

Instead of each window keeping its own copy of your chats and files, one host on your machine holds the live workspace and every app you open connects to it.

1. **Your machine stays in charge.** Your code, chats, and credentials stay on hardware you control, rather than inside a browser tab or a vendor's cloud.
2. **Every screen sees the same conversation.** You can start a task in the terminal, close the desktop app, approve an action from your phone, and pick up right where you left off when you sit back down.
3. **Agents work inside your editor, not behind its back.** An agent edits the same open document you are typing in, unsaved changes included, and uses the same language servers, terminals, and git state. You see its edits live as a collaborator's changes and can undo them cleanly.

Putting everything in one place simplifies the ecosystem around it too. You can write an extension once and have it appear across desktop, web, terminal, and phone. External agents can connect to the same workspace over MCP and the Agent Client Protocol. Background agents can watch pull requests and CI while you do other things, and adding a second computer just means connecting your app to a second host.

## What we're aiming for

1. **Reliable basics on one machine.** Stopping a run terminates everything it started, errors explain what went wrong instead of disappearing, and messages survive crashes without runaway disk usage. We call this done when automated crash tests pass after killing the host mid-task.
2. **One shared workspace.** You, another window, and an agent can edit the same open file together inside a Code window that feels familiar to VS Code users. We call this done when the editor and the agent can no longer disagree about what is in a file.
3. **Light enough to leave running all day.** Software that starts at login needs to stay out of the way, so we will hold it to measured memory and disk budgets in automated tests.
4. **An open host.** Publish the protocol and extension API so anyone can build their own clients and extensions, and bring Nyte to Windows.
5. **Multiple machines.** Run hosts on a second Mac or a remote VM, each keeping its own state, and switch between them from the same client.

## Seven promises

Some of these are still broken today, and [WHY.md](WHY.md) tracks each one honestly. If we cannot keep a promise, we either fix it or remove it.

1. Once the host accepts your message, it does not lose it, even if the app crashes or the power cuts out.
2. If an action gets interrupted partway through, Nyte only reruns it when the tool explicitly allows retries. Otherwise it tells you the action was interrupted or that the outcome is uncertain, rather than quietly running it twice or guessing that it failed.
3. Pressing Stop goes through a single path, and when the app says a run has stopped, every process it spawned has exited.
4. When work cannot continue, Nyte tells you why instead of failing silently.
5. Every client shows what the host has saved and marks anything still local, like an unsent message or an unsaved edit.
6. You and your agents share one workspace: one live document per open file, including unsaved text, alongside one set of language servers, terminals, and git tools.
7. Apart from the prompts you send to your chosen model, your code, chats, and credentials stay on your machine, and you decide which devices and people can connect.

## What Nyte is not

- **A remote control for external agents.** You can run external agents inside Nyte, though with fewer guarantees than built-in ones, and we are explicit about the difference.
- **A library for building your own host.** We plan to open the protocol so you can build clients and extensions on top of Nyte, rather than shipping an embeddable framework.
- **A hosted cloud service.** There is no Nyte account and no relay server of ours sitting between your devices. You run the host on your own machine, or on a server you rent yourself.
- **An enterprise team server.** Each host belongs to one owner who can invite collaborators in, without org hierarchies, seats, or role matrices.
- **A VS Code fork.** We follow VS Code's conventions so the editor feels familiar, without adopting its codebase.

## How we make tradeoffs

1. Keeping our promises beats shipping a new feature.
2. The host owns shared state; the client owns the interface. If another device or an agent needs something, it belongs on the host.
3. One shared path beats two parallel ones. You and the agent should use the same tools.
4. Removing a layer beats adding one.
5. Reliability comes before simplicity, and simplicity comes before raw speed.
6. Measured numbers beat assumptions.

## Tell us what broke

If you use coding agents across your computer and your phone, whether in Nyte or another tool, we want to hear what went wrong, what got lost, or what ran twice. Those real-world failures decide what we fix first. We would also love to hear from anyone who has built server-ordered collaborative editing or cross-client extensions, and whether these seven promises are the right ones.

Open an issue or a pull request at [github.com/interfaces-lab/nyte](https://github.com/interfaces-lab/nyte).
