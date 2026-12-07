import {
  Questionnaire,
  QuestionnaireActions,
  QuestionnaireChoice,
  QuestionnaireChoiceDescription,
  QuestionnaireChoices,
  QuestionnaireItem,
  QuestionnaireSubmit,
  QuestionnaireTitle,
} from "@nyte-ai/ui/questionnaire";
import { create } from "@stylexjs/stylex";

const items = [{ name: "timing", choices: [{ value: "now" }, { value: "review" }] }] as const;

export function Component() {
  return (
    <Questionnaire items={items} xstyle={styles.root} onSubmit={(event) => event.preventDefault()}>
      <QuestionnaireItem name="timing">
        <QuestionnaireTitle>When should the migration run?</QuestionnaireTitle>
        <QuestionnaireChoices>
          <QuestionnaireChoice value="now" defaultChecked>
            <span>Now</span>
            <QuestionnaireChoiceDescription>
              Apply the schema update before continuing this turn.
            </QuestionnaireChoiceDescription>
          </QuestionnaireChoice>
          <QuestionnaireChoice value="review">
            <span>After review</span>
            <QuestionnaireChoiceDescription>
              Write the migration file and wait for approval.
            </QuestionnaireChoiceDescription>
          </QuestionnaireChoice>
        </QuestionnaireChoices>
      </QuestionnaireItem>
      <QuestionnaireActions>
        <QuestionnaireSubmit />
      </QuestionnaireActions>
    </Questionnaire>
  );
}

const styles = create({
  root: { width: 320 },
});
