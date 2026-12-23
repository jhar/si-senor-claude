// The whole interface: one question at a time, and a progress page.

import { pronunciationLinks, speak } from './speech.js';

// Interface text, as [English, Spanish]. It turns Spanish at English stage 1.
const TEXT = {
  idk: ['I don’t know', 'No lo sé'],
  next: ['Next', 'Siguiente'],
  guessed: ['I guessed', 'Adiviné'],
  report: ['Report a mistake', 'Avisar de un error'],
  right: ['Right', 'Correcto'],
  yours: ['Your answer', 'Tu respuesta'],
  answer: ['The answer', 'La respuesta'],
  hear: ['Listen', 'Escuchar'],
  progress: ['Progress', 'Progreso'],
  back: ['Back to the quiz', 'Volver a las preguntas'],
  send: ['Send', 'Enviar'],
  what: ['What’s wrong with it? (optional)', '¿Qué está mal? (opcional)'],
  soon: ['This will come back soon with another look.', 'Esto volverá pronto.'],
};
const STRAND_NAMES = { vocab: 'Vocabulary', grammar: 'Grammar', idiom: 'Idioms, slang' };
const BANDS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
const SIGN_IN =
  'The <code>claude</code> command is signed out, so no new questions can be written. ' +
  'Open Terminal and run <code>claude auth login</code>. This is separate from the Claude desktop app.';

let view = 'quiz';
let served = null; // what the server sent for this question
let result = null; // what it sent back for the answer; null until answered
let picked = null; // the option chosen; null for "I don't know"
let stage = 0; // how much English to show: 0 most, 3 least
let showEnglish = false; // the learner asked to see the hidden English
let shownAt = 0;
let busy = false;

// ---------- helpers ----------

const $ = (selector) => document.querySelector(selector);
const t = (key) => TEXT[key][stage >= 1 ? 1 : 0];

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => ENTITIES[c]);

const each = (items, html) => items.map(html).join('');
const when = (condition, html) => (condition ? html : '');

async function api(name, body) {
  const options = body && {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
  const response = await fetch(`/api/${name}`, options);
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  return data;
}

function show({ field = '', stem, main, trail = [] }) {
  $('#field').className = field;
  $('#stem').innerHTML = stem;
  $('#main').innerHTML = main;
  $('#trail').innerHTML = each(trail, (outcome) => `<i class="${outcome}"></i>`);
  $('#nav').textContent = t(view === 'quiz' ? 'progress' : 'back');
}

// ---------- quiz ----------

async function loadQuestion() {
  try {
    served = await api('next');
  } catch {
    return showOffline();
  }
  view = 'quiz';
  result = null;
  picked = null;
  showEnglish = false;
  stage = served.stage ?? 0;
  shownAt = performance.now();
  drawQuiz();
  scrollTo(0, 0);
}

function showOffline() {
  show({
    field: 'idk',
    stem: '<h1>The app isn’t running</h1><p class="gloss">Start it again, then come back here.</p>',
    main: '<button class="go" id="again">Try again</button>',
  });
}

function drawQuiz() {
  if (served.empty) {
    show({ stem: '<h1>No questions yet</h1>', main: '<p>The question bank is empty.</p>' });
    return;
  }
  const { question } = served;
  show({
    field: fieldColour(),
    stem: stemHtml(question),
    main: `<div id="opts">${each(question.options, optionHtml)}</div>
      <div class="foot">${result ? answeredButtons() : `<button class="line" id="idk">${t('idk')}</button>`}</div>
      ${noticeHtml()}`,
    trail: (result || served).trail,
  });
  if (result) $('#next').focus({ preventScroll: true });
}

function fieldColour() {
  if (!result) return '';
  if (result.correct) return 'right';
  return result.dont_know ? 'idk' : 'wrong';
}

function stemHtml(question) {
  const hasBlank = question.text.includes('__');
  const filling = result && hasBlank ? question.options[result.right] : null;
  const showGloss = result && (stage < 2 || showEnglish);
  return `
    <p class="ask">${askHtml(question.ask)}</p>
    <p class="sentence" lang="es">${sentenceHtml(question.text, filling)}</p>
    ${when(showGloss, `<p class="gloss" lang="en">${esc(result?.gloss)}</p>`)}
    ${when(result, hearHtml(question, filling))}`;
}

function askHtml({ es, en }) {
  if (stage === 0) return `${esc(en)}<small lang="es">${esc(es)}</small>`;
  return esc(es) + when(stage === 1, `<small lang="en">${esc(en)}</small>`);
}

/** The sentence with its **marked** words highlighted and its blank drawn or filled in. */
function sentenceHtml(text, filling) {
  const gap = filling
    ? `<span class="gap full">${esc(filling)}</span>`
    : '<span class="gap" role="img" aria-label="blank"></span>';
  return esc(text)
    .replace(/\*\*(.+?)\*\*/g, '<mark>$1</mark>')
    .replace(/_{2,}/g, () => gap);
}

function hearHtml({ text, say }, filling) {
  const spoken = text
    .replace(/\*\*/g, '')
    .replace(/_{2,}/g, () => filling || '')
    .replace(/\([^)]*\)/g, ''); // country names in brackets aren't part of the sentence
  const link = ({ name, href }) => `<a href="${href}" target="_blank" rel="noreferrer">${esc(name)}</a>`;
  return `<div class="hear">
    <button data-say="${esc(spoken)}">▶ ${t('hear')}</button>
    ${each(say.slice(0, 3), (phrase) => `<span>${pronunciationLinks(phrase).map(link).join(' · ')}</span>`)}
  </div>`;
}

function optionHtml(text, i) {
  const key = `<span class="k">${i + 1}</span>`;
  const label = `<b lang="${served.question.optLang}">${esc(text)}</b>`;
  if (!result) return `<button class="opt" data-pick="${i}">${key}${label}</button>`;

  let mark = '';
  let tag = '';
  if (i === result.right) {
    mark = 'right';
    tag = result.correct ? t('right') : t('answer');
  } else if (i === picked) {
    mark = 'wrong';
    tag = t('yours');
  }
  return `<div class="opt ${mark}">
    ${key}<span>${label}${when(tag, `<em>${tag}</em>`)}</span>
    <div>${noteHtml(result.notes[i])}</div>
  </div>`;
}

/** An explanation in both languages: which comes first, and whether English shows, depends on the stage. */
function noteHtml({ es, en }) {
  if (stage === 0) return `<p lang="en">${esc(en)}</p><p class="second" lang="es">${esc(es)}</p>`;
  const english = `<p class="second" lang="en">${esc(en)}</p>`;
  return `<p lang="es">${esc(es)}</p>${when(stage === 1 || showEnglish, english)}`;
}

const answeredButtons = () => `
  <button class="go" id="next">${t('next')}</button>
  ${when(stage >= 2 && !showEnglish, '<button class="line" id="english-now">English</button>')}
  ${when(result.correct, `<button class="quiet" id="guessed">${t('guessed')}</button>`)}
  <button class="quiet push" id="report">${t('report')}</button>`;

function noticeHtml() {
  const notice = (html) => `<p class="say">${html}</p>`;
  if (result?.just_placed) {
    return notice(`Starting level found: about ${esc(result.band)}. Questions now sit just above it.`);
  }
  if (result) return when(!result.correct, notice(t('soon')));
  const { error, ready } = served.writer;
  return when(error === 'login' && ready < 15, notice(SIGN_IN));
}

/** @param option the position chosen, or null for "I don't know" */
async function choose(option) {
  if (busy || result || !served?.question) return;
  busy = true;
  try {
    const ms = Math.round(performance.now() - shownAt);
    result = await api('answer', { qid: served.question.qid, pick: option, ms });
    picked = option;
    drawQuiz();
  } catch (error) {
    if (error.status === 409) await loadQuestion(); // already answered in another tab
    else showOffline();
  } finally {
    busy = false;
  }
}

function revealEnglish() {
  showEnglish = true;
  api('english', { id: result.id }).catch(() => {});
  drawQuiz();
}

async function markGuessed() {
  await api('guessed', { id: result.id }).catch(() => {});
  loadQuestion();
}

function openReport() {
  if ($('#report-form')) return;
  $('.foot').insertAdjacentHTML(
    'afterend',
    `<form id="report-form">
      <input type="text" id="why" aria-label="${t('what')}" placeholder="${t('what')}">
      <button class="line">${t('send')}</button>
    </form>`,
  );
  $('#why').focus();
}

async function sendReport() {
  await api('flag', { qid: served.question.qid, note: $('#why').value }).catch(() => {});
  loadQuestion();
}

// ---------- progress ----------

async function showProgress() {
  let progress;
  try {
    progress = await api('progress');
  } catch {
    return showOffline();
  }
  view = 'progress';
  const { n, known, placed, band, settings } = progress;
  const title = placed ? `You’re reading at about ${esc(band)}` : 'Still finding your level';
  show({
    stem: `<h1>${title}</h1>
      <p class="gloss">${n} answers so far. ${known} things you already knew and won’t be asked again.</p>`,
    main: levelsHtml(progress) + conceptsHtml(progress) + settingsHtml(progress),
  });
  $('#english').value = settings.english;
  scrollTo(0, 0);
}

function levelsHtml({ strands, n }) {
  const row = ({ strand, band, level }) => `
    <span>${STRAND_NAMES[strand]}</span>
    <div class="track" role="img" aria-label="${band}"><i style="width:${Math.max(2, level)}%"></i></div>
    <b>${n ? band : '?'}</b>`;
  return `<div class="scale">
    ${each(strands, row)}
    <div class="ticks">${each(BANDS, (band) => `<span>${band}</span>`)}</div>
  </div>`;
}

function conceptsHtml({ learning, learned }) {
  const status = (misses) => {
    if (!misses) return 'one more check';
    return misses === 1 ? 'missed once' : `missed ${misses} times`;
  };
  const learningItem = ({ label, misses }) =>
    `<li lang="es">${esc(label)}<small lang="en">${status(misses)}</small></li>`;
  const learnedItem = (label) => `<li lang="es">${esc(label)}</li>`;
  return `
    <h2>Learning now</h2>
    ${
      learning.length
        ? `<ul class="words">${each(learning, learningItem)}</ul>`
        : '<p class="muted">What you miss will be listed here until it sticks.</p>'
    }
    ${when(
      learned.length,
      `<h2>Missed before, known now</h2><ul class="words">${each(learned, learnedItem)}</ul>`,
    )}`;
}

function settingsHtml({ settings, writer }) {
  return `<h2>Settings</h2>
    <div class="set">
      <div>
        <label for="english">English in explanations</label>
        <select id="english">
          <option value="auto">Fade it out as I improve</option>
          <option value="more">Keep more English than that</option>
          <option value="less">Use less English than that</option>
        </select>
      </div>
      <div>
        <label for="notes">Tell Claude what you want more or less of</label>
        <textarea id="notes" rows="3" placeholder="More Mexican slang, food and travel. Less business.">${esc(settings.notes)}</textarea>
      </div>
      <div class="check">
        <input type="checkbox" id="autowrite" ${when(settings.autowrite, 'checked')}>
        <label for="autowrite">Let Claude write new questions when they run low. This uses your Claude plan.</label>
      </div>
      <div class="foot">
        <button class="go" id="save">Save</button>
        <button class="line" id="write" ${when(writer.writing, 'disabled')}>Write 10 more now</button>
        <span id="saved" class="muted" role="status"></span>
      </div>
      <p class="muted">${writerHtml(writer)} ${writer.ready} unseen questions sit near your level.</p>
    </div>`;
}

function writerHtml({ writing, error, detail, last_at, last_added }) {
  if (writing) return 'Claude is writing new questions now.';
  if (error === 'login') return SIGN_IN;
  if (error === 'limit') return 'Claude hit a usage limit. The app will try again later.';
  if (error === 'missing') return 'Claude Code isn’t installed, so no new questions can be written.';
  if (error) return `The last attempt to write questions failed (${esc(detail)}).`;
  if (!last_at) return 'Claude hasn’t needed to write any questions yet.';
  const date = new Date(last_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  return `Claude last added ${last_added} questions on ${date}.`;
}

async function saveSettings() {
  await api('settings', {
    english: $('#english').value,
    notes: $('#notes').value,
    autowrite: $('#autowrite').checked,
  });
  $('#saved').textContent = 'Saved.';
}

async function writeNow() {
  $('#write').disabled = true;
  await saveSettings();
  await api('write', {});
  $('#saved').textContent = 'Claude is writing. This takes a minute or two.';
}

// ---------- events ----------

const BUTTONS = {
  idk: () => choose(null),
  next: loadQuestion,
  again: loadQuestion,
  guessed: markGuessed,
  report: openReport,
  'english-now': revealEnglish,
  nav: () => (view === 'quiz' ? showProgress() : loadQuestion()),
  save: saveSettings,
  write: writeNow,
};

document.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.pick) choose(Number(button.dataset.pick));
  else if (button.dataset.say) speak(button.dataset.say);
  else BUTTONS[button.id]?.();
});

document.addEventListener('submit', (event) => {
  event.preventDefault();
  sendReport();
});

document.addEventListener('keydown', (event) => {
  const { key, target } = event;
  if (view !== 'quiz' || event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
  if (target.closest('input, textarea, select')) return;

  if (!result) {
    if (/^[1-4]$/.test(key)) choose(Number(key) - 1);
    else if (key === '0') choose(null);
  } else if (key === 'Enter' && !target.closest('button, a')) loadQuestion();
  else if (key === 'e' && stage >= 2 && !showEnglish) revealEnglish();
  else if (key === 'l') $('[data-say]').click();
});

loadQuestion();
