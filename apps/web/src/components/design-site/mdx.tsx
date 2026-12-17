import type { MDXComponents } from "mdx/types";
import { Example, loadDemo } from "~/components/components/example";
import {
  FontFace,
  IntentSwatches,
  MotionScale,
  RadiusScale,
  Ramps,
  ShadowScale,
  SpaceScale,
  Swatches,
  TargetRows,
  TypeScale,
  TypeWeights,
} from "~/components/design/foundations";
import { TripFeedback, TripFigure, TripGallery, TripVideo } from "~/components/field-trips/figure";
import {
  LogoCutTone,
  LogoEdgeReading,
  LogoGrid,
  LogoOneInk,
  LogoScaling,
  LogoShadow,
} from "~/components/field-trips/logo";
import { mdxComponents } from "~/components/mdx";
import { pageContent } from "~/lib/content";
import type { DocPage } from "~/lib/docs";

/** The components design pages' MDX can use: every page's, plus demos, foundations and field trips. */
export const designMdxComponents = {
  ...mdxComponents,
  Example,
  FontFace,
  IntentSwatches,
  MotionScale,
  RadiusScale,
  Ramps,
  ShadowScale,
  SpaceScale,
  Swatches,
  TargetRows,
  TypeScale,
  TypeWeights,
  LogoCutTone,
  LogoEdgeReading,
  LogoGrid,
  LogoOneInk,
  LogoScaling,
  LogoShadow,
  TripFeedback,
  TripFigure,
  TripGallery,
  TripVideo,
} satisfies MDXComponents;

declare global {
  type MDXProvidedComponents = typeof designMdxComponents;
}

/** Loads a design page's content and the demos it shows, so the page renders without suspending. */
export async function preloadDesignPage(page: DocPage): Promise<void> {
  const { examples } = (await pageContent(page).load())._exports;

  if (Array.isArray(examples)) await Promise.all(examples.map(loadDemo));
}
