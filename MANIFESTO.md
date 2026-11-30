# Nyte

Version 01, November 2026. The technical architecture and engineering guarantees live in [WHY.md](WHY.md).

The current thing about agents is that orchestration is a solved problem in production apps, and to go over it again isn't efficient. However, remote connectivity and, more importantly, a standard or portable agentic system remain unsolved. Systems across different distros and different providers host their own systems with parts that are ultimately glued together. We tried to solve this with the AI SDK, but the demand of agentic systems grew out of simple API calls and React components.

The popular answer is to move the work to the cloud so any device can reach it. Then you have to customize your workflow around it, instead of making your own workflow. I think the work belongs on your machine. It is to me that local development somehow is still more satisfying. I don't want a hosted service porting my website that I have to edit and deploy to see, but rather just port forward to my other machines, and Tailscale fixed reach. What's missing is a server that allows you to connect and reach into the interface.

## What we're building

Nyte separates the server from the screen. One open server runs on your machine, keeping your chats, tools, and live workspace in one place, while desktop, terminal, web, and phone connect to it as views.

1. **A portable server on your machine.** Runs locally with no Nyte account and no cloud server of ours between your devices. Your code, chats, and credentials stay on hardware you control, and you decide who connects.
2. **One workspace for you and the agent.** Your editor and your agents share the same open files, unsaved edits included, alongside the same language servers, terminals, and git. When an agent changes something, you see it live like a collaborator's edit and can undo it.
3. **Any client, any provider, one protocol.** Start in the terminal, continue on desktop, approve from your phone. Bring any model provider, plug in external agents over MCP and the Agent Client Protocol, and write extensions once so they work in every client.

## The plan

1. **Make one local server dependable.** Build a server solid and light enough to stay running on your machine all day.
2. **Unify the workspace.** Bring shared live editing and a Code window that feels familiar to VS Code users onto the same server as your agents.
3. **Open the server.** Publish the protocol and extension API so anyone can build clients, tools, and cross-client extensions, and ship Windows.
4. **Span multiple machines.** Run servers on a second Mac, a home machine, or a remote VM, and connect to all of them from one client.

## Tell us

If you're building or running coding agents across devices and machines, tell us where the glue breaks for you: remote access, co-editing with agents, cross-client extensions, or workflows that current tools force you to bend around.

Issues and pull requests go to [github.com/interfaces-lab/nyte](https://github.com/interfaces-lab/nyte).
