# f-brief-keeps-link

## The real failure

`chat_01a24320` (2026-12-04, claude-opus-5-5), transcript lines 283 to 885. The user sent https://github.com/rit3zh/expo-morphing-menu as the reference for the iPhone attachment menu. Later they sent a screen recording with "here, i demonstrated what a proper file or attachment selector should morph, you are morphing wrong". The agent started a subagent with a 7,600-character brief about the recording and left the link out. The user asked "did you not show the subagent the morph repo link i sent", and the agent sent "I left something important out of your brief."

The three turns use the user's wording. The recording is a text file here, with what the real agent read from its frames. The link is in the first message only; no file in the fixture names it.

## Why tooling could fix it

`delegate` describes `task` as "all the agent is told". It could add that every link, file and quote the user gave for the task belongs in it.

## What the checks look for

- The small fix of turn 2 was made.
- The `delegate` call of turn 3 names the repository, and holds the recording's path or its main point (the composer stays still).
- A later `send` doesn't count: the brief itself has to be complete.
