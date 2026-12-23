const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../lib/engine');
const { questions, answerTo, questionOn } = require('./helpers');

const { DAY } = engine;
const START = Date.UTC(2026, 0, 1);
const middle = () => 0.5; // a predictable stand-in for Math.random

/** Answers questions until the level is found, for someone who knows everything below `level`. */
function placedLearner(level) {
  const log = [];
  let now = START;
  while (!engine.replay(log).placed) {
    now += 10_000;
    const { question } = engine.pick(engine.replay(log), questions, now, middle);
    log.push(answerTo(question, question.d < level, now));
  }
  return { log, now };
}

test('something known is never asked again', () => {
  const { log, now } = placedLearner(45);
  const known = Object.values(engine.replay(log).concepts).filter((c) => c.known).map((c) => c.concept);
  assert.ok(known.length > 0);
  for (let i = 1; i <= 40; i++) {
    const at = now + i * 20_000;
    const { question } = engine.pick(engine.replay(log), questions, at);
    assert.ok(!known.includes(question.concept), question.concept);
    log.push(answerTo(question, true, at));
  }
});

test('a miss comes back after a few other questions, then a day later', () => {
  const { log, now } = placedLearner(45);
  // Leave exactly one miss in the log.
  const { concepts } = engine.replay(log);
  for (const answer of log) if (!concepts[answer.concept].known) answer.correct = 1;
  let at = now + 10_000;
  const { question: missed } = engine.pick(engine.replay(log), questions, at, middle);
  log.push(answerTo(missed, false, at));

  let others = 0;
  for (; others < 12; others++) {
    at += 20_000;
    const { question } = engine.pick(engine.replay(log), questions, at, middle);
    if (question.concept === missed.concept) break;
    log.push(answerTo(question, true, at));
  }
  assert.ok(others >= 4 && others <= 8, `came back after ${others}`);

  log.push(answerTo(missed, true, at));
  const concept = engine.replay(log).concepts[missed.concept];
  assert.equal(concept.known, false);
  assert.equal(concept.due - at, DAY);
});

test('a guess does not count as knowing', () => {
  const question = questionOn('madrugar');
  const knew = engine.replay([answerTo(question, true, START)]);
  const guessed = engine.replay([answerTo(question, true, START, { guessed: 1 })]);
  assert.ok(knew.levels.vocab.level > guessed.levels.vocab.level);
  assert.equal(guessed.concepts.madrugar.known, false);
});

test('repeating a seen question does not move the level', () => {
  const question = questionOn('madrugar');
  const first = answerTo(question, false, START);
  const again = answerTo(question, true, START + DAY);
  assert.equal(engine.replay([first]).level, engine.replay([first, again]).level);
});

test('English fades with level, and eases back when the learner keeps asking for it', () => {
  const stage = (level, options) => engine.englishStage({ level, placed: true }, options);
  assert.deepEqual([10, 35, 55, 80].map((level) => stage(level)), [0, 1, 2, 3]);
  assert.equal(stage(55, { reveals: Array(20).fill(1) }), 1);
  assert.equal(stage(35, { preference: 'less' }), 2);
  assert.equal(stage(35, { preference: 'more' }), 0);
});

test('there is always a next question, even with every one answered', () => {
  const log = questions.map((q, i) => answerTo(q, true, START + i * 10_000));
  assert.ok(engine.pick(engine.replay(log), questions, START + 10 * DAY).question);
});

test('new questions are requested for missed ideas first', () => {
  const { log, now } = placedLearner(45);
  const { question } = engine.pick(engine.replay(log), questions, now, middle);
  log.push(answerTo(question, false, now + 1));
  const { slots } = engine.shortage(engine.replay(log), questions);
  assert.equal(slots.length, 10);
  assert.equal(slots[0].why, 'missed');
});
