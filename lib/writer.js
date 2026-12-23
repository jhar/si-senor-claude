// Asks Claude for new questions aimed at what the learner needs next.
// Two passes: one call writes them, then a second call answers them without the key.

const { STRANDS, band } = require('./levels');
const { outcomeOf } = require('./engine');
const claude = require('./claude');

const string = { type: 'string' };
const number = { type: 'number' };
const list = (items, limits) => ({ type: 'array', items, ...limits });
const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties) });

const WRITE_SCHEMA = object({
  questions: list(
    object({
      strand: { enum: STRANDS },
      concept: string,
      label: string,
      d: number,
      ask: object({ es: string, en: string }),
      text: string,
      gloss: string,
      optLang: { enum: ['es', 'en'] },
      options: list(object({ text: string, ok: { type: 'boolean' }, es: string, en: string }), {
        minItems: 4,
        maxItems: 4,
      }),
      say: list(string),
    }),
  ),
});
const CHECK_SCHEMA = object({
  answers: list(object({ n: number, defensible: list(number), problem: string })),
});

const SYSTEM =
  'You write multiple-choice questions for one adult learning to read Spanish. ' +
  'English is their first language. You reply only with the requested JSON.';

const RULES = `Rules for every question
- It tests one thing: the concept in its slot. The goal is understanding written Spanish. Prefer reading for meaning; use fill-in-the-blank (___) mainly for grammar.
- "text" is one natural Spanish sentence, or a short exchange, that a native speaker would really write. Mark the tested word or phrase with **double asterisks** unless it is a blank. Don't let the sentence give the answer away, but do make it decidable from the sentence.
- Exactly one option is defensible. Check each wrong option: if a native speaker from any country could accept it, replace it.
- Wrong options are the mistakes this learner would really make: false friends, a near-synonym that doesn't fit, a wrong tense, a literal reading.
- All four options have similar length and style. The right one must not be the longest or most careful.
- Never mention option letters or positions: options are shuffled.
- Each option has its own explanation in "es" and "en". For the right one: why it is right. For a wrong one: what that option really means or when it would work. One or two short sentences each. The "es" text must be Spanish the learner can read at their level, and must stand without the "en".
- "gloss" is a natural English translation of the whole text with blanks filled.
- "ask" is the instruction, in both languages. "say" lists one to three words or phrases from the question worth hearing.
- "label" is the dictionary form or a short Spanish name of the grammar point. "concept" is a lowercase slug of it without accents.
- "d" is difficulty from 0 to 100: A1 0-17, A2 17-33, B1 33-50, B2 50-67, C1 67-83, C2 83-100. Rate it by how likely a learner of that level is to know it.
- Use general Latin American Spanish unless the word is regional; then name the country in parentheses in the text. Idioms and slang must be in real current use. Mark vulgar words as vulgar in the explanation.
- Don't use the vosotros form unless the slot is about it.`;

// By English stage: see englishStage in engine.js.
const OPTION_LANGUAGE = [
  'Use English options for most vocab and idiom questions (optLang "en").',
  'Use Spanish options for about half of vocab and idiom questions.',
  'Use Spanish options (short definitions or synonyms simpler than the tested word) in nearly all questions.',
  'Use Spanish options in every question.',
];

/** The full request for one batch: the rules, the learner, what is covered, and the slots to fill. */
function writeBrief(state, slots, bank, { stage, notes, flags }) {
  const levels = STRANDS.map((s) => {
    const { level } = state.levels[s];
    return `${s} ${Math.round(level)} (${band(level)})`;
  });
  const covered = [...new Set(bank.map((q) => q.label))];

  return [
    `${RULES}\n- ${OPTION_LANGUAGE[stage]} Fill-in-the-blank options are always Spanish.`,
    `The learner's level now: ${levels.join(', ')}.\nTheir latest answers, oldest first:\n${recentAnswers(state, bank)}`,
    notes && `What the learner asked for, in their own words:\n${notes}`,
    flags.length > 0 && `Questions they reported as bad. Avoid the same fault:\n${flags.map(describeFlag).join('\n')}`,
    `Concepts already covered. Don't repeat these or near-copies, except where a slot names one:\n${covered.join('; ')}`,
    `Write one question for each slot:\n${slots.map((slot, i) => `${i + 1}. ${describeSlot(slot, bank)}`).join('\n')}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

function recentAnswers(state, bank) {
  const byId = new Map(bank.map((q) => [q.id, q]));
  const describe = (answer) => {
    if (answer.dont_know) return "said they don't know";
    if (answer.guessed) return 'right, but guessed';
    if (outcomeOf(answer) === 'right') return 'right';
    return `wrong, picked "${byId.get(answer.qid)?.options[answer.pick]?.text}"`;
  };
  return state.answers
    .slice(-40)
    .map((a) => `- ${a.label} (${a.strand}, d${a.d}): ${describe(a)}`)
    .join('\n');
}

const describeFlag = ({ text, note }) => `- "${text}": ${note || 'no reason given'}`;

function describeSlot({ why, strand, d, concept, label }, bank) {
  const start = `${strand}, d about ${d}`;
  if (why === 'new') return `${start}, a new concept that is useful and common for this level`;
  const used = bank.filter((q) => q.concept === concept).map((q) => `"${q.text}"`);
  return (
    `${start}, concept "${concept}" (${label}). They missed this. ` +
    `Write a different sentence and angle from: ${used.join(' / ')}`
  );
}

function checkBrief(drafts) {
  const questions = drafts.map(({ question, options }, i) => {
    const numbered = options.map((o, k) => `  ${k + 1}) ${o.text}`);
    return `Question ${i + 1}. ${question.ask.es}\n${question.text}\n${numbered.join('\n')}`;
  });
  return (
    'Below are Spanish multiple-choice questions without their answer key. For each one, list in "defensible" ' +
    'the number of every option a careful native speaker could accept as correct (usually exactly one). ' +
    'In "problem", note any error in the Spanish, unnatural wording or invented expression, or leave it empty.\n\n' +
    questions.join('\n\n')
  );
}

/** Why the blind check turned a draft down, or null if it agreed with the key. */
function objection({ options }, verdict) {
  if (!verdict) return 'not checked';
  if (verdict.problem?.trim()) return verdict.problem.trim();
  const right = options.findIndex((o) => o.ok) + 1;
  if (verdict.defensible.length === 1 && verdict.defensible[0] === right) return null;
  return `the checker accepted options ${verdict.defensible.join(', ') || 'none'}`;
}

/** Writes one batch. Resolves to the good questions, and the dropped ones with reasons. */
async function write(state, slots, bank, context) {
  const brief = writeBrief(state, slots, bank, context);
  const { questions } = await claude.ask(brief, { system: SYSTEM, schema: WRITE_SCHEMA });
  const drafts = questions.map((question) => ({ question, options: shuffle(question.options) }));
  if (!drafts.length) throw new Error('Claude returned no questions.');

  const { answers } = await claude.ask(checkBrief(drafts), { system: SYSTEM, schema: CHECK_SCHEMA });
  const good = [];
  const dropped = [];
  drafts.forEach((draft, i) => {
    const reason = objection(draft, answers.find((a) => a.n === i + 1));
    if (reason) dropped.push({ label: draft.question.label, reasons: [reason] });
    else good.push(draft.question);
  });
  return { good, dropped };
}

/** A shuffled copy. */
function shuffle(items) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

module.exports = { write, shuffle, writeBrief };
