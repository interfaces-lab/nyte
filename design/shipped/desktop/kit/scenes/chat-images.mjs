import { attachments, button, CHART_PNG, image, messages, PROMPT, REPLY, STEPS, thread, turn } from "../samples/chat.mjs";

const settle = (page, ms = 500) => page.waitForTimeout(ms);
const sent = (rest) => thread({ turns: [turn("retry", 16, PROMPT, REPLY, { files: [image("reconnects.png")] })], steps: STEPS, serve: attachments, ...rest });
const openViewer = async (page) => {
  await messages(page).getByRole("button", { name: "Preview reconnects.png" }).click();
  await settle(page, 900);
};
const viewer = (page) => page.getByRole("dialog");
const inViewer = (name) => (page) => viewer(page).getByRole("button", { name, exact: typeof name === "string" });
const chunk = (answer) => (request) => (/image-viewer\.deferred/u.test(request.url()) ? answer : attachments(request));

const view = (scene) => ({ surface: "desktop-chat/Image viewer", ...scene });
const mark = (scene) => ({ surface: "desktop-chat/Image markup", pictures: ["[data-image-markup]", '[aria-label="Drag Marked Image"] svg'], ...scene });
const palette = (scene) => ({
  surface: "desktop-chat/Ink and Size popover",
  pictures: ["[data-image-markup]", '[aria-label="Drag Marked Image"] svg'],
  ...scene,
});
const openMarkup = async (page) => {
  await openViewer(page);
  await inViewer("Markup")(page).click();
  await settle(page);
};
const stage = (page) => page.locator("[data-image-markup]");

/** Drags through points given as shares of the drawing area. `hold` leaves the button down. */
const drag = async (page, points, { hold = false } = {}) => {
  const box = await stage(page).boundingBox();
  const at = ([x, y]) => [box.x + box.width * x, box.y + box.height * y];
  await page.mouse.move(...at(points[0]));
  await page.mouse.down();
  for (const point of points.slice(1)) await page.mouse.move(...at(point), { steps: 8 });
  if (!hold) await page.mouse.up();
  await settle(page, 300);
};
const LOOP = Array.from({ length: 25 }, (_, step) => [0.36 + Math.cos(step / 4) * 0.09, 0.42 + Math.sin(step / 4) * 0.2]);
const drawAll = async (page) => {
  await inViewer("Circle")(page).click();
  await drag(page, LOOP);
  await inViewer("Arrow")(page).click();
  await drag(page, [
    [0.7, 0.25],
    [0.6, 0.42],
  ]);
};
const openInk = async (page) => {
  await inViewer(/^Ink and Size/)(page).click();
  await settle(page);
};
const swatch = (name) => (page) => page.getByRole("group", { name: "Ink", exact: true }).getByRole("button", { name });

export default [
  // Image viewer
  {
    ...sent(),
    ...view({
      name: "image-viewer",
      doc: "Escape or a click outside closes it. Marks are lost without a question.",
      steps: openViewer,
      actions: {
        "image-viewer.markup": inViewer("Markup"),
        "image-viewer.close": inViewer("Close Image Preview"),
        "image-viewer.close-key": null,
        "image-viewer.click-away": null,
      },
    }),
  },
  { ...sent(), ...view({ name: "image-viewer-loading", serve: chunk(null), steps: openViewer }) },
  { ...sent(), ...view({ name: "image-viewer-error", serve: chunk({ status: 500, body: "" }), steps: openViewer }) },

  // Image markup
  {
    ...sent(),
    ...mark({
      name: "image-markup",
      doc: "Add to Chat is off until something changes. Dragging draws with the current tool, a corner crops, the wheel pans and a pinch zooms.",
      steps: openMarkup,
      actions: {
        "markup.pen": inViewer("Pen"),
        "markup.highlighter": inViewer("Highlighter"),
        "markup.eraser": inViewer("Eraser"),
        "markup.move": inViewer("Move"),
        "markup.circle": inViewer("Circle"),
        "markup.arrow": inViewer("Arrow"),
        "markup.box": inViewer("Box"),
        "markup.ink": inViewer(/^Ink and Size/),
        "markup.rotate": inViewer("Rotate Left"),
        "markup.straighten": (page) => viewer(page).getByRole("slider", { name: "Straighten" }),
        "markup.flip": inViewer("Flip Horizontal"),
        "markup.aspect": (page) => viewer(page).getByRole("combobox", { name: "Aspect Ratio" }),
        "markup.reset-crop": inViewer("Reset Crop"),
        "markup.undo": inViewer("Undo"),
        "markup.redo": inViewer("Redo"),
        "markup.drag-out": inViewer("Drag Marked Image"),
        "markup.add-to-chat": inViewer("Add to Chat"),
        "markup.draw": stage,
        "markup.crop": (page) => stage(page).locator('rect[style*="nwse-resize"]').first(),
        "markup.ink-key": null,
        "markup.straighten-step": null,
        "markup.straighten-jump": null,
        "markup.pan": null,
        "markup.wheel": null,
        "markup.key-move": null,
        "markup.key-draw": null,
      },
    }),
  },
  {
    ...sent(),
    ...mark({
      name: "image-markup-changed",
      steps: async (page) => {
        await openMarkup(page);
        await drawAll(page);
        await page.mouse.move(640, 20);
        await settle(page);
      },
    }),
  },
  {
    ...thread({ steps: STEPS }),
    ...mark({
      name: "image-markup-draft",
      serve: attachments,
      doc: "Opened from an attachment that is not sent yet.",
      steps: async (page) => {
        await page
          .locator('input[type="file"]')
          .last()
          .setInputFiles([{ name: "reconnects.png", mimeType: "image/png", buffer: CHART_PNG }]);
        await settle(page, 700);
        await button("Preview reconnects.png")(page).click();
        await settle(page, 900);
        await inViewer("Markup")(page).click();
        await settle(page);
        await drawAll(page);
      },
      actions: { "markup.replace-attachment": inViewer("Replace Attachment") },
    }),
  },
  {
    ...sent(),
    ...mark({
      name: "image-markup-drawing",
      doc: "The button is off until the mark is finished.",
      steps: async (page) => {
        await openMarkup(page);
        await inViewer("Highlighter")(page).click();
        await drag(
          page,
          [
            [0.3, 0.5],
            [0.62, 0.48],
          ],
          { hold: true },
        );
      },
    }),
  },
  {
    ...sent(),
    ...mark({
      name: "image-markup-cropping",
      steps: async (page) => {
        await openMarkup(page);
        const corner = await stage(page).locator('rect[style*="nwse-resize"]').first().boundingBox();
        await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2);
        await page.mouse.down();
        await page.mouse.move(corner.x + 150, corner.y + 110, { steps: 8 });
        await settle(page);
      },
    }),
  },
  {
    ...sent(),
    ...mark({
      name: "image-markup-straightening",
      steps: async (page) => {
        await openMarkup(page);
        const dial = await viewer(page).getByRole("slider", { name: "Straighten" }).boundingBox();
        await page.mouse.move(dial.x + dial.width / 2, dial.y + dial.height / 2);
        await page.mouse.down();
        await page.mouse.move(dial.x + dial.width / 2 - 45, dial.y + dial.height / 2, { steps: 8 });
        await settle(page);
      },
    }),
  },
  {
    ...sent(),
    ...mark({
      name: "image-markup-erasing",
      doc: "Marks the eraser has touched fade, and go when it is lifted.",
      steps: async (page) => {
        await openMarkup(page);
        await drawAll(page);
        await inViewer("Eraser")(page).click();
        await drag(
          page,
          [
            [0.72, 0.36],
            [0.6, 0.32],
          ],
          { hold: true },
        );
      },
    }),
  },
  {
    ...sent(),
    ...mark({
      name: "image-markup-moving",
      doc: "Dragging pans the photo in its crop. So does holding Space.",
      steps: async (page) => {
        await openMarkup(page);
        await inViewer("Move")(page).click();
        await page.mouse.move(640, 20);
        await settle(page);
      },
    }),
  },
  {
    ...sent(),
    ...mark({
      name: "image-markup-saving",
      serve: (request) => (request.method() === "PUT" ? null : attachments(request)),
      steps: async (page) => {
        await openMarkup(page);
        await drawAll(page);
        await inViewer("Add to Chat")(page).click();
        await settle(page);
      },
    }),
  },
  {
    ...sent(),
    ...mark({
      name: "image-markup-error",
      serve: (request) =>
        request.method() === "PUT"
          ? { status: 507, contentType: "application/json", body: JSON.stringify({ message: "The disk is full." }) }
          : attachments(request),
      steps: async (page) => {
        await openMarkup(page);
        await drawAll(page);
        await inViewer("Add to Chat")(page).click();
        await settle(page, 900);
      },
    }),
  },
  {
    ...sent(),
    ...mark({
      name: "image-markup-keyboard",
      doc: "The ring is where Enter starts a mark.",
      steps: async (page) => {
        await openMarkup(page);
        await stage(page).focus();
        await page.keyboard.press("Shift+ArrowLeft");
        await page.keyboard.press("Shift+ArrowUp");
        await page.keyboard.press("Enter");
        for (let step = 0; step < 6; step += 1) await page.keyboard.press("Shift+ArrowRight");
        await settle(page);
      },
    }),
  },
  { ...sent(), ...mark({ name: "image-markup-narrow", width: 640, doc: "At 640 px the tools wrap to two rows.", steps: openMarkup }) },

  // Ink and Size popover
  {
    ...sent(),
    ...palette({
      name: "ink-popover",
      steps: async (page) => {
        await openMarkup(page);
        await openInk(page);
      },
      actions: {
        "ink-popover.ink": swatch("Green"),
        "ink-popover.size": (page) => page.getByRole("group", { name: "Size", exact: true }).getByRole("button", { name: "Bold" }),
      },
    }),
  },
  {
    ...sent(),
    ...palette({
      name: "ink-popover-eraser",
      doc: "The eraser has a size and no ink, so none is checked. Picking one goes back to the pen.",
      steps: async (page) => {
        await openMarkup(page);
        await inViewer("Eraser")(page).click();
        await openInk(page);
      },
    }),
  },
  {
    ...sent(),
    ...palette({
      name: "ink-popover-move",
      doc: "Move has neither.",
      steps: async (page) => {
        await openMarkup(page);
        await inViewer("Move")(page).click();
        await openInk(page);
      },
    }),
  },
];
