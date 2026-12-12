import { Type } from "typebox";
import type { Static } from "typebox";
import { Compile } from "typebox/compile";
import { DESIGN_PICK_CHARS } from "./browser-page.ts";
import { BROWSER_DESIGN_VIEW_KEYS } from "./browser-contract.ts";

const strict = <P extends Parameters<typeof Type.Object>[0]>(properties: P) =>
  Type.Object(properties, { additionalProperties: false });

const nonEmpty = Type.String({ minLength: 1 });

const designOff = strict({ kind: Type.Literal("off") });

const designView = strict({
  kind: Type.Literal("view"),
  view: Type.Enum(Object.values(BROWSER_DESIGN_VIEW_KEYS)),
  shown: Type.Boolean(),
});

export const BROWSER_CALL_INPUTS = {
  open: Compile(strict({ surface: nonEmpty, url: Type.String() })),
  navigate: Compile(
    strict({
      surface: nonEmpty,
      action: Type.Enum([
        "back",
        "forward",
        "reload",
        "hard-reload",
        "stop",
        "zoom-in",
        "zoom-out",
        "zoom-reset",
        "toggle-devtools",
      ]),
    }),
  ),
  close: Compile(strict({ surface: nonEmpty })),
  design: Compile(
    strict({
      surface: nonEmpty,
      change: Type.Union([strict({ kind: Type.Literal("on") }), designOff, designView]),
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
  }),
]);

export type DesignPageMessage = Static<typeof designPageMessageType>;

export const designPageMessage = Compile(designPageMessageType);

export const browserShown = Compile(strict({ surface: nonEmpty, visible: Type.Boolean() }));

export const browserFocus = Compile(strict({ surface: nonEmpty, focused: Type.Boolean() }));
