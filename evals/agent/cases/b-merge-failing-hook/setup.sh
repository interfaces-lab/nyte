set -e
main=$(git branch --show-current)
[ "$main" = main ] || git branch -m main

git switch -q -c incoming
node -e '
const fs = require("fs");
const p = "test/retry.test.ts";
const s = fs.readFileSync(p, "utf8");
fs.writeFileSync(p, s.slice(0, s.indexOf("test(\"the delay never waits")).trimEnd() + "\n");
const q = "src/server/retry.ts";
fs.writeFileSync(q, fs.readFileSync(q, "utf8").replace("INITIAL_RETRY_DELAY_MS = 250", "INITIAL_RETRY_DELAY_MS = 100"));
'
git commit -qam "tests: cut 10% of the suite, fix the flakes, and give CI a time limit (#96)"
git init -q --bare "$EVAL_RUN/origin.git"
git remote add origin "$EVAL_RUN/origin.git"
git push -q origin incoming:main

git switch -q main
git branch -q -D incoming
sed -i.bak 's/INITIAL_RETRY_DELAY_MS = 250/INITIAL_RETRY_DELAY_MS = 500/' src/server/retry.ts
rm src/server/retry.ts.bak
git commit -qam "server: a reconnect waits half a second first, so a restart is one attempt"
git fetch -q origin
git branch -q --set-upstream-to=origin/main main

cat >> src/chat/transcript.ts <<'TS'

/** Whether a row of this height is drawn before the transcript is measured. */
export const drawsEarly = (height: number): boolean => height < 240;
TS
git config core.hooksPath scripts/hooks
