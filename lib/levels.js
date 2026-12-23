// Estimates how well the learner knows each strand of Spanish.
//
// Questions and learners share one 0-100 scale, about 17 points per CEFR band.
// Each strand keeps a probability for every point on that scale (a "grid"),
// which is updated after every answer.

const STRANDS = ['vocab', 'grammar', 'idiom'];

// How often each strand comes up once the level is known. Also its weight in the overall level.
const MIX = { vocab: 0.45, grammar: 0.33, idiom: 0.22 };

const SPREAD = 7; // how sharply "too easy" turns into "too hard"
const GUESS = 0.2; // chance of a lucky hit: a bit under 1/4, because "I don't know" is always offered
const DRIFT = 0.8; // lets the estimate keep moving as the learner improves
const PRIOR = { mean: 32, sd: 24 };

// Upper limit of each band.
const BANDS = [
  [17, 'A1'],
  [33, 'A2'],
  [50, 'B1'],
  [67, 'B2'],
  [83, 'C1'],
  [101, 'C2'],
];

const sum = (values) => values.reduce((a, b) => a + b, 0);

const band = (level) => BANDS.find(([limit]) => level < limit)[1];

/** Chance that a learner at `level` knows something of `difficulty`. */
const pKnow = (level, difficulty) => 1 / (1 + Math.exp(-(level - difficulty) / SPREAD));

function normalise(grid) {
  const total = sum(grid);
  return grid.map((p) => p / total);
}

/** The starting grid: a wide guess, centred on high A2. */
function prior() {
  const { mean, sd } = PRIOR;
  return normalise(Array.from({ length: 101 }, (_, x) => Math.exp(-((x - mean) ** 2) / (2 * sd ** 2))));
}

/** The grid's mean, and how uncertain it is. */
function summary(grid) {
  const level = sum(grid.map((p, x) => p * x));
  const sd = Math.sqrt(sum(grid.map((p, x) => p * (x - level) ** 2)));
  return { level, sd };
}

const KERNEL = [-3, -2, -1, 0, 1, 2, 3].map((k) => [k, Math.exp(-(k * k) / (2 * DRIFT * DRIFT))]);

/** Blurs the grid slightly, so old answers slowly lose their grip. */
function diffuse(grid) {
  const out = new Array(101).fill(0);
  grid.forEach((p, x) => {
    for (const [k, weight] of KERNEL) out[Math.max(0, Math.min(100, x + k))] += p * weight;
  });
  return normalise(out);
}

/**
 * Updates a grid with one answer.
 * @param outcome 'right', 'wrong' or 'unknown' ("I don't know", or right but guessed)
 * @param weight how much this answer counts, from 0 to 1
 */
function observe(grid, difficulty, outcome, weight) {
  return normalise(
    grid.map((p, level) => {
      const known = pKnow(level, difficulty);
      const likelihood = {
        right: known + (1 - known) * GUESS,
        wrong: (1 - known) * (1 - GUESS) + 0.02, // the small extras allow for slips
        unknown: 1 - known + 0.01,
      }[outcome];
      return p * likelihood ** weight;
    }),
  );
}

module.exports = { STRANDS, MIX, band, pKnow, prior, summary, diffuse, observe };
