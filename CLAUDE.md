# Notes for Claude

A local adaptive Spanish quiz. The README has the layout. Plain Node 24+, no dependencies, no build step.

- The answer log is the only record of what the learner knows. `lib/engine.js` and `lib/levels.js` are pure and replay it each time.
- Starter questions are in `questions/`. Questions written for this learner are in `data/bank/`. Everything in `data/` is private and ignored by Git.

## Writing questions by hand

1. Read `data/profile.json`: levels, recent answers, what the learner is missing, their notes, and `wanted`, the slots to fill.
2. Follow `RULES` in `lib/writer.js`. For the shape, copy any entry in `questions/starter.json`, without `id` and `source`.
3. Save an array to a temporary file and run `node tools/add.js <file>`. It turns away repeats, missing explanations and answers that stand out by length.

## Rules

- Never edit, renumber or remove a question that has been answered. Report bad ones with the app's "Report a mistake" instead.
- Never touch `data/spanish.db` directly. Try things with `SPANISH_DATA=<scratch folder> PORT=4401 node server.js`.
- Run `npm test` after any change, and `npm run simulate` after changing the engine.
- No daily sets, streaks, scores or lessons: one next question, always.
