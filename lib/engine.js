// The adaptive engine: what the learner knows, what to ask next, and what to write next.
//
// Everything here is a pure function of the answer log. State is recomputed from
// the log each time, so there are no stored scores that could drift out of step.

const { STRANDS, MIX, band, prior, summary, diffuse, observe } = require('./levels');

const DAY = 24 * 60 * 60 * 1000;

const CROSS = 0.3; // how much an answer in one strand says about the other two
const RETRY_WEIGHT = 0.4; // a new question on an idea already missed says less about the level
const STRETCH = 10; // this far above the level, one right answer might be luck
const TARGET = 2; // new questions aim just above the level: about half should teach something

const INTERVALS = [0, 1, 4, 12, 35, 100].map((days) => days * DAY); // wait before the next look, by box
const LAST_BOX = INTERVALS.length - 1;
const REVIEW_GAP = 4; // a missed idea waits for more than this many other answers

const PLACEMENT = { answers: 9, sd: 9.5 }; // the level counts as found after this many answers, this certain

/** "I don't know" and "I guessed" both mean the learner doesn't know it yet. */
function outcomeOf(answer) {
  if (answer.dont_know || answer.guessed) return 'unknown';
  return answer.correct ? 'right' : 'wrong';
}

const isPlaced = (count, levels) =>
  count >= PLACEMENT.answers && STRANDS.every((s) => levels[s].sd < PLACEMENT.sd);

/**
 * Rebuilds the learner's state from every answer so far, oldest first.
 * Each answer has: qid, concept, label, strand, d, correct, dont_know, guessed, at (ms).
 */
function replay(answers) {
  const grids = Object.fromEntries(STRANDS.map((s) => [s, prior()]));
  const concepts = {};
  const seen = {};

  answers.forEach((answer, index) => {
    const outcome = outcomeOf(answer);
    updateLevels(grids, answer, outcome, answerWeight(answer, concepts, seen));

    concepts[answer.concept] ||= newConcept(answer);
    const isStretch = () => answer.d > summary(grids[answer.strand]).level + STRETCH;
    updateConcept(concepts[answer.concept], answer, outcome, index, isStretch);
    seen[answer.qid] = { at: answer.at };
  });

  const levels = Object.fromEntries(STRANDS.map((s) => [s, summary(grids[s])]));
  const level = STRANDS.reduce((total, s) => total + MIX[s] * levels[s].level, 0);
  return {
    n: answers.length,
    answers,
    concepts,
    seen,
    levels,
    level,
    band: band(level),
    placed: isPlaced(answers.length, levels),
  };
}

function answerWeight(answer, concepts, seen) {
  if (seen[answer.qid]) return 0; // the same question again says nothing about the level
  return concepts[answer.concept]?.misses ? RETRY_WEIGHT : 1;
}

function updateLevels(grids, answer, outcome, weight) {
  if (!weight) return;
  for (const strand of STRANDS) {
    const own = strand === answer.strand;
    const grid = own ? diffuse(grids[strand]) : grids[strand];
    grids[strand] = observe(grid, answer.d, outcome, own ? weight : weight * CROSS);
  }
}

const newConcept = ({ concept, label, strand, d }) => ({
  concept,
  label,
  strand,
  d,
  box: 0,
  misses: 0,
  tries: 0,
  known: false,
  due: null,
});

function updateConcept(concept, answer, outcome, index, isStretch) {
  concept.tries++;
  concept.last = answer.at;
  concept.lastIndex = index;

  if (outcome !== 'right') {
    concept.misses++;
    concept.box = 0;
    concept.known = false;
  } else if (concept.misses) {
    concept.box = Math.min(concept.box + 1, LAST_BOX);
    if (concept.box === LAST_BOX) concept.known = true;
  } else if (concept.tries > 1 || !isStretch()) {
    concept.known = true; // right first time and within reach: settled, never asked again
  } else {
    concept.box = 2; // right first time but a stretch: look once more to rule out luck
  }
  concept.due = concept.known ? null : answer.at + INTERVALS[concept.box];
}

/**
 * Chooses the next question: something missed that is due, else something new,
 * else whatever is closest to due. Returns null only if the bank is empty.
 */
function pick(state, bank, now = Date.now(), rng = Math.random, { stage = 0 } = {}) {
  if (!bank.length) return null;
  const fresh = bank.filter((q) => !state.seen[q.id] && !state.concepts[q.concept]);
  const recent = new Set(state.answers.slice(-REVIEW_GAP).map((a) => a.concept));
  return (
    pickReview(state, bank, fresh, now, rng) ||
    pickNew(state, fresh, recent, rng, stage) ||
    pickLeftover(state, bank, recent)
  );
}

function pickReview(state, bank, fresh, now, rng) {
  if (!state.placed) return null;
  const due = Object.values(state.concepts)
    .filter((c) => !c.known && c.due <= now && state.n - c.lastIndex > REVIEW_GAP)
    .sort((a, b) => a.box - b.box || a.due - b.due);
  if (!due.length) return null;

  // Never two reviews in a row while there is new material, unless many are waiting.
  const last = state.answers.at(-1);
  const lastWasReview = state.answers.slice(0, -1).some((a) => a.concept === last.concept);
  if (lastWasReview && fresh.length && !(due.length > 6 && rng() < 0.5)) return null;

  for (const { concept } of due) {
    const questions = bank.filter((q) => q.concept === concept);
    if (questions.length) return { question: leastRecent(questions, state.seen), kind: 'review' };
  }
  return null;
}

function pickNew(state, fresh, recent, rng, stage) {
  if (!fresh.length) return null;
  const strand = pickStrand(state, fresh, rng);
  const target = state.levels[strand].level + (state.placed ? TARGET : 1);
  const jitter = state.placed ? 3 : 1;

  let best = null;
  for (const question of fresh) {
    if (question.strand !== strand || recent.has(question.concept)) continue;
    const cost = costOf(question, target, stage) + rng() * jitter;
    if (!best || cost < best.cost) best = { cost, question };
  }
  return best && { question: best.question, kind: state.placed ? 'new' : 'placement' };
}

/** How badly a question fits: too easy wastes time, while too hard still teaches. */
function costOf(question, target, stage) {
  const off = question.d - target;
  const cost = off < 0 ? -off * 1.4 : off;
  if (question.optLang !== 'en' || stage < 2) return cost;
  return cost + (stage >= 3 ? 12 : 5); // wean off English answers
}

function pickStrand(state, fresh, rng) {
  const strands = STRANDS.filter((s) => fresh.some((q) => q.strand === s));
  if (!state.placed) return strands.sort((a, b) => state.levels[b].sd - state.levels[a].sd)[0];

  return weighted(strands, rng, (strand) => {
    const { level } = state.levels[strand];
    const behind = Math.max(0, Math.min(1, (state.level - level) / 20));
    const stocked = fresh.some((q) => q.strand === strand && Math.abs(q.d - level - TARGET) < 10);
    // Ask more of a strand that trails, and less of one with nothing left near the level.
    return MIX[strand] * (1 + behind) * (stocked ? 1 : 0.15);
  });
}

function weighted(items, rng, weightOf) {
  const weights = items.map(weightOf);
  let left = rng() * weights.reduce((a, b) => a + b, 0);
  return items.find((_, i) => (left -= weights[i]) <= 0) ?? items.at(-1);
}

/** Nothing new is left: the unknown idea closest to due, else the question seen longest ago. */
function pickLeftover(state, bank, recent) {
  const waiting = Object.values(state.concepts)
    .filter((c) => !c.known && !recent.has(c.concept) && bank.some((q) => q.concept === c.concept))
    .sort((a, b) => a.due - b.due)[0];
  const pool = waiting ? bank.filter((q) => q.concept === waiting.concept) : bank;
  return { question: leastRecent(pool, state.seen), kind: 'review' };
}

const leastRecent = (questions, seen) =>
  [...questions].sort((a, b) => (seen[a.id]?.at || 0) - (seen[b.id]?.at || 0))[0];

/**
 * How much English to show:
 * 0 English first, 1 Spanish first with English under it, 2 English on request, 3 the same and
 * questions with English answers are avoided.
 * @param reveals whether the learner asked for the English on each recent answer that hid it
 */
function englishStage(state, { preference = 'auto', reveals = [] } = {}) {
  let stage = [27, 48, 66].filter((limit) => state.level >= limit).length;
  if (!state.placed) stage = Math.min(stage, 1);

  const recent = reveals.slice(-20);
  const asksOften = recent.length >= 10 && recent.filter(Boolean).length / recent.length > 0.5;
  if (stage >= 2 && asksOften) stage--;

  if (preference === 'more') stage--;
  if (preference === 'less') stage++;
  return Math.max(0, Math.min(3, stage));
}

/**
 * What Claude should write next: ideas that were missed and have no unseen question,
 * then new ones near each level. `urgent` says whether it is worth spending plan usage now.
 */
function shortage(state, bank, { batch = 10, stock = 7 } = {}) {
  const { concepts, seen, levels } = state;
  const missed = Object.values(concepts)
    .filter((c) => c.misses && !c.known && !bank.some((q) => q.concept === c.concept && !seen[q.id]))
    .sort((a, b) => b.misses - a.misses || b.last - a.last);

  const have = {};
  for (const strand of STRANDS) {
    const { level } = levels[strand];
    const inReach = (q) => q.strand === strand && q.d > level - 6 && q.d < level + 16;
    have[strand] = bank.filter((q) => inReach(q) && !seen[q.id] && !concepts[q.concept]).length;
  }
  const urgent =
    STRANDS.some((s) => stock - have[s] >= 5) || missed.filter((c) => c.box === 0).length >= 4;

  const slots = missed.slice(0, 4).map(({ strand, concept, label, d }) => ({
    why: 'missed',
    strand,
    concept,
    label,
    d: Math.round(d),
  }));

  // Fill the rest with whichever strand is shortest for its share, spread around its level.
  const planned = { vocab: 0, grammar: 0, idiom: 0 };
  const need = (s) => (have[s] + planned[s]) / MIX[s];
  while (slots.length < batch) {
    const strand = [...STRANDS].sort((a, b) => need(a) - need(b))[0];
    planned[strand]++;
    const d = levels[strand].level - 1 + ((planned[strand] * 5) % 14);
    slots.push({ why: 'new', strand, d: Math.round(Math.max(3, Math.min(97, d))) });
  }
  return { urgent, have, missed: missed.length, slots };
}

module.exports = { DAY, INTERVALS, outcomeOf, replay, pick, englishStage, shortage };
