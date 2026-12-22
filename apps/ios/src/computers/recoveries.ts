import { createMMKV } from "react-native-mmkv";
import { createRecoveryLog } from "./recovery-log.ts";

const KEY = "recoveries";

const store = createMMKV({ id: "nyte.recoveries" });

export const recoveries = createRecoveryLog({
  read: () => store.getString(KEY),
  write: (text) => store.set(KEY, text),
});
