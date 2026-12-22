import { createFileRoute } from "@tanstack/react-router";
import { RexStudyPage } from "~/components/rex-study/page";
import cardsCss from "~/components/rex-study/rex-study.cards.css?url";
import rexStudyCss from "~/components/rex-study/rex-study.css?url";
import driveCss from "~/components/rex-study/rex-study.drive.css?url";
import filmsCss from "~/components/rex-study/rex-study.films.css?url";
import heroCss from "~/components/rex-study/rex-study.hero.css?url";
import { pageHead } from "~/lib/seo";

const sheets = [rexStudyCss, heroCss, filmsCss, driveCss, cardsCss];

/** A study at `/rex-study`: the layout of superlogical.com/rex, rebuilt with Nyte's content. Search engines are told not to index it. */
export const Route = createFileRoute("/rex-study")({
  head: () => {
    const head = pageHead({ title: "Nyte" });
    return {
      meta: [...head.meta, { name: "robots", content: "noindex, nofollow" }],
      links: sheets.map((href) => ({ rel: "stylesheet", href })),
    };
  },
  component: RexStudyPage,
});
