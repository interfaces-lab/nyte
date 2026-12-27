# Why Nyte is built this way

The vision is in [MANIFESTO.md](MANIFESTO.md). This file holds the technical decisions.

- One server per machine owns chats, files, terminals and language servers. Clients are views.
- The server writes to one SQLite database. A write is answered once it is saved.
- Providers are data. The worker that talks to them is a separate process, so a crash there never takes a chat down.
