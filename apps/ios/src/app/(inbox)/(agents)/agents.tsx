import { Redirect } from "expo-router";
import { INBOX_TAB_PATHS } from "../../../inbox/inbox-show.ts";

export default function Agents() {
  return <Redirect href={INBOX_TAB_PATHS.all} />;
}
