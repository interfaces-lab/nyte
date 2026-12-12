import { Redirect } from "expo-router";
import { INBOX_TAB_PATHS } from "../../../inbox/inbox-show.ts";

export default function Active() {
  return <Redirect href={INBOX_TAB_PATHS.active} />;
}
