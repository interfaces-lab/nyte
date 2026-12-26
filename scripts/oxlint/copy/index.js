import curlyApostrophes from "./rules/curly-apostrophes.js";
import noDisabledCaption from "./rules/no-disabled-caption.js";
import plainPunctuation from "./rules/plain-punctuation.js";
import specificConfirmLabel from "./rules/specific-confirm-label.js";
import titleCaseControlLabel from "./rules/title-case-control-label.js";

export default {
  meta: { name: "nyte-copy" },
  rules: {
    "specific-confirm-label": specificConfirmLabel,
    "no-disabled-caption": noDisabledCaption,
    "title-case-control-label": titleCaseControlLabel,
    "plain-punctuation": plainPunctuation,
    "curly-apostrophes": curlyApostrophes,
  },
};
