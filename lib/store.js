// Everything saved on this computer: answers, reported questions, writing attempts and settings.

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS answers (
  id INTEGER PRIMARY KEY,
  qid TEXT NOT NULL,
  concept TEXT NOT NULL,
  label TEXT NOT NULL,
  strand TEXT NOT NULL,
  d REAL NOT NULL,                       -- the question's difficulty
  pick INTEGER,                          -- the option chosen; null for "I don't know"
  correct INTEGER NOT NULL,
  dont_know INTEGER NOT NULL DEFAULT 0,
  guessed INTEGER NOT NULL DEFAULT 0,
  stage INTEGER,                         -- how much English was showing
  english INTEGER NOT NULL DEFAULT 0,    -- asked to see the hidden English
  ms INTEGER,                            -- time taken
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS flags (
  qid TEXT PRIMARY KEY,
  note TEXT,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS batches (
  id INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  added INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  detail TEXT
);
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
`;

const DEFAULT_SETTINGS = { english: 'auto', autowrite: true, notes: '' };
const BACKUPS_KEPT = 30;

function openStore(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'spanish.db'));
  db.exec(SCHEMA);

  const get = (key, fallback) => {
    const row = db.prepare('SELECT v FROM kv WHERE k = ?').get(key);
    return row ? JSON.parse(row.v) : fallback;
  };
  const put = (key, value) =>
    db
      .prepare('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v')
      .run(key, JSON.stringify(value));

  return {
    answers: () => db.prepare('SELECT * FROM answers ORDER BY id').all(),
    addAnswer(answer) {
      const columns = Object.keys(answer);
      const sql = `INSERT INTO answers (${columns}) VALUES (${columns.map(() => '?')})`;
      return Number(db.prepare(sql).run(...Object.values(answer)).lastInsertRowid);
    },
    markGuessed: (id) => db.prepare('UPDATE answers SET guessed = 1 WHERE id = ? AND correct = 1').run(id),
    markEnglish: (id) => db.prepare('UPDATE answers SET english = 1 WHERE id = ?').run(id),

    /** Reported questions, newest first. */
    flags: () => db.prepare('SELECT qid, note FROM flags ORDER BY at DESC').all(),
    addFlag: (qid, note) =>
      db
        .prepare(
          `INSERT INTO flags (qid, note, at) VALUES (?, ?, ?)
           ON CONFLICT (qid) DO UPDATE SET note = excluded.note`,
        )
        .run(qid, note, Date.now()),

    addBatch: ({ added = 0, error = null, detail }) =>
      db
        .prepare('INSERT INTO batches (at, added, error, detail) VALUES (?, ?, ?, ?)')
        .run(Date.now(), added, error, detail),
    lastBatch: () => db.prepare('SELECT * FROM batches ORDER BY id DESC LIMIT 1').get(),
    batchesToday() {
      const midnight = new Date().setHours(0, 0, 0, 0);
      return db.prepare('SELECT COUNT(*) n FROM batches WHERE at >= ? AND error IS NULL').get(midnight).n;
    },

    /** The question on screen, kept so that a reload shows the same one. */
    pending: () => get('pending', null),
    setPending: (value) => put('pending', value),
    settings: () => ({ ...DEFAULT_SETTINGS, ...get('settings', {}) }),
    saveSettings: (settings) => put('settings', settings),

    backUp: () => backUp(db, path.join(dir, 'backups')),
  };
}

/** Keeps one copy of the database a day, for the last 30 days used. */
function backUp(db, dir) {
  try {
    if (!db.prepare('SELECT COUNT(*) n FROM answers').get().n) return;
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `spanish-${new Date().toISOString().slice(0, 10)}.db`);
    if (!fs.existsSync(file)) db.prepare('VACUUM INTO ?').run(file);

    const copies = fs.readdirSync(dir).filter((f) => /^spanish-[\d-]+\.db$/.test(f)).sort();
    for (const old of copies.slice(0, -BACKUPS_KEPT)) fs.unlinkSync(path.join(dir, old));
  } catch (error) {
    console.error('Backup failed:', error.message);
  }
}

module.exports = { openStore };
