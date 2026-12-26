import { Type } from "typebox";
import type { Static } from "typebox";
import { Compile } from "typebox/compile";
import { DESIGN_PICK_CHARS } from "./browser-page.ts";
import { BROWSER_DESIGN_VIEW_KEYS } from "./browser-contract.ts";

const strict = <P extends Parameters<typeof Type.Object>[0]>(properties: P) =>
  Type.Object(properties, { additionalProperties: false });

const nonEmpty = Type.String({ minLength: 1 });

const screenSide = Type.Integer({ minimum: 200, maximum: 4000 });

const designOff = strict({ kind: Type.Literal("off") });

const designView = strict({
  kind: Type.Literal("view"),
  view: Type.Enum(Object.values(BROWSER_DESIGN_VIEW_KEYS)),
  shown: Type.Boolean(),
});

export const BROWSER_CALL_INPUTS = {
  open: Compile(
    strict({
      surface: nonEmpty,
      url: Type.String(),
      owner: Type.Optional(Type.Union([nonEmpty, Type.Null()])),
    }),
  ),
  navigate: Compile(
    strict({
      surface: nonEmpty,
      action: Type.Enum([
        "back",
        "forward",
        "reload",
        "hard-reload",
        "stop",
        "trust-certificate",
        "zoom-in",
        "zoom-out",
        "zoom-reset",
        "toggle-devtools",
      ]),
    }),
  ),
  menu: Compile(
    strict({
      surface: nonEmpty,
      bookmarksVisible: Type.Boolean(),
      historyVisible: Type.Boolean(),
      x: Type.Integer(),
      y: Type.Integer(),
      owner: Type.Union([nonEmpty, Type.Null()]),
    }),
  ),
  perform: Compile(
    strict({
      surface: nonEmpty,
      action: Type.Enum([
        "screenshot",
        "copy-url",
        "clear-history",
        "clear-cookies",
        "clear-cache",
      ]),
      owner: Type.Union([nonEmpty, Type.Null()]),
    }),
  ),
  close: Compile(strict({ surface: nonEmpty })),
  design: Compile(
    strict({
      surface: nonEmpty,
      change: Type.Union([strict({ kind: Type.Literal("on") }), designOff, designView]),
    }),
  ),
  share: Compile(strict({ surface: nonEmpty, shared: Type.Boolean() })),
  emulate: Compile(
    strict({
      surface: nonEmpty,
      emulation: strict({
        device: Type.Union([
          strict({ width: screenSide, height: screenSide, mobile: Type.Boolean() }),
          Type.Null(),
        ]),
        scheme: Type.Union([Type.Enum(["light", "dark"]), Type.Null()]),
      }),
    }),
  ),
  excerpt: Compile(strict({ surface: nonEmpty, part: Type.Enum(["page", "console"]) })),
  find: Compile(
    strict({
      surface: nonEmpty,
      text: Type.String({ maxLength: 1024 }),
      direction: Type.Enum(["next", "previous"]),
    }),
  ),
  download: Compile(strict({ surface: nonEmpty, url: nonEmpty })),
  cancelDownload: Compile(strict({ surface: nonEmpty, id: nonEmpty })),
  login: Compile(
    strict({
      surface: nonEmpty,
      credentials: Type.Optional(
        strict({
          username: Type.String({ maxLength: 1024 }),
          password: Type.String({ maxLength: 1024 }),
        }),
      ),
    }),
  ),
  history: Compile(strict({ owner: Type.Union([nonEmpty, Type.Null()]) })),
  forgetHistory: Compile(
    strict({ owner: Type.Union([nonEmpty, Type.Null()]), url: Type.String({ maxLength: 8192 }) }),
  ),
  shield: Compile(
    strict({
      surface: nonEmpty,
      change: Type.Union([
        strict({ kind: Type.Literal("everywhere"), block: Type.Boolean() }),
        strict({ kind: Type.Literal("host"), block: Type.Boolean() }),
      ]),
    }),
  ),
  attach: Compile(
    strict({
      surface: nonEmpty,
      webContentsId: Type.Integer({ minimum: 1 }),
      generation: Type.Integer({ minimum: 0 }),
    }),
  ),
};

const keyName = Type.String({ maxLength: 32 });

export const browserKey = Compile(
  strict({
    key: keyName,
    code: keyName,
    ctrlKey: Type.Boolean(),
    shiftKey: Type.Boolean(),
    altKey: Type.Boolean(),
    metaKey: Type.Boolean(),
    repeat: Type.Boolean(),
  }),
);

const pageBox = strict({
  x: Type.Number(),
  y: Type.Number(),
  width: Type.Number({ minimum: 0 }),
  height: Type.Number({ minimum: 0 }),
});

const designPageMessageType = Type.Union([
  designOff,
  designView,
  strict({
    kind: Type.Literal("pick"),
    id: Type.String({ minLength: 1, maxLength: 64 }),
    selector: Type.String({ minLength: 1, maxLength: DESIGN_PICK_CHARS.selector }),
    text: Type.String({ maxLength: DESIGN_PICK_CHARS.text }),
    region: Type.Optional(pageBox),
    crop: pageBox,
    box: pageBox,
  }),
]);

export type DesignPageMessage = Static<typeof designPageMessageType>;

export const designPageMessage = Compile(designPageMessageType);

export const browserShown = Compile(strict({ surface: nonEmpty, visible: Type.Boolean() }));
