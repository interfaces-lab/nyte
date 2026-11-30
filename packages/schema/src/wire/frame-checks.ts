import { compile } from "../schema.ts";
import {
  ErrorFrameType,
  EventFrameType,
  RefusedFrameType,
  ResultFrameType,
  TextFrameType,
  WelcomeFrameType,
} from "../socket.ts";
import { withJson } from "../json.ts";
import type { Json } from "../json.ts";
import { Type } from "typebox";

function checkOnly<V extends { readonly Check: unknown }>(validator: V): Pick<V, "Check"> {
  return validator;
}

export const welcomes = checkOnly(compile(WelcomeFrameType));

export const results = checkOnly(
  compile(Type.Object({ ...ResultFrameType.properties, output: Type.Unsafe<Json>({}) })),
);

export const refusals = checkOnly(compile(RefusedFrameType));

export const errors = checkOnly(compile(ErrorFrameType));

export const events = checkOnly(compile(EventFrameType));

export const texts = checkOnly(compile(withJson(TextFrameType)));
