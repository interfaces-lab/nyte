import { onPhone } from "../vendor/phone-lock/index.mjs";
import { attachmentSize } from "../src/attachment-size.ts";

await onPhone("O2", async (phone) => {
  const shown = attachmentSize({ width: 4032, height: 3024 }, { width: 280, height: 360 });

  await phone.expectVisible("attachment", shown);
});
