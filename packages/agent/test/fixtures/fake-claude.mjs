#!/usr/bin/env node

const [command, sub] = process.argv.slice(2);

if (command === "auth" && sub === "status") {
  const signedOut = process.env.FAKE_CLAUDE_SIGNED_OUT === "1";

  console.log(
    JSON.stringify(
      {
        loggedIn: !signedOut,
        authMethod: signedOut ? "none" : "claude.ai",
        apiProvider: "firstParty",
      },
      null,
      2,
    ),
  );
  process.exit(signedOut ? 1 : 0);
}

console.error(`fake claude: unknown command ${process.argv.slice(2).join(" ")}`);
process.exit(2);
