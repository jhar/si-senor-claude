# Sí Señor Claude

An adaptive quiz for learning to read Spanish. It runs on your own computer, works out what you already know, and uses your own Claude account to write new questions for you.

There are no lessons, levels to unlock or daily sets. There is always one next question.

![A wrong answer, with an explanation of every option in Spanish and English](docs/screenshot.png)

## Getting started

You need:

- [Node.js](https://nodejs.org) 24 or newer. There is nothing else to install.
- [Claude Code](https://code.claude.com/docs/en/overview), signed in, if you want new questions. The 109 starter questions, from A1 to C2, work without it.

```bash
git clone https://github.com/jhar/si-senor-claude.git
cd si-senor-claude
npm start
```

Then open <http://localhost:4400>. On a Mac you can double-click `Start Spanish.command` instead.

To let Claude write new questions, sign in once in a terminal. This is separate from signing in to the Claude desktop app.

```bash
claude auth login
```

## Using it

Pick an answer, read why each option is right or wrong, and go on to the next question. The first 9 to 15 questions jump around in difficulty to find your level.

| Key | Action |
| --- | --- |
| `1` to `4` | Choose an answer |
| `0` | I don't know |
| `Enter` | Next question |
| `L` | Listen to the sentence |
| `E` | Show the English, once it is hidden |

- **Be honest.** "I don't know" and "I guessed" help it find your level faster than a lucky answer does.
- **Hear a word.** Listen uses your computer's Spanish voice. The links beside it open SpanishDict and Forvo.
- **Report a mistake** if a question is wrong. It won't come back, and Claude is told what to avoid.
- **Steer it.** Under Progress you can see your levels, tell Claude what you want more or less of, change how much English you see, and turn question writing off.

## How it adapts

- **Your level.** Vocabulary, grammar and idioms are each tracked from A1 to C2. New questions sit just above your level in each.
- **What you know.** Something within your reach that you get right first time isn't asked again.
- **What you miss.** It comes back after a few other questions, then after 1, 4, 12 and 35 days, with a different sentence when there is one.
- **English fades.** It comes first for beginners, then sits under the Spanish, and is later hidden until you ask for it. If you ask often, it fades more slowly.
- **New questions.** When few are left near your level, Claude writes 10 more, aimed at your level and at what you missed. A second Claude call answers them without the key, and any it disputes are dropped.

## Your data and your Claude plan

Your answers, settings and new questions stay in the `data` folder, which Git ignores. The server only accepts connections from your own computer. To write questions, the app sends Claude your levels, your recent answers, any mistakes you reported and the note you wrote under Progress.

Writing uses your Claude plan. Automatic writing stops after 12 batches a day.

## Settings

Set these as environment variables, for example `PORT=5000 npm start`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4400` | Where the app is served |
| `SPANISH_DATA` | `data` | Folder for your answers and new questions |
| `SPANISH_MODEL` | `sonnet` | Claude model that writes the questions |
| `CLAUDE_BIN` | found automatically | Path to the `claude` command |

## The code

Plain Node and one web page, with no dependencies and no build step.

| Path | What it does |
| --- | --- |
| `server.js` | Serves the page and the API to this computer only |
| `lib/quiz.js` | The quiz: joins the parts below |
| `lib/engine.js` | Chooses questions, times reviews and fades the English |
| `lib/levels.js` | Estimates your level from your answers |
| `lib/bank.js` | Loads, checks and saves questions |
| `lib/writer.js`, `lib/claude.js` | Ask Claude for questions and check them |
| `lib/store.js` | Saves your answers in SQLite, with daily backups |
| `public/` | The interface |
| `questions/` | The starter questions |

```bash
npm test          # tests the engine, the questions and the running app
npm run simulate  # plays pretend learners to show how fast it finds their level
```

## License

[MIT](LICENSE)
