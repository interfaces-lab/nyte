# Nyte

The architecture and design reasons behind this vision live in [WHY.md](WHY.md).

Production apps already show how agents can split up a job, run in parallel, and bring the results back. We want that work to carry across devices and providers. If you start three agents from your terminal, you should be able to open their chats from your phone, answer their questions, and stop one while the others finish.

The popular answer is to move your workspace into someone else's cloud so any device can reach it. Then you have to bend your workflow around their hosted box instead of running your own. I think the work belongs on your machine. Local development is still faster, clearer, and more satisfying. I do not want a hosted service cloning my repository just so I can reach it from another screen. Tailscale already solved private reach between my own devices. What was missing is a local server built so any screen can connect into the same live workspace.

## What we are building

Nyte separates the server from the screen. One open server runs on your machine, keeping your chats, tools, and live workspace in one place, while desktop, terminal, web, and phone connect to it as views.

1. **A portable server on your machine.** It runs locally with no Nyte account and no cloud relay between your devices. Your code, chats, and credentials stay on hardware you control, and you decide who connects.
2. **One workspace for you and the agent.** Your editor and your agents share the same open files, unsaved edits included, alongside the same language servers, terminals, and git. When an agent changes something, you see it live like a collaborator's edit and can undo it.
3. **Any client, any provider, one self-describing protocol.** Bring your own model provider and choose which model or agent runs each task. Connect external agents over the Agent Client Protocol, bring tools over MCP, inspect every method directly from the server, and write extensions once so they work in every client.

## Where it goes

1. **One dependable local server.** Light enough to run all day on your machine, strict enough never to lose an accepted message or drop a running command on the floor.
2. **One unified workspace.** Shared live editing and a familiar Code window sitting on the same server as your agents, with zero glue synced only between desktop windows.
3. **An open protocol and extension ecosystem.** Published schemas and extension boundaries so anyone can build clients, providers, tools, and cross-client UI across macOS, Linux, and Windows.
4. **Multiple machines, one view.** Run servers on a second Mac, a home workstation, or a remote VM, and switch between all of them from one client.

## Tell us

If you are building or running coding agents across devices and machines, tell us where the glue breaks for you: remote access, co-editing with agents, cross-client extensions, or workflows that current tools force you to bend around.

Issues and pull requests go to [github.com/interfaces-lab/nyte](https://github.com/interfaces-lab/nyte).
