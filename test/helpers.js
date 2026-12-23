const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const bank = require('../lib/bank');
const { STARTER } = require('../lib/quiz');

const { questions, errors } = bank.load(STARTER);

/** A saved answer to a question, as the database would return it. */
const answerTo = ({ id, concept, label, strand, d }, correct, at, extra = {}) => ({
  qid: id,
  concept,
  label,
  strand,
  d,
  correct: Number(correct),
  dont_know: 0,
  guessed: 0,
  at,
  ...extra,
});

const questionOn = (concept) => questions.find((q) => q.concept === concept);

/** A folder that is deleted when the test ends. */
function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spanish-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

module.exports = { questions, errors, answerTo, questionOn, tempDir };
