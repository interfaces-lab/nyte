import type { ComponentDoc } from "./doc.ts";

export const doc: ComponentDoc = {
  status: "internal",
  title: "Questionnaire",
  summary:
    "The form an agent shows when it asks the user a set of questions in Nyte's chat. A choice fills while it has keyboard focus. QuestionnaireTypedChoice is a choice that holds a text field for an answer in the user's own words, and QuestionnaireSteps is a segmented bar with a segment per question that jumps to it.",
};
