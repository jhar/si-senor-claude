// Plays pretend learners through the real engine and starter questions, and
// reports how fast it finds their level.
// Usage: node tools/simulate.js [runs per learner]

const { STRANDS, pKnow } = require('../lib/levels');
const engine = require('../lib/engine');
const bank = require('../lib/bank');
const { STARTER } = require('../lib/quiz');

const RUNS = Number(process.argv[2]) || 40;
const ANSWERS = 30;
const CHECKPOINTS = [10, 15, 20, 30];
const START = Date.UTC(2026, 0, 1);
const { questions } = bank.load(STARTER);

// True level in each strand, and how often they guess instead of saying "I don't know".
const LEARNERS = {
  beginner: { vocab: 6, grammar: 5, idiom: 4, guesses: 0.4 },
  'lower B1, weak idioms': { vocab: 38, grammar: 36, idiom: 22, guesses: 0.4 },
  'B2 reader, weak grammar': { vocab: 62, grammar: 45, idiom: 50, guesses: 0.4 },
  advanced: { vocab: 82, grammar: 80, idiom: 74, guesses: 0.4 },
  'knows nothing, always guesses': { vocab: 2, grammar: 2, idiom: 2, guesses: 1 },
};

const seeded = (seed) => () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;

/** One learner's first answers: the error at each checkpoint, when placed, and how many were too easy. */
function play(learner, rng) {
  const log = [];
  const errors = {};
  let placedAfter = ANSWERS;
  let fresh = 0;
  let tooEasy = 0;

  for (let i = 0; i < ANSWERS; i++) {
    const at = START + i * 25_000;
    const state = engine.replay(log);
    if (state.placed) placedAfter = Math.min(placedAfter, i);

    const { question, kind } = engine.pick(state, questions, at, rng);
    const { id, concept, label, strand, d } = question;
    const chance = pKnow(learner[strand], d);
    const knows = rng() < chance;
    const guesses = !knows && rng() < learner.guesses;
    const correct = knows || (guesses && rng() < 0.25);
    log.push({ qid: id, concept, label, strand, d, correct, dont_know: !knows && !guesses, at });

    if (kind === 'new') {
      fresh++;
      if (chance > 0.9) tooEasy++;
    }
    if (CHECKPOINTS.includes(i + 1)) {
      const { levels } = engine.replay(log);
      errors[i + 1] = mean(STRANDS.map((s) => Math.abs(levels[s].level - learner[s])));
    }
  }
  return { errors, placedAfter, fresh, tooEasy };
}

const table = {};
for (const [name, learner] of Object.entries(LEARNERS)) {
  const runs = Array.from({ length: RUNS }, (_, i) => play(learner, seeded((i + 1) * 7919)));
  const total = (key) => runs.reduce((sum, run) => sum + run[key], 0);
  const row = {};
  for (const n of CHECKPOINTS) row[`error after ${n}`] = Number(mean(runs.map((r) => r.errors[n])).toFixed(1));
  row['placed after'] = Number((total('placedAfter') / RUNS).toFixed(1));
  row['too easy'] = `${Math.round((100 * total('tooEasy')) / (total('fresh') || 1))}%`;
  table[name] = row;
}
console.table(table);
console.log('Errors are points on the 0-100 scale. One CEFR band is about 17.');
