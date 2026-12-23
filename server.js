// Serves the quiz to this computer only. Plain Node 24+, no dependencies.

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { openStore } = require('./lib/store');
const { createQuiz, RequestError } = require('./lib/quiz');

const PORT = Number(process.env.PORT) || 4400;
const DATA = path.resolve(process.env.SPANISH_DATA || path.join(__dirname, 'data'));
const PUBLIC = path.join(__dirname, 'public');
const MAX_BODY = 100_000;
const BACKUP_EVERY = 6 * 60 * 60 * 1000;

const HOSTS = [`localhost:${PORT}`, `127.0.0.1:${PORT}`];
const ORIGINS = HOSTS.map((host) => `http://${host}`);
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
};

const store = openStore(DATA);
const quiz = createQuiz(store, DATA);
store.backUp();
setInterval(store.backUp, BACKUP_EVERY).unref();

const routes = {
  'GET /api/next': quiz.next,
  'GET /api/progress': quiz.progress,
  'POST /api/answer': quiz.answer,
  'POST /api/guessed': quiz.guessed,
  'POST /api/english': quiz.english,
  'POST /api/flag': quiz.flag,
  'POST /api/settings': quiz.saveSettings,
  'POST /api/write': quiz.write,
};

/** Other websites open in the same browser must not be able to read or change anything here. */
function checkCaller({ method, headers }) {
  if (!HOSTS.includes(headers.host)) throw new RequestError('Wrong host.', 403);
  if (method !== 'GET' && !ORIGINS.includes(headers.origin)) throw new RequestError('Wrong origin.', 403);
}

async function readJson(req) {
  let body = '';
  for await (const chunk of req.setEncoding('utf8')) {
    body += chunk;
    if (body.length > MAX_BODY) throw new RequestError('Too much data.', 413);
  }
  try {
    return JSON.parse(body || '{}');
  } catch {
    throw new RequestError('That is not valid JSON.');
  }
}

function send(res, status, type, body) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}
const sendJson = (res, status, value) => send(res, status, 'application/json', JSON.stringify(value));

function sendFile(res, pathname) {
  const file = path.join(PUBLIC, pathname === '/' ? 'index.html' : pathname);
  const type = TYPES[path.extname(file)];
  if (!type || !file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file)) {
    throw new RequestError('Not found.', 404);
  }
  send(res, 200, type, fs.readFileSync(file));
}

async function handle(req, res) {
  checkCaller(req);
  const { pathname } = new URL(req.url, ORIGINS[0]);
  const route = routes[`${req.method} ${pathname}`];
  if (route) return sendJson(res, 200, route(req.method === 'POST' ? await readJson(req) : undefined));
  if (req.method !== 'GET') throw new RequestError('Not found.', 404);
  sendFile(res, pathname);
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((error) => {
    if (!(error instanceof RequestError)) console.error(error);
    sendJson(res, error.status || 500, { error: error.message });
  });
});
server.on('error', (error) => {
  if (error.code !== 'EADDRINUSE') throw error;
  console.error(`Port ${PORT} is already in use. The app may be running: http://localhost:${PORT}`);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => console.log(`Sí Señor Claude is at http://localhost:${PORT}`));
