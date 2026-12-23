const test = require('node:test');
const assert = require('node:assert/strict');
const bank = require('../lib/bank');
const { questions, errors, questionOn, tempDir } = require('./helpers');

const draft = (changes) => {
  const { id, ...question } = questionOn('madrugar');
  return { ...question, ...changes };
};
const add = (dir, incoming) => bank.add(dir, incoming, { existing: questions, source: 'test' });

test('every starter question is valid', () => {
  assert.deepEqual(errors, []);
  assert.ok(questions.length > 100);
});

test('length does not give the right answer away', () => {
  const longest = questions.filter(({ options }) => {
    const right = options.find((o) => o.ok);
    return options.every((o) => o === right || o.text.length < right.text.length);
  });
  assert.ok(longest.length / questions.length < 0.33, `${longest.length} of ${questions.length}`);
});

test('bad or repeated questions are turned away', (t) => {
  const dir = tempDir(t);
  const fresh = draft({ concept: 'trasnochar', text: 'Anoche **trasnoché** otra vez.' });
  const incomplete = draft({ concept: 'otra', text: 'Otra.', options: fresh.options.slice(1) });
  const { added, rejected } = add(dir, [draft(), fresh, incomplete]);
  assert.deepEqual(added.map((q) => q.id), ['trasnochar-1']);
  assert.equal(rejected.length, 2);
  assert.deepEqual(bank.load(dir), { questions: added, errors: [] });
});

test('untidy concept names are cleaned up, not turned away', (t) => {
  const { added } = add(tempDir(t), [draft({ concept: 'Acabar de + infinitivo ', text: 'Acabo de **llegar**.' })]);
  assert.equal(added[0].concept, 'acabar-de-infinitivo');
});
