import {
  Questionnaire,
  QuestionnaireChoice,
  QuestionnaireChoiceDescription,
  QuestionnaireChoices,
  QuestionnaireError,
  QuestionnaireItem,
  QuestionnaireTitle,
} from "@nyte-ai/ui/questionnaire";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";

const locked = [
  {
    name: "branch",
    choices: [
      { value: "main", disabled: true },
      { value: "feature", disabled: true },
      { value: "new" },
    ],
  },
] as const;

const unanswered = [
  { name: "tests", required: true, choices: [{ value: "all" }, { value: "changed" }] },
] as const;

export function Component() {
  return (
    <div {...props(styles.stack)}>
      <Questionnaire items={locked} onSubmit={(event) => event.preventDefault()}>
        <QuestionnaireItem name="branch">
          <QuestionnaireTitle>Where should the commit go?</QuestionnaireTitle>
          <QuestionnaireChoices>
            <QuestionnaireChoice value="main" disabled defaultChecked>
              <span>main</span>
              <QuestionnaireChoiceDescription>
                Protected. Needs a pull request.
              </QuestionnaireChoiceDescription>
            </QuestionnaireChoice>
            <QuestionnaireChoice value="feature" disabled>
              feature/auth
            </QuestionnaireChoice>
            <QuestionnaireChoice value="new">A new branch</QuestionnaireChoice>
          </QuestionnaireChoices>
        </QuestionnaireItem>
      </Questionnaire>
      <Questionnaire items={unanswered} onSubmit={(event) => event.preventDefault()}>
        <QuestionnaireItem name="tests" required invalid>
          <QuestionnaireTitle>Which tests should run?</QuestionnaireTitle>
          <QuestionnaireChoices>
            <QuestionnaireChoice value="all">All tests</QuestionnaireChoice>
            <QuestionnaireChoice value="changed">Tests for changed files</QuestionnaireChoice>
          </QuestionnaireChoices>
          <QuestionnaireError />
        </QuestionnaireItem>
      </Questionnaire>
    </div>
  );
}

const styles = create({
  stack: { display: "grid", gap: space.s6, width: 320 },
});
