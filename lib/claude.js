// Runs the signed-in `claude` command on this computer and returns JSON.
// It gets no tools, files, project settings or saved session: only the prompt.

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MODEL = process.env.SPANISH_MODEL || 'sonnet';
const TIMEOUT = 6 * 60 * 1000;

/** `kind` is one of: login, limit, missing, timeout, failed. */
class ClaudeError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

function command() {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  const usual = path.join(os.homedir(), '.local/bin/claude');
  return fs.existsSync(usual) ? usual : 'claude';
}

/** Asks Claude one thing and resolves to an object matching `schema`. */
function ask(prompt, { system, schema }) {
  const args = [
    '-p',
    ...['--model', MODEL],
    ...['--tools', ''],
    '--strict-mcp-config',
    ...['--setting-sources', ''],
    '--no-session-persistence',
    ...['--system-prompt', system],
    ...['--output-format', 'json'],
    ...['--json-schema', JSON.stringify(schema)],
  ];
  return new Promise((resolve, reject) => {
    const child = spawn(command(), args, { cwd: os.tmpdir() });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new ClaudeError('timeout', 'Claude took too long.'));
    }, TIMEOUT);

    child.stdout.on('data', (chunk) => (out += chunk));
    child.stderr.on('data', (chunk) => (err += chunk));
    child.stdin.on('error', () => {}); // the close handler reports what went wrong
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(new ClaudeError(error.code === 'ENOENT' ? 'missing' : 'failed', error.message));
    });
    child.on('close', () => {
      clearTimeout(timer);
      try {
        resolve(parseReply(out, err));
      } catch (error) {
        reject(error);
      }
    });
    child.stdin.end(prompt);
  });
}

function parseReply(out, err) {
  let reply;
  try {
    reply = JSON.parse(out);
  } catch {
    throw new ClaudeError('failed', (err || out || 'no reply').slice(0, 300));
  }
  const message = String(reply.result || '');
  if (reply.is_error) throw new ClaudeError(errorKind(message), message.slice(0, 300));
  if (reply.structured_output) return reply.structured_output;
  try {
    return JSON.parse(message.slice(message.indexOf('{'), message.lastIndexOf('}') + 1));
  } catch {
    throw new ClaudeError('failed', 'Claude replied without usable JSON.');
  }
}

function errorKind(message) {
  if (/auth|log ?in|credential/i.test(message)) return 'login';
  return /limit|quota/i.test(message) ? 'limit' : 'failed';
}

module.exports = { ask };
