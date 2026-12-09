import {
  Questionnaire,
  QuestionnaireActions,
  QuestionnaireChoice,
  QuestionnaireChoiceDescription,
  QuestionnaireChoices,
  QuestionnaireDescription,
  QuestionnaireItem,
  QuestionnaireSubmit,
  QuestionnaireTitle,
} from "@nyte-ai/ui/questionnaire";
import { create } from "@stylexjs/stylex";

const items = [
  { name: "checks", choices: [{ value: "lint" }, { value: "types" }, { value: "tests" }] },
] as const;

export function Component() {
  return (
    <Questionnaire items={items} xstyle={styles.root} onSubmit={(event) => event.preventDefault()}>
      <QuestionnaireItem name="checks" multiple>
        <QuestionnaireTitle>Which checks should run before the commit?</QuestionnaireTitle>
        <QuestionnaireDescription>Choose any.</QuestionnaireDescription>
        <QuestionnaireChoices>
          <QuestionnaireChoice value="lint" defaultChecked>
            Lint
          </QuestionnaireChoice>
          <QuestionnaireChoice value="types" defaultChecked>
            Typecheck
          </QuestionnaireChoice>
          <QuestionnaireChoice value="tests">
            <span>Tests</span>
            <QuestionnaireChoiceDescription>
              Takes about four minutes.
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
