// Runs the real server on a spare port, with an empty data folder and a stand-in for Claude.

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { questions, tempDir } = require('./helpers');

const PORT = 4419;
const URL_BASE = `http://localhost:${PORT}`;

async function startApp(t, claudeScript = 'process.exit(1)') {
  const dir = tempDir(t);
  const claude = path.join(dir, 'claude');
  fs.writeFileSync(claude, `#!${process.execPath}\n${claudeScript}`, { mode: 0o755 });
  const child = spawn(process.execPath, [path.join(__dirname, '../server.js')], {
    env: { ...process.env, PORT, SPANISH_DATA: path.join(dir, 'data'), CLAUDE_BIN: claude },
  });
  t.after(async () => {
    child.kill();
    await once(child, 'exit');
  });
  await once(child.stdout, 'data');
}

const get = async (name) => (await fetch(`${URL_BASE}/api/${name}`)).json();
const post = (name, body, headers = { Origin: URL_BASE }) =>
  fetch(`${URL_BASE}/api/${name}`, { method: 'POST', headers, body: JSON.stringify(body) });

test('a question can be answered once, and a reload shows the same one', async (t) => {
  await startApp(t);
  const { question } = await get('next');
  assert.equal(question.options.length, 4);
  assert.equal((await get('next')).question.qid, question.qid);
  assert.ok(!JSON.stringify(question).includes('"ok"'), 'the answer must not be sent with the question');

  const source = questions.find((q) => q.id === question.qid);
  const right = question.options.indexOf(source.options.find((o) => o.ok).text);
  const result = await (await post('answer', { qid: question.qid, pick: right, ms: 1500 })).json();
  assert.equal(result.correct, true);
  assert.equal(result.right, right);
  assert.equal(result.notes.length, 4);

  assert.equal((await post('answer', { qid: question.qid, pick: right })).status, 409);
  assert.equal((await get('progress')).n, 1);
});

test('a reported question is not asked again', async (t) => {
  await startApp(t);
  const { question } = await get('next');
  assert.equal((await post('flag', { qid: question.qid, note: 'typo' })).status, 200);
  assert.notEqual((await get('next')).question.qid, question.qid);
});

test('other websites cannot use the server', async (t) => {
  await startApp(t);
  assert.equal((await post('write', {}, {})).status, 403);
  assert.equal((await post('write', {}, { Origin: 'http://example.com' })).status, 403);
  const request = http.get({ port: PORT, host: '127.0.0.1', path: '/api/next', headers: { Host: 'example.com' } });
  const [response] = await once(request, 'response');
  response.resume();
  assert.equal(response.statusCode, 403);
});

test('files outside the public folder are not served', async (t) => {
  await startApp(t);
  assert.equal((await fetch(`${URL_BASE}/`)).status, 200);
  for (const name of ['..%2fserver.js', '%2e%2e/server.js', 'nothing.js']) {
    assert.equal((await fetch(`${URL_BASE}/${name}`)).status, 404, name);
  }
});

async function writeBatch() {
  await post('write', {});
  for (let i = 0; i < 100; i++) {
    const { writer } = await get('progress');
    if (!writer.writing) return writer;
    await sleep(50);
  }
  throw new Error('still writing');
}

test('a signed-out Claude is reported as such', async (t) => {
  await startApp(t, `console.log(JSON.stringify({ is_error: true, result: 'OAuth session expired' }))`);
  assert.equal((await writeBatch()).error, 'login');
});

test('questions the second check disputes are dropped', async (t) => {
  const { id, ...base } = questions[0];
  const drafts = ['uno', 'dos'].map((concept) => ({ ...base, concept, label: concept, text: `Frase ${concept}.` }));
  const rightText = base.options.find((o) => o.ok).text;
  // Writes two questions, then agrees with the first answer and disputes the second.
  await startApp(
    t,
    `const prompt = require('fs').readFileSync(0, 'utf8');
    const position = (block) => Number(block.match(/(\\d)\\) ${rightText}$/m)[1]);
    const check = () => prompt.split('Question ').slice(1).map((block, i) => ({
      n: i + 1, defensible: i ? [1, 2] : [position(block)], problem: '',
    }));
    const output = prompt.includes('Write one question for each slot')
      ? { questions: ${JSON.stringify(drafts)} }
      : { answers: check() };
    console.log(JSON.stringify({ structured_output: output }));`,
  );
  const writer = await writeBatch();
  assert.equal(writer.error, null);
  assert.equal(writer.last_added, 1);
});
