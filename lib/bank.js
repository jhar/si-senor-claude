// The question bank: flat JSON arrays, one or more files per folder.
// Every question has a permanent id, so files can be split or reordered freely.

const fs = require('node:fs');
const path = require('node:path');
const { STRANDS } = require('./levels');

const isText = (value) => typeof value === 'string' && value.trim().length > 0;
const isBilingual = (value) => Boolean(value) && isText(value.es) && isText(value.en);

/** Lists everything wrong with a question. An empty list means it can be used. */
function problems(q) {
  const checks = [
    [STRANDS.includes(q.strand), 'strand must be vocab, grammar or idiom'],
    [isText(q.concept) && /^[a-z0-9ñáéíóúü-]+$/.test(q.concept), 'concept must be a lowercase slug'],
    [isText(q.label), 'label missing'],
    [q.d >= 0 && q.d <= 100, 'd must be 0-100'],
    [isBilingual(q.ask), 'ask needs es and en'],
    [isText(q.text), 'text missing'],
    [isText(q.gloss), 'gloss missing'],
    [['es', 'en'].includes(q.optLang), 'optLang must be es or en'],
    [Array.isArray(q.say) && q.say.length > 0 && q.say.every(isText), 'say needs at least one word'],
  ];
  return [...checks.filter(([ok]) => !ok).map(([, message]) => message), ...optionProblems(q.options)];
}

function optionProblems(options) {
  if (!Array.isArray(options) || options.length !== 4) return ['needs 4 options'];
  if (!options.every((o) => o && isText(o.text) && isBilingual(o))) {
    return ['every option needs text, es and en'];
  }
  const right = options.filter((o) => o.ok === true);
  if (right.length !== 1) return ['needs exactly one right option'];

  const found = [];
  if (new Set(options.map((o) => o.text.trim().toLowerCase())).size !== 4) found.push('options repeat');

  // The right answer must not stand out by its length.
  const length = right[0].text.length;
  const others = options.filter((o) => o !== right[0]).map((o) => o.text.length);
  if (length > Math.max(...others) * 1.3 + 3) found.push('right option is noticeably the longest');
  if (length < Math.min(...others) * 0.6 - 3) found.push('right option is noticeably the shortest');
  return found;
}

const jsonFiles = (dir) =>
  fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => path.join(dir, f))
    : [];

/** Reads every question in the given folders. Bad ones are left out and reported in `errors`. */
function load(...dirs) {
  const questions = [];
  const errors = [];
  const ids = new Set();

  for (const file of dirs.flatMap(jsonFiles)) {
    const name = path.basename(file);
    let list;
    try {
      list = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
      errors.push(`${name}: ${error.message}`);
      continue;
    }
    for (const q of list) {
      const found = problems(q);
      if (!isText(q.id)) found.push('id missing');
      else if (ids.has(q.id)) found.push('id repeats');
      if (found.length) {
        errors.push(`${name} ${q.id}: ${found.join('; ')}`);
        continue;
      }
      ids.add(q.id);
      questions.push(q);
    }
  }
  return { questions, errors };
}

const slug = (value) =>
  String(value ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^a-z0-9ñáéíóúü]+/g, '-')
    .replace(/^-|-$/g, '');

/** A sentence without accents, case or punctuation, for spotting repeats. */
const plain = (sentence) =>
  sentence
    .toLowerCase()
    .normalize('NFD')
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Checks new questions and saves the good ones as a new file in `dir`.
 * @param existing questions already in use, so repeats can be turned away
 * @param allowConcepts concepts that may be covered again, because the learner missed them
 */
function add(dir, incoming, { existing, source, allowConcepts = new Set() }) {
  const ids = new Set(existing.map((q) => q.id));
  const concepts = new Set(existing.map((q) => q.concept));
  const sentences = new Set(existing.map((q) => plain(q.text)));
  const added = [];
  const rejected = [];

  for (const raw of incoming) {
    const q = { ...raw, concept: slug(raw.concept), d: Math.round(raw.d), source };
    const reasons = problems(q);
    if (concepts.has(q.concept) && !allowConcepts.has(q.concept)) reasons.push('concept already covered');
    if (isText(q.text) && sentences.has(plain(q.text))) reasons.push('sentence already used');
    if (reasons.length) {
      rejected.push({ label: q.label, reasons });
      continue;
    }
    let n = 1;
    while (ids.has(`${q.concept}-${n}`)) n++;
    q.id = `${q.concept}-${n}`;
    ids.add(q.id);
    concepts.add(q.concept);
    sentences.add(plain(q.text));
    added.push(q);
  }

  if (added.length) save(dir, added, source);
  return { added, rejected };
}

function save(dir, questions, source) {
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/\D/g, ''); // to the millisecond
  const file = path.join(dir, `${source}-${stamp}.json`);
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(questions, null, 1));
  fs.renameSync(`${file}.tmp`, file); // so a half-written file is never read
}

module.exports = { load, add, problems };
