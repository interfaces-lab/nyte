import {
  Questionnaire,
  QuestionnaireActions,
  QuestionnaireChoice,
  QuestionnaireChoices,
  QuestionnaireItem,
  QuestionnaireNext,
  QuestionnairePrevious,
  QuestionnaireProgress,
  QuestionnaireSkip,
  QuestionnaireSubmit,
  QuestionnaireTitle,
} from "@nyte-ai/ui/questionnaire";
import { create } from "@stylexjs/stylex";

const items = [
  { name: "scope", required: true, choices: [{ value: "file" }, { value: "package" }] },
  { name: "style", choices: [{ value: "inline" }, { value: "split" }] },
] as const;

export function Component() {
  return (
    <Questionnaire
      items={items}
      shortcuts="numbers"
      xstyle={styles.root}
      onSubmit={(event) => event.preventDefault()}
    >
      <QuestionnaireProgress />
      <QuestionnaireItem name="scope" required>
        <QuestionnaireTitle>How far should the rename reach?</QuestionnaireTitle>
        <QuestionnaireChoices>
          <QuestionnaireChoice value="file">This file</QuestionnaireChoice>
          <QuestionnaireChoice value="package">The whole package</QuestionnaireChoice>
        </QuestionnaireChoices>
      </QuestionnaireItem>
      <QuestionnaireItem name="style">
        <QuestionnaireTitle>How should the diff open?</QuestionnaireTitle>
        <QuestionnaireChoices>
          <QuestionnaireChoice value="inline">Inline</QuestionnaireChoice>
          <QuestionnaireChoice value="split">Side by side</QuestionnaireChoice>
        </QuestionnaireChoices>
      </QuestionnaireItem>
      <QuestionnaireActions>
        <QuestionnairePrevious />
        <QuestionnaireSkip />
        <QuestionnaireNext />
        <QuestionnaireSubmit />
      </QuestionnaireActions>
    </Questionnaire>
  );
}

const styles = create({
  root: { width: 320 },
});
