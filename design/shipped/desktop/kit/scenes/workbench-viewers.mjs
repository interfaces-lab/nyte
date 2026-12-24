// Files the editor shows without a text editor: images, video, PDFs, and those it can't show.
import { CHART, CLIP, fileTab, handbook, later, serveFiles, withBench } from "../samples/workbench.mjs";

const VIEWERS = "desktop-workbench/File viewers";
const PDF = "desktop-workbench/PDF viewer";

const IMAGE = "docs/images/reconnect.png";
const VIDEO = "docs/images/wake.webm";
const BOOK = "docs/handbook.pdf";
const button = (name) => (page) => page.locator("[data-editor-panel]").getByRole("button", { name, exact: true });
const content = (size, rest = {}) => ({ size, version: `${size}b`, ...rest });

/** Opens a file whose bytes come from the server's file address. */
const opened = (path, size, files, rest = {}) => {
  const scene = withBench({ tabs: [fileTab(path)], watch: { "files.follow": content(size) }, ...rest });
  return { ...scene, steps: async (page) => { await serveFiles(page, files); await scene.steps(page); await page.waitForTimeout(rest.settle ?? 500); } };
};
/** Opens a file that is not text the editor can hold. */
const refused = (path, answer) => withBench({ tabs: [fileTab(path)], streams: { "documents.open": { fails: "not a text file", code: "bad_request" } }, watch: { "files.follow": answer } });
const book = (options, rest) => opened(BOOK, 48_200, { [BOOK]: options === undefined ? undefined : handbook(options) }, rest);

/** The part of the app that reads PDFs can't be loaded. */
const noRuntime = (scene) => ({ ...scene, steps: async (page) => { await page.route("**/pdf.deferred-*.js", (route) => route.abort()); await scene.steps(page); } });

/** The network drops, and drops again before the viewer's second try plays. */
const dropVideo = (page) =>
  page.locator("video").evaluate((video) => {
    Object.defineProperty(video, "error", { value: { code: 2 } });
    video.dispatchEvent(new Event("error"));
    video.dispatchEvent(new Event("error"));
  });

export default [
  { ...opened(IMAGE, 24_300, { [IMAGE]: CHART }), name: "file-viewer-image", surface: VIEWERS, actions: {} },
  { ...opened(IMAGE, 24_300, { [IMAGE]: "refused" }), name: "file-viewer-image-error", surface: VIEWERS, actions: { "viewer.retry-image": button("Retry") } },
  {
    ...opened(VIDEO, 1_204_000, { [VIDEO]: CLIP }, { settle: 2000 }),
    name: "file-viewer-video",
    surface: VIEWERS,
    doc: "Chromium draws the video controls.",
    pictures: ["video"],
    actions: { "viewer.video-controls": "video" },
  },
  { ...opened(VIDEO, 1_204_000, { [VIDEO]: CLIP }, { steps: dropVideo }), name: "file-viewer-video-error", surface: VIEWERS, actions: { "viewer.retry-video": button("Retry") } },
  { ...opened(VIDEO, 1_204_000, { [VIDEO]: Buffer.from("not a video") }), name: "file-viewer-video-unsupported", surface: VIEWERS, actions: {} },
  { ...refused("connect/pairing.bin", content(18_432)), name: "file-viewer-binary", surface: VIEWERS, actions: { "viewer.reveal": button("Reveal in Finder") } },
  { ...refused("test/reconnects.json", content(9_437_184, { limit: 5_242_880 })), name: "file-viewer-too-large", surface: VIEWERS, actions: {} },
  {
    ...book({}),
    name: "pdf-viewer",
    surface: PDF,
    actions: { "pdf.zoom-out": button("Zoom out"), "pdf.zoom-in": button("Zoom in"), "pdf.zoom-keys": null },
  },
  { ...book(undefined), name: "pdf-viewer-loading", surface: PDF, actions: {} },
  { ...book({ torn: true }, { steps: async (page) => { await page.waitForTimeout(400); await page.getByRole("img", { name: /^Page 2/u }).scrollIntoViewIfNeeded(); } }), name: "pdf-viewer-page-error", surface: PDF, actions: {} },
  { ...book({ locked: true }), name: "pdf-viewer-password", surface: PDF, actions: { "pdf.reveal": button("Reveal in Finder") } },
  { ...opened(BOOK, 48_200, { [BOOK]: Buffer.from("not a pdf") }), name: "pdf-viewer-error", surface: PDF, actions: { "pdf.reveal": button("Reveal in Finder") } },
  {
    ...book({}, { streams: { "files.follow": { events: [content(48_200), later(900, content(51_700))] } }, settle: 700, steps: async (page) => {
      await page.waitForTimeout(500);
      await page.unroute("**/api/files?*");
      await serveFiles(page, {});
    } }),
    name: "pdf-viewer-reopening",
    surface: PDF,
    doc: "The file changed on disk, and its new version is on the way.",
    actions: {},
  },
  { ...noRuntime(book({})), name: "pdf-viewer-no-runtime", surface: PDF, actions: { "pdf.reveal": button("Reveal in Finder") } },
];
