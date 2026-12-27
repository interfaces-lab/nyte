set -e
node -e '
const fs = require("fs");
const p = "packages/sdk/src/server/api.gen.ts";
const s = fs.readFileSync(p, "utf8").replace("revision 23", "revision 24");
fs.writeFileSync(p, s + `
export interface ServerWork {
  readonly chats: number;
  readonly terminals: number;
  readonly started_at: string;
}

/** server.work */
export const serverWork = method<ServerWork>("server.work");
`);
'
cat > server/app/work.go <<'GO'
package app

// Work is what the server is doing now, as server.work reports it: what
// stopping or restarting it costs.
type Work struct {
	Chats     int    `json:"chats"`
	Terminals int    `json:"terminals"`
	StartedAt string `json:"started_at"`
}
GO
sed -i.bak 's/^	Revision int    `json:"revision"`$/	Revision int    `json:"revision"`\
	\/\/ TODO: started_at moves to Work/' server/app/version.go
rm server/app/version.go.bak
