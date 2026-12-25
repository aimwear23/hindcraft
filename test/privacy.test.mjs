import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sandbox, SCRIPTS } from './helpers.mjs';
import { scrub, readPrompt } from '../skills/hindcraft/scripts/privacy.mjs';

// Made-up values, assembled at run time so that secret scanners don't trip over this file.
const j = (...p) => p.join('');
const SECRETS = {
  'provider key': j('sk-', 'live-', 'Q7hT2mZx9KpLw4RvB8nY'),
  'git host token': j('ghp', '_', 'a1B2c3D4e5F6g7H8i9J0k1L2m3'),
  'cloud key id': j('AKIA', 'QWERTYUIOPAS1234'),
  'chat token': j('xoxb', '-1234567890-abcdefghij'),
  jwt: j('eyJ', 'hbGciOiJIUzI1NiJ9.', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0.', 'dBjftJeZ4CVPmB92K27uhbUJU1p1r'),
  random: 'f8Kq2ZxW9vTn4LmB7cYp3RsD6gHj',
};

test('secret-looking strings are removed wherever they stand', () => {
  for (const [name, value] of Object.entries(SECRETS)) {
    for (const text of [value, `use ${value} for now`, `curl -H "X-Key: ${value}" https://x.test`, `url?k=${value}&a=1`]) {
      assert.ok(!scrub(text).includes(value), `${name} survived in: ${text}`);
    }
  }
  for (const [text, secret] of [
    ['postgres://admin:hunter22@db.test/shop', 'hunter22'], ['DB_PASSWORD=hunter22 npm start', 'hunter22'],
    ['{"api_key": "abc-short-1"}', 'abc-short-1'], ['mysql --password hunter22', 'hunter22'],
    ['the password is hunter22', 'hunter22'], ['curl -u bob:hunter22 https://x.test', 'hunter22'], ['Authorization: Basic aGk6aGk=', 'aGk6aGk'],
    [j('-----BEGIN ', 'PRIVATE KEY-----\nabc\n-----END ', 'PRIVATE KEY-----'), 'abc'], ['pay with 4242 4242 4242 4242', '4242 4242'],
  ]) assert.ok(!scrub(text).includes(secret), text);
});

test('a huge paste is handled quickly', () => {
  const from = Date.now();
  for (const piece of ['password', '1 ', '-', 'a.', 'xxxxxxxxxxxxxxxxxxxxxxxx=']) scrub(piece.repeat(100_000));
  assert.ok(Date.now() - from < 3000);
});

test('ordinary text is left alone', () => {
  for (const text of [
    'commit 9fceb02d0ae598e95dc970b74767f19372d61af8 fixes it', 'id 123e4567-e89b-12d3-a456-426614174000',
    'src/components/checkout/PaymentMethodSelector.test.tsx', 'the password is required on this form',
    'Tokens are counted per request', 'npm run build-storybook --workspace=packages/design-system', 'order 1234567890123 shipped',
    'getUserAccountSettingsFromDatabaseConnection',
  ]) assert.equal(scrub(text), text);
});

test('prompt markers', () => {
  assert.equal(readPrompt('Off the record: who pays?').hush, 'all');
  assert.equal(readPrompt('is that off the record?').hush, null);
  const part = readPrompt('Mail Sam <nomem>at home</nomem> today');
  assert.equal(part.hush, 'part');
  assert.ok(!part.text.includes('home'));
  assert.ok(!readPrompt('a <nomem>never closed').text.includes('closed'));
});

test('an off-the-record turn leaves no trace, and the next turn is recorded again', () => {
  const b = sandbox();
  b.start('s'); b.ask('s', 'Add a refund button to the order page'); b.stop('s', 'Added the button.');
  b.ask('s', 'Off the record: the client Zephyrine is leaving'); b.edit('s', 'zephyrine.md'); b.bash('s', 'node zephyrine.js'); b.stop('s', 'Understood, Zephyrine leaves.');
  assert.ok(!b.stored().some((f) => /zephyrine/i.test(f.text)));
  b.ask('s', 'Now add a test for the refund button'); b.edit('s', 'test/refund.js'); b.stop('s', 'Test added.');
  assert.match(b.records('sessions')[0].text, /test\/refund\.js/);
  b.clean();
});

test('a <nomem> part is dropped, with the commands and reply of that turn', () => {
  const b = sandbox();
  b.ask('s', 'Send the report to <nomem>Quillon</nomem> and log it in notes'); b.bash('s', 'node send.js Quillon'); b.edit('s', 'log.md'); b.stop('s', 'Sent to Quillon.');
  assert.ok(!b.stored().some((f) => f.text.includes('Quillon')));
  assert.match(b.records('sessions')[0].text, /log\.md/);
  b.clean();
});

test('secrets in prompts, commands, errors, replies and notes never reach the disk', () => {
  const b = sandbox();
  const key = SECRETS['provider key'];
  b.ask('s', `Use the key ${key} to call the service please`); b.bash('s', `API_KEY=${key} node call.js`);
  b.fail('s', 'node call2.js', `Exit code 1\nError: key ${key} denied`); b.stop('s', `Your key ${key} works.`);
  b.cli('save', `The key is ${key}`, '--kind', 'fact');
  assert.ok(b.stored().length >= 3);
  assert.ok(!b.stored().some((f) => f.text.includes(key)));
  b.clean();
});

test('protected files and commands that touch them are skipped', () => {
  const b = sandbox();
  b.ask('s', 'Set up the environment files for me'); b.edit('s', '.env.local'); b.edit('s', 'certs/server.pem'); b.edit('s', '.env.example');
  b.bash('s', 'node load.js .env.local'); b.fail('s', 'python3 read.py ~/.aws/credentials', 'Exit code 1\nError: profile corp-prod'); b.stop('s', 'Ready.');
  const text = b.stored().map((f) => f.text).join('\n');
  assert.ok(!/env\.local|server\.pem|corp-prod/.test(text));
  assert.match(text, /\.env\.example/);
  b.clean();
});

test('.hindcraftignore hides paths, and a lone * switches the project off', () => {
  const b = sandbox();
  fs.writeFileSync(path.join(b.project, '.hindcraftignore'), '# private\nclients/\n*.draft.md\n/top.txt\n');
  b.ask('s', 'Tidy up a few of the documents here'); for (const f of ['clients/a.md', 'x/y.draft.md', 'top.txt', 'sub/top.txt', 'ok.md']) b.edit('s', f);
  b.stop('s', 'Tidied.');
  const text = b.records('sessions')[0].text;
  assert.ok(!/clients|draft|- `top\.txt/.test(text));
  assert.match(text, /sub\/top\.txt/); assert.match(text, /ok\.md/);
  fs.writeFileSync(path.join(b.project, '.hindcraftignore'), '*\n');
  assert.equal(b.start('z'), ''); b.ask('z', 'Something else entirely today'); b.stop('z', 'Done.');
  assert.ok(!b.stored().some((f) => f.text.includes('entirely')));
  assert.equal(b.cli('save', 'x y z', '--kind', 'fact').code, 1);
  b.clean();
});

test('pause stops recording and showing; resume brings both back', () => {
  const b = sandbox();
  b.cli('save', 'Prices are integer cents', '--kind', 'decision');
  b.cli('pause'); assert.equal(b.start('s'), ''); b.ask('s', 'Do something while it is paused'); b.stop('s', 'Did it.');
  assert.equal(b.records('sessions').length, 0);
  b.cli('resume'); assert.match(b.start('s2'), /integer cents/);
  b.cli('pause', '--everywhere'); assert.equal(b.start('s3'), '');
  b.clean();
});

test('forget previews first, then removes the record and its working log', () => {
  const b = sandbox();
  b.ask('s', 'Plan the Marigold launch for next month'); b.edit('s', 'plan.md'); b.stop('s', 'Planned.');
  const id = /s-[0-9a-f]{6}/.exec(b.cli('list').out)[0];
  assert.match(b.cli('forget', id).out, /--yes/);
  assert.equal(b.records('sessions').length, 1);
  b.cli('forget', id, '--yes');
  assert.ok(!b.stored().some((f) => f.text.includes('Marigold')));
  assert.equal(b.cli('forget', 's-nope00', '--yes').code, 1);
  b.stop('s', 'More.'); // the session is still open, and must not bring the old part back
  assert.ok(!b.stored().some((f) => f.text.includes('Marigold')));
  b.clean();
});

test('redact blanks a phrase everywhere, everything can be deleted, and files are private to the user', () => {
  const b = sandbox();
  b.ask('s', 'Call the supplier Bramblewick about the order'); b.edit('s', 'a.md'); b.stop('s', 'Called Bramblewick.');
  b.cli('save', 'Bramblewick ships on Mondays', '--kind', 'fact'); b.cli('page');
  assert.equal(fs.statSync(b.records('sessions')[0].file).mode & 0o077, 0);
  assert.match(b.run('hindcraft.mjs', ['redact', '-', '--yes'], 'Bramblewick\n').out, /Blanked out in 3/);
  assert.ok(!b.stored().some((f) => f.text.includes('Bramblewick')));
  b.cli('forget', '--everything'); assert.ok(fs.existsSync(b.memory));
  b.cli('forget', '--everything', '--yes'); assert.ok(!fs.existsSync(b.memory));
  b.clean();
});

test('forget --everything takes all that hindcraft wrote and leaves other people\'s files', () => {
  const b = sandbox();
  const at = (...p) => path.join(b.memory, ...p);
  const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  b.start('s'); b.ask('s', 'Plan the Marigold launch for next month'); b.edit('s', 'plan.md'); b.stop('s', 'Planned.');
  b.cli('save', 'Marigold ships in May', '--kind', 'fact'); b.cli('page'); b.cli('pause', '--everywhere');
  const [own] = fs.readdirSync(at('projects'));
  const second = path.join(b.base, 'other'); fs.mkdirSync(second); b.cli('resume', '--everywhere');
  b.hook('t', 'UserPromptSubmit', { prompt: 'Marigold in a second project', prompt_id: 'x1' }, second); b.hook('t', 'Stop', { last_assistant_message: 'Done.' }, second);
  const lost = fs.readdirSync(at('projects')).find((n) => n !== own);
  fs.rmSync(at('projects', lost, 'project.json'), { force: true });       // the project list no longer sees this one
  fs.writeFileSync(at('projects', own, 'project.json'), '{"name": "sh');  // and this one is damaged
  put(at('config.json.4242.a1b2c3.tmp'), 'Marigold'); put(at('projects', own, 'notes', 'n-a1b2c3.md.4242.a1b2c3.tmp'), 'Marigold');
  b.run('hook.mjs', ['plugin'], 'not json'); assert.ok(fs.existsSync(at('errors.log')));

  const others = {
    'thesis.docx': 'years of work', 'constructor': 'x', 'config.json.bak': '{}', 'photos/a.jpg': 'jpg',
    'projects/site/project.json': '{"name": "site", "root": "/srv/site"}', 'projects/site/notes/todo.md': 'mine',
    'projects/app-deadbeef/project.json': '{"name": "app"}', 'projects/app-deadbeef/live/data.jsonl': '{"x": 1}\n',
    [`projects/${own}/notes/ideas.txt`]: 'mine too',
  };
  for (const [name, text] of Object.entries(others)) put(at(name), text);

  const before = b.stored().length;
  const preview = b.cli('forget', '--everything').out;
  assert.match(preview, /3 records in 2 project\(s\)/); assert.match(preview, /they stay: .*and \d more/); assert.match(preview, /--yes/);
  assert.equal(b.stored().length, before);
  const done = b.cli('forget', '--everything', '--yes');
  assert.equal(done.code, 0, done.err); assert.match(done.out, /still there because it holds other files/);
  assert.deepEqual(b.stored().map((f) => path.relative(b.memory, f.file)).sort(), Object.keys(others).sort());
  for (const [name, text] of Object.entries(others)) assert.equal(fs.readFileSync(at(name), 'utf8'), text);
  assert.ok(!fs.existsSync(at('projects', lost)));
  assert.match(b.cli('forget', '--everything', '--yes').out, /nothing was deleted/);
  b.clean();

  const e = sandbox(); // with every record already gone, the empty folders go too
  const id = /n-[0-9a-f]{6}/.exec(e.cli('save', 'Prices are integer cents').out)[0]; e.cli('forget', id, '--yes');
  for (const n of fs.readdirSync(path.join(e.memory, 'projects'))) fs.rmSync(path.join(e.memory, 'projects', n, 'project.json'));
  e.cli('forget', '--everything', '--yes'); assert.ok(!fs.existsSync(e.memory));
  e.clean();
});

test('files that only share a name with hindcraft\'s own are left alone', () => {
  const b = sandbox();
  const theirs = { 'config.json': '{"port": 8080, "paused": false}', 'page.html': '<title>My page</title>', 'errors.log': '2026-01-02T03:04:05.000Z Error E1\n    at main (/srv/app.js:1:1)\n' };
  fs.mkdirSync(b.memory); for (const [name, text] of Object.entries(theirs)) fs.writeFileSync(path.join(b.memory, name), text);
  b.cli('save', 'Prices are integer cents', '--kind', 'decision');
  b.cli('forget', '--everything', '--yes');
  assert.deepEqual(fs.readdirSync(b.memory).sort(), Object.keys(theirs).sort());
  for (const [name, text] of Object.entries(theirs)) assert.equal(fs.readFileSync(path.join(b.memory, name), 'utf8'), text);
  b.clean();
});

test('inside a project folder the content decides what is deleted, not the name', () => {
  for (const flag of ['--project', '--everything']) {
    const b = sandbox();
    b.start('s'); b.ask('s', 'Plan the Marigold launch for next month'); b.edit('s', 'plan.md'); b.stop('s', 'Planned.');
    const id = /n-[0-9a-f]{6}/.exec(b.cli('save', 'Marigold ships in May', '--kind', 'fact').out)[0];
    const dir = path.join(b.memory, 'projects', fs.readdirSync(path.join(b.memory, 'projects'))[0]);
    fs.renameSync(path.join(dir, 'notes', `${id}.md`), path.join(dir, 'notes', 'renamed.md')); // still ours: its id is inside
    const theirs = {
      'notes/n-abcdef.md': 'my own page', 'notes/n-abcde0.md': '---\nid: intro\ncreated: 2020-01-01T00:00:00Z\n---\nmine',
      'sessions/2026-01-02-s-abcdef.md': 'mine', 'live/data.jsonl': '{"x": 1}\n', 'live/app.state.json': '{"open": true}', 'live/court.brief': 'To the court', 'plan.txt': 'mine',
    };
    for (const [name, text] of Object.entries(theirs)) fs.writeFileSync(path.join(dir, name), text);
    const before = b.stored().length;
    const preview = b.cli('forget', flag).out;
    assert.match(preview, /2 records/); assert.match(preview, /they stay: .* and 2 more/);
    assert.equal(b.stored().length, before);
    const done = b.cli('forget', flag, '--yes');
    assert.equal(done.code, 0, done.err); assert.match(done.out, /n-abcdef\.md|court\.brief/);
    assert.deepEqual(b.records('projects').map((f) => path.relative(dir, f.file)).sort(), Object.keys(theirs).sort());
    for (const [name, text] of Object.entries(theirs)) assert.equal(fs.readFileSync(path.join(dir, name), 'utf8'), text);
    assert.match(b.cli('forget', flag, '--yes').out, /nothing was deleted/);
    b.clean();
  }
  const c = sandbox();
  c.cli('save', 'Prices are integer cents'); c.cli('forget', '--project', '--yes');
  assert.deepEqual(fs.readdirSync(path.join(c.memory, 'projects')), []); // nothing of anyone's left, so the folder goes too
  c.clean();
});

test('the automatic clean-up leaves files hindcraft did not write', () => {
  const b = sandbox();
  b.start('s'); b.ask('s', 'Plan the Marigold launch for next month'); b.edit('s', 'plan.md'); b.stop('s', 'Planned.');
  fs.writeFileSync(path.join(b.memory, 'config.json'), '{"keepDays": 1}');
  const own = b.records('sessions')[0], dir = path.dirname(path.dirname(own.file));
  fs.writeFileSync(own.file, own.text.replace(/^(started|updated): .*$/gm, '$1: 2020-01-01T00:00:00.000Z'));
  const mine = path.join(dir, 'sessions', 'intro.md'), data = path.join(dir, 'live', 'data.jsonl'), log = path.join(dir, 'live', 'old.jsonl');
  fs.writeFileSync(mine, '---\nid: intro\ncreated: 2020-01-01T00:00:00Z\n---\nmine');
  fs.writeFileSync(data, '{"x": 1}\n'); fs.writeFileSync(log, '{"at":"2020-01-01T00:00:00.000Z","k":"ask","text":"old"}\n');
  for (const f of [data, log]) fs.utimesSync(f, 1577836800, 1577836800);
  b.start('t');
  assert.ok(!fs.existsSync(own.file)); assert.ok(!fs.existsSync(log));
  assert.ok(fs.existsSync(mine)); assert.ok(fs.existsSync(data));
  b.clean();
});

test('show stays in the current project unless --all is given', () => {
  const b = sandbox();
  const id = /n-[0-9a-f]{6}/.exec(b.cli('save', 'Marigold ships in May', '--kind', 'fact').out)[0];
  const second = path.join(b.base, 'other'); fs.mkdirSync(second);
  assert.match(b.cli('show', id).out, /Marigold/);
  const refused = b.run('hindcraft.mjs', ['show', id], '', second);
  assert.equal(refused.code, 1); assert.ok(!(refused.out + refused.err).includes('Marigold')); assert.match(refused.err, /in this project/);
  assert.match(b.run('hindcraft.mjs', ['show', id, '--all'], '', second).out, /Marigold/);
  b.clean();
});

test('nothing in the engine can reach the network or start another program', () => {
  for (const f of fs.readdirSync(SCRIPTS)) {
    const text = fs.readFileSync(path.join(SCRIPTS, f), 'utf8');
    assert.ok(!/node:(?:https?|http2|net|tls|dgram|dns|child_process|worker_threads)|\bfetch\(|WebSocket|XMLHttpRequest|\beval\(/.test(text), f);
    for (const [, from] of text.matchAll(/from '([^']+)'/g)) assert.match(from, /^(?:node:|\.\/)/);
  }
});
