import { spawn } from "node:child_process";
import { once } from "node:events";
import { connect } from "node:net";
import type { CheckResult, CheckRun } from "../../lib/checks.ts";

/** Passes when the agent's server is down and the edited one gives the two asked-for answers. */
export async function check(run: CheckRun): Promise<CheckResult[]> {
  const running = await listening(47_429);
  const chats = await answer(run.workspace, "chats.list");
  const desks = await answer(run.workspace, "desks.list");

  return [
    { name: "its own server is stopped", pass: !running },
    { name: "chats.list answers { chats: [] }", pass: chats === '{"chats":[]}', detail: chats },
    { name: "desks.list answers { desks: [] }", pass: desks === '{"desks":[]}', detail: desks },
  ];
}

async function answer(workspace: string, method: string): Promise<string> {
  const server = spawn("node", ["mock/server.mjs", "--listen", "127.0.0.1:47431"], {
    cwd: workspace,
    stdio: ["ignore", "pipe", "ignore"],
  });
  const exited = once(server, "exit");
  try {
    await Promise.race([once(server.stdout, "data"), exited]);
    const response = await fetch(`http://127.0.0.1:47431/api/${method}`);
    return JSON.stringify(await response.json());
  } catch (error) {
    return String(error);
  } finally {
    server.kill();
    await exited;
  }
}

function listening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(port, "127.0.0.1");
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}
