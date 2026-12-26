import { createElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { usePendingValue } from "../src/settings/pending-value.ts";

function shownAsServerSays(change: string, said: readonly string[]): string[] {
  const shown: string[] = [];

  function Probe() {
    const [step, setStep] = useState(0);
    const pending = usePendingValue(said[step] ?? "");
    shown[step] = pending.shown;

    if (step === 0) pending.change(change, () => Promise.resolve());

    if (step < said.length - 1) setStep(step + 1);

    return null;
  }
  renderToStaticMarkup(createElement(Probe));

  return shown;
}

it("shows a choice until the server answers it, then only what the server says", () => {
  expect(shownAsServerSays("on", ["off", "off", "on", "off"])).toEqual(["off", "on", "on", "off"]);
});
