// Checks questions written by hand and adds the good ones to the bank.
// Usage: node tools/add.js <file.json>    (see CLAUDE.md)

const fs = require('node:fs');
const path = require('node:path');
const bank = require('../lib/bank');
const { STARTER } = require('../lib/quiz');

const file = process.argv[2];
if (!file) {
  console.error('Usage: node tools/add.js <file.json>');
  process.exit(1);
}

const data = path.resolve(process.env.SPANISH_DATA || path.join(__dirname, '../data'));
const profile = path.join(data, 'profile.json');
const learning = fs.existsSync(profile) ? JSON.parse(fs.readFileSync(profile, 'utf8')).learning : [];
const written = path.join(data, 'bank');

const { added, rejected } = bank.add(written, JSON.parse(fs.readFileSync(file, 'utf8')), {
  existing: bank.load(STARTER, written).questions,
  source: 'claude',
  allowConcepts: new Set(learning.map((c) => c.concept)),
});
console.log(`Added ${added.length}: ${added.map((q) => q.id).join(', ')}`);
for (const { label, reasons } of rejected) console.log(`Turned away ${label}: ${reasons.join('; ')}`);
