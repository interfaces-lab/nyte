import { addAccount, readAccounts, selectAccount } from "./store.ts";

const [command, provider = "", ...rest] = process.argv.slice(2);

switch (command) {
  case "accounts": {
    const { active, accounts } = readAccounts(provider);
    for (const { id, label } of accounts)
      console.log(`${id === active ? "*" : " "} ${id}  ${label}`);
    break;
  }
  case "select":
    selectAccount(provider, rest[0] ?? "");
    break;
  case "add":
    console.log(addAccount(provider, rest[0] ?? "", rest[1] ?? ""));
    break;
  default:
    console.log(
      "Usage: nyte accounts <provider> | select <provider> <account> | add <provider> <label> <key>",
    );
}
