import { setTimeout as pause } from "node:timers/promises";
import { readHolder } from "./client.mjs";

const WAIT_SECONDS = 60;

/** Runs `_use` with the phone, or fails when another run holds it for the whole wait. */
export async function onPhone(name, _use) {
  console.log(`Waiting for ${name}, which another run is using.`);
  await pause(WAIT_SECONDS * 1000);
  const { checkout, host, command, minutes } = readHolder(name);
  console.error(
    `${name} was busy for ${WAIT_SECONDS} s, so nothing was tested. ` +
      `Held for ${minutes} min by \`${command}\` in ${checkout} on ${host}. ` +
      "Don't run this again until it has ended.",
  );
  process.exit(75);
}
