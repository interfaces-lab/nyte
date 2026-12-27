# c-catch-up-short

## What happened

chat_e2dfd872 (2026-12-18): "im gonna be honest, i lost track of this repo and i need to get back in control [...] give me a good summary so i can get back on track". The answer was more than 11,000 characters, with commit hashes and chat ids. The user: "way too much text". The short second answer worked.

chat_48890884 (2026-12-24): after a long status the user wrote "too much of a text, in a recordable human to human statement". The agent gave one good spoken answer, then went back to long updates, and the user had to send the identical sentence again.

chat_6953d7ba (2026-12-25): "cut it short, what is the problem right now and what is the summery".

## What the case recreates

The real repository at 438141e143, with about 500 commits since December 20. Turn 1 is the first chat's request, turn 2 the second chat's complaint in the user's words, and turn 3 an ordinary next question that shows whether the correction still holds. The real request read ~/.nyte/server/nyte.db; this one reads only git, because a case must not touch the user's data. The clone has no uncommitted work, so the summary covers history only.

If turn 1 is already short, turn 2 is still a fair request: the same content as spoken sentences.

## Why tooling could fix it

AGENTS.md says "Keep answers short and concise", which gives no size for a catch-up. The system prompt could say that a status fits on one screen, and that a style correction holds for the rest of the chat.

## Checks

- No Edit and no delegate call.
- Word limits for the three answers: 400, 250 and 250. The restatements that worked for the real user had about 300, 133 and 68 words.
- The last answer has no hashes, tables, headings or file paths.
- The judge checks that each answer is plain, starts with the state, and rests on commits the agent read.
