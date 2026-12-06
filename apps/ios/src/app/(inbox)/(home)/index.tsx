import { Redirect, useLocalSearchParams } from "expo-router";
import { HomeScreen } from "../../../inbox/home-screen.tsx";
import { firstParam } from "../../../ui/route-params.ts";

/** The Home tab. `?active=1`, as Siri's Show Active Agents opens it, goes to the Active tab. */
export default function Home() {
  const active = firstParam(useLocalSearchParams().active);

  if (active === "1") return <Redirect href="/active" />;

  return <HomeScreen />;
}
