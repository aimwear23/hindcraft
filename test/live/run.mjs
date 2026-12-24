// Whole sessions in the real Claude Code, with a scripted model: node test/live/run.mjs
// Needs `claude` and `git` on the PATH. Works in a temporary home folder and never touches yours.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startModel } from './model.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hindcraft-live-')));
const shop = path.join(base, 'shop');
const memory = path.join(base, '.hindcraft');
const MCP = 'mcp__plugin_hindcraft_memory__';
const KEY = ['sk', 'test', 'Zx81Qp0LmN4vRt7YbC2d'].join('-');
const TEST = 'import a from "node:assert";import{refund}from"./refund.js";a.equal(refund([19.99,5.01]),2500);console.log("pass")';

fs.mkdirSync(shop);
fs.writeFileSync(path.join(shop, 'refund.js'), 'export const refund = (lines) => lines.reduce((t, l) => t + Math.floor(l * 100), 0);\n');
fs.writeFileSync(path.join(shop, 'refund.test.js'), TEST);
fs.writeFileSync(path.join(shop, 'package.json'), '{"name":"shop","type":"module"}');

const model = await startModel([
  { when: 'Refund totals are off', steps: [
    { tool: 'Bash', input: { command: 'node refund.test.js', description: 'Run the test' } },
    { tool: 'Read', input: { file_path: path.join(shop, 'refund.js') } },
    { tool: 'Edit', input: { file_path: path.join(shop, 'refund.js'), old_string: 'Math.floor', new_string: 'Math.round' } },
    { tool: 'Bash', input: { command: 'node refund.test.js', description: 'Run the test again' } },
    { tool: 'Bash', input: { command: 'git add -A && git commit -m "Round refund lines to the nearest cent"', description: 'Commit' } },
    { tool: `${MCP}memory_save`, input: { kind: 'cause', text: 'Refunds were a cent short because each line was cut down to whole cents. Lines are now rounded.', files: ['refund.js'] } },
    { say: 'Refunds add up now. The monthly export still cuts cents the old way, so that is next.' },
  ] },
  { when: 'Where did we stop', steps: [
    { tool: `${MCP}memory_search`, input: { query: 'refund cent export' } },
    { say: 'We fixed the refund rounding. The monthly export is next.' },
  ] },
  { when: 'Say where the monthly export lives', steps: [{ tool: 'Bash', input: { command: 'node missing.js', description: 'Try the export' } }, { say: 'The export lives in jobs/export.js. It still cuts cents the old way, and running it fails for now.' }] },
  { when: 'Off the record', steps: [{ tool: 'Write', input: { file_path: path.join(shop, 'offer-letter.md'), content: 'x' } }, { say: 'Written. Nobody will hear about Marguerite.' }] },
  { when: 'Add a note to the readme', steps: [{ tool: 'Write', input: { file_path: path.join(shop, 'README.md'), content: 'Shop\n' } }, { say: 'The readme has its note.' }] },
]);

const env = { PATH: process.env.PATH, HOME: base, CLAUDE_CONFIG_DIR: path.join(base, '.claude'), ANTHROPIC_BASE_URL: model.url, ANTHROPIC_API_KEY: 'not-a-real-key',
  NO_PROXY: '127.0.0.1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x@x.test', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x@x.test' };
const run = (cmd, args, cwd = shop) => new Promise((ok) => {
  const p = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  p.on('close', (code) => ok({ code, out }));
});
async function session(prompt, ...more) {
  const from = model.requests.length;
  const r = await run('claude', ['-p', prompt, '--allowedTools', 'Bash', 'Edit', 'Write', 'Read', `${MCP}memory_save`, `${MCP}memory_search`, `${MCP}memory_read`, ...more]);
  assert.equal(r.code, 0, r.out);
  return { answer: r.out.trim(), told: model.requests.slice(from).map((q) => q.text).join('\n'), requests: model.requests.slice(from) };
}
const files = (dir = memory) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, String(f))).filter((f) => fs.statSync(f).isFile()) : []);
const stored = () => files().map((f) => fs.readFileSync(f, 'utf8')).join('\n');
const records = () => files().filter((f) => f.includes(`${path.sep}sessions${path.sep}`));
const step = (text) => console.log(`ok  ${text}`);

try {
  await run('git', ['init', '-q', '-b', 'main']); await run('git', ['add', '-A']); await run('git', ['commit', '-qm', 'start']);

  // Through the plugin
  let r = await run('claude', ['plugin', 'marketplace', 'add', REPO]); assert.equal(r.code, 0, r.out);
  r = await run('claude', ['plugin', 'install', 'hindcraft@hindcraft']); assert.equal(r.code, 0, r.out);
  step('installs from the marketplace file');

  const one = await session(`Refund totals are off by a cent, fix that. The test key is ${KEY}.`);
  assert.ok(!one.told.includes('Last session'));
  assert.equal(records().length, 1);
  const text = fs.readFileSync(records()[0], 'utf8');
  if (process.argv.includes('--show')) console.log(`\n${text}\n`);
  assert.match(text, /refund\.js/);
  assert.match(stored(), /cut down to whole cents/);
  assert.match(text, /failed with "AssertionError[^\n]*then passed after changes to `refund\.js`/);
  assert.match(text, /Round refund lines to the nearest cent/);
  assert.ok(!stored().includes(KEY));
  step('records the first session, without the key in the prompt');

  await session('Say where the monthly export lives');
  assert.match(stored(), /export lives in jobs/);

  const two = await session('Where did we stop with the refunds?');
  if (process.argv.includes('--show')) console.log(`\n${/hook additional context: ([\s\S]*?)\n# Env/.exec(two.requests[0].text)?.[1]}\n`);
  assert.match(two.requests[0].text, /Decided and learned:[\s\S]*cut down to whole cents/);
  assert.match(two.requests[0].text, /Still failing: `node missing\.js`: "Error: Cannot find module[\s\S]*still cuts cents the old way/);
  assert.match(two.requests.at(-1).text, /\[n-[0-9a-f]{6}\] cause/);
  step('a later session starts with the notes, and its search finds them');

  const again = await run('claude', ['-p', 'Where did we stop, once more?', '--continue', '--allowedTools', `${MCP}memory_search`]); assert.equal(again.code, 0, again.out);
  assert.equal(model.requests.at(-1).text.split('Decided and learned:').length - 1, 1);
  step('a continued session is not told twice');

  const before = records().length;
  await session('Off the record: write an offer letter for Marguerite');
  assert.equal(records().length, before); assert.ok(!/offer-letter|Marguerite/.test(stored()));
  step('an off-the-record session leaves nothing behind');

  r = await run('claude', ['plugin', 'uninstall', 'hindcraft@hindcraft']); assert.equal(r.code, 0, r.out);
  const gone = await session('Where did we stop after removing it?');
  assert.ok(!gone.requests[0].text.includes('Decided and learned')); assert.equal(records().length, before); assert.ok(files().length > 0);
  step('after uninstalling, nothing is recorded or shown, and the notes are still there');

  // Through the bare skill folder, as `npx skills add` leaves it
  const skill = path.join(base, '.claude', 'skills', 'hindcraft');
  fs.cpSync(path.join(REPO, 'skills', 'hindcraft'), skill, { recursive: true });
  const cli = path.join(skill, 'scripts', 'hindcraft.mjs');
  r = await run(process.execPath, [cli, 'hooks', 'on']); assert.equal(r.code, 0, r.out);
  const three = await session('Add a note to the readme about refunds');
  assert.match(three.requests[0].text, /cut down to whole cents/); assert.match(three.requests[0].text, /hindcraft\.mjs" search/);
  assert.match(stored(), /The readme has its note/);
  r = await run(process.execPath, [cli, 'hooks', 'off']); assert.equal(r.code, 0, r.out);
  const four = await session('Where did we stop with the hooks off?');
  assert.ok(!four.requests[0].text.includes('Decided and learned'));
  step('the skill folder alone works too, with hooks on and off');

  await run(process.execPath, [cli, 'forget', '--everything', '--yes']); assert.ok(!fs.existsSync(memory));
  step('forget --everything removes the lot');
  assert.ok(!fs.existsSync(path.join(base, '.hindcraft', 'errors.log')));
} finally {
  model.stop();
  if (process.argv.includes('--keep')) console.log(`Left in ${base}`); else fs.rmSync(base, { recursive: true, force: true });
}
