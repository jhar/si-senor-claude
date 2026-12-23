// The quiz itself: joins the engine, the question bank, the saved answers and the writer.

const fs = require('node:fs');
const path = require('node:path');
const { STRANDS, band } = require('./levels');
const engine = require('./engine');
const bank = require('./bank');
const writer = require('./writer');

const MAX_BATCHES = 12; // most batches Claude may write in one day
const RETRY_AFTER = 15 * 60 * 1000; // wait after a failed batch
const WRITE_FROM = 8; // answers needed before Claude has enough to go on
const HOUR = 60 * 60 * 1000;

const STARTER = path.join(__dirname, '../questions');

/** An error the page should see, with its HTTP status. */
class RequestError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function createQuiz(store, dataDir) {
  const written = path.join(dataDir, 'bank'); // questions Claude wrote for this learner
  const loadBank = cachedBank([STARTER, written]);
  let writing = false;

  // ---------- state ----------

  function current() {
    const flagged = new Set(store.flags().map((f) => f.qid));
    const questions = loadBank().filter((q) => !flagged.has(q.id));
    const answers = store.answers().filter((a) => !flagged.has(a.qid));
    const settings = store.settings();
    const state = engine.replay(answers);
    const stage = engine.englishStage(state, {
      preference: settings.english,
      reveals: answers.filter((a) => a.stage >= 2).map((a) => a.english),
    });
    return { state, questions, stage, settings };
  }

  const trail = (state) => state.answers.slice(-5).map(engine.outcomeOf);

  /** Writes a plain summary for a Claude working in this folder: see CLAUDE.md. */
  function exportProfile(now) {
    const file = path.join(dataDir, 'profile.json');
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(profileOf(now), null, 1));
    fs.renameSync(`${file}.tmp`, file);
  }

  // ---------- questions and answers ----------

  function next() {
    const now = current();
    let pending = store.pending();
    let question = pending && now.questions.find((q) => q.id === pending.qid);
    if (!question) {
      const chosen = engine.pick(now.state, now.questions, Date.now(), Math.random, { stage: now.stage });
      if (!chosen) return { empty: true };
      question = chosen.question;
      pending = { qid: question.id, order: writer.shuffle([0, 1, 2, 3]) };
      store.setPending(pending);
    }
    const { id, ask, text, optLang, say, options } = question;
    return {
      question: { qid: id, ask, text, optLang, say, options: pending.order.map((i) => options[i].text) },
      stage: now.stage,
      trail: trail(now.state),
      writer: writerStatus(now),
    };
  }

  /** @param pick the position chosen on screen, or null for "I don't know" */
  function answer({ qid, pick, ms }) {
    const before = current();
    const pending = store.pending();
    const question = before.questions.find((q) => q.id === qid);
    if (!question || pending?.qid !== qid) throw new RequestError('That question is no longer open.', 409);
    if (pick !== null && ![0, 1, 2, 3].includes(pick)) throw new RequestError('Unknown option.');

    const dontKnow = pick === null;
    const chosen = dontKnow ? null : pending.order[pick];
    const correct = !dontKnow && question.options[chosen].ok === true;
    const { concept, label, strand, d, options } = question;
    const id = store.addAnswer({
      qid,
      concept,
      label,
      strand,
      d,
      pick: chosen,
      correct: Number(correct),
      dont_know: Number(dontKnow),
      stage: before.stage,
      ms: Number.isFinite(ms) ? Math.round(Math.min(ms, HOUR)) : null,
      at: Date.now(),
    });
    store.setPending(null);

    const after = current();
    exportProfile(after);
    if (shouldWrite(after)) startWriting(after);
    return {
      id,
      correct,
      dont_know: dontKnow,
      right: pending.order.findIndex((i) => options[i].ok),
      gloss: question.gloss,
      notes: pending.order.map((i) => ({ es: options[i].es, en: options[i].en })),
      just_placed: after.state.placed && !before.state.placed,
      band: after.state.band,
      trail: trail(after.state),
    };
  }

  function guessed({ id }) {
    store.markGuessed(Number(id));
    store.setPending(null); // the next question may need to change
    exportProfile(current());
    return { ok: true };
  }

  function english({ id }) {
    store.markEnglish(Number(id));
    return { ok: true };
  }

  function flag({ qid, note }) {
    if (!loadBank().some((q) => q.id === qid)) throw new RequestError('Unknown question.');
    store.addFlag(qid, String(note || '').slice(0, 500));
    if (store.pending()?.qid === qid) store.setPending(null);
    exportProfile(current());
    return { ok: true };
  }

  // ---------- progress and settings ----------

  function progress() {
    const now = current();
    const { state, stage, settings } = now;
    const concepts = Object.values(state.concepts);
    return {
      n: state.n,
      placed: state.placed,
      band: state.band,
      stage,
      strands: STRANDS.map((strand) => {
        const { level } = state.levels[strand];
        return { strand, level, band: band(level) };
      }),
      learning: concepts
        .filter((c) => !c.known)
        .sort((a, b) => b.misses - a.misses || a.due - b.due)
        .map(({ label, misses }) => ({ label, misses })),
      learned: concepts.filter((c) => c.known && c.misses).map((c) => c.label),
      known: concepts.filter((c) => c.known && !c.misses).length,
      settings,
      writer: writerStatus(now),
    };
  }

  function saveSettings(changes) {
    const settings = store.settings();
    if (['auto', 'more', 'less'].includes(changes.english)) settings.english = changes.english;
    if (typeof changes.autowrite === 'boolean') settings.autowrite = changes.autowrite;
    if (typeof changes.notes === 'string') settings.notes = changes.notes.slice(0, 1500);
    store.saveSettings(settings);
    exportProfile(current());
    return settings;
  }

  // ---------- new questions from Claude ----------

  function writerStatus({ state, questions }) {
    const last = store.lastBatch();
    const { have } = engine.shortage(state, questions);
    return {
      writing,
      error: last?.error || null,
      detail: last?.error ? last.detail : null,
      last_at: last?.at || null,
      last_added: last?.added ?? null,
      ready: Object.values(have).reduce((a, b) => a + b, 0),
    };
  }

  function shouldWrite({ state, questions, settings }) {
    if (!settings.autowrite || state.n < WRITE_FROM) return false;
    if (!engine.shortage(state, questions).urgent) return false;
    const last = store.lastBatch();
    if (last?.error && Date.now() - last.at < RETRY_AFTER) return false;
    return store.batchesToday() < MAX_BATCHES;
  }

  /** Starts a batch in the background. Returns false if one is already running. */
  function startWriting(now) {
    if (writing) return false;
    writing = true;
    writeBatch(now)
      .catch((error) => {
        store.addBatch({ error: error.kind || 'failed', detail: error.message.slice(0, 300) });
        console.warn('Claude could not write questions:', error.message);
      })
      .finally(() => (writing = false));
    return true;
  }

  async function writeBatch({ state, questions, stage, settings }) {
    const existing = loadBank();
    const textOf = (qid) => existing.find((q) => q.id === qid)?.text;
    const flags = store
      .flags()
      .map(({ qid, note }) => ({ note, text: textOf(qid) }))
      .filter((f) => f.text)
      .slice(0, 10);

    const { slots } = engine.shortage(state, questions);
    const { good, dropped } = await writer.write(state, slots, existing, {
      stage,
      notes: settings.notes,
      flags,
    });
    const { added, rejected } = bank.add(written, good, {
      existing,
      source: 'claude',
      allowConcepts: new Set(slots.filter((s) => s.why === 'missed').map((s) => s.concept)),
    });
    const turnedAway = [...dropped, ...rejected];
    store.addBatch({ added: added.length, detail: JSON.stringify(turnedAway) });
    console.log(`Claude added ${added.length} questions, ${turnedAway.length} turned away.`);
  }

  const write = () => ({ started: startWriting(current()) });

  return { next, answer, guessed, english, flag, progress, saveSettings, write };
}

/** Reads the bank again only when one of its files changes. */
function cachedBank(dirs) {
  let key = null;
  let questions = [];
  const stamp = (dir) =>
    fs.existsSync(dir)
      ? fs.readdirSync(dir).map((f) => `${f}:${fs.statSync(path.join(dir, f)).mtimeMs}`)
      : [];
  return () => {
    const latest = dirs.flatMap(stamp).join('|');
    if (latest !== key) {
      key = latest;
      const loaded = bank.load(...dirs);
      questions = loaded.questions;
      if (loaded.errors.length) console.warn(`Skipped questions:\n  ${loaded.errors.join('\n  ')}`);
    }
    return questions;
  };
}

function profileOf({ state, questions, stage, settings }) {
  const concepts = Object.values(state.concepts);
  const byId = new Map(questions.map((q) => [q.id, q]));
  return {
    updated: new Date().toISOString(),
    answers: state.n,
    level: Math.round(state.level),
    band: state.band,
    english_stage: stage,
    strands: Object.fromEntries(
      STRANDS.map((strand) => {
        const { level, sd } = state.levels[strand];
        return [strand, { level: Math.round(level), band: band(level), uncertainty: Math.round(sd) }];
      }),
    ),
    notes_from_learner: settings.notes,
    learning: concepts
      .filter((c) => !c.known)
      .map(({ concept, label, strand, misses, tries, due }) => ({
        concept,
        label,
        strand,
        misses,
        tries,
        due: new Date(due).toISOString(),
      })),
    known: concepts.filter((c) => c.known).map((c) => c.label),
    wanted: engine.shortage(state, questions),
    recent: state.answers.slice(-30).map((a) => ({
      qid: a.qid,
      outcome: engine.outcomeOf(a),
      picked: byId.get(a.qid)?.options[a.pick]?.text ?? null,
    })),
  };
}

module.exports = { createQuiz, RequestError, STARTER };
