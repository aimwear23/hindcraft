// Records on disk. One Markdown file per session, one per saved note. Everything here is meant to be opened by hand.
//
//   ~/.hindcraft/projects/<name>-<hash>/
//     sessions/2026-01-31-s-ab12cd.md
//     notes/n-ab12cd.md
//     live/<session>.jsonl          short-lived event lines the session file is built from
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { makeDir, readText, writeFile, saveProjectMeta, clip } from './util.mjs';
import { scrub, inert } from './privacy.mjs';

export const KINDS = ['decision', 'cause', 'preference', 'fact', 'todo'];

export function toMarkdown(fields, body) {
  const head = Object.entries(fields)
    .filter(([, v]) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length))
    .map(([k, v]) => `${k}: ${typeof v === 'string' && !/^(?!\d{4}-\d\d-\d\dT)[\s["{\d-]|^(?:true|false|null)$|\n/.test(v) ? v : JSON.stringify(v)}`);
  return `---\n${head.join('\n')}\n---\n${body.trim()}\n`;
}

export function fromMarkdown(text) {
  const parts = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text || '');
  if (!parts) return null;
  const fields = {};
  for (const line of parts[1].split(/\r?\n/)) {
    const at = line.indexOf(':');
    if (at < 1) continue;
    const value = line.slice(at + 1).trim();
    try { fields[line.slice(0, at).trim()] = JSON.parse(value); } catch { fields[line.slice(0, at).trim()] = value; }
  }
  return { fields, body: parts[2].trim() };
}

function readFolder(project, folder) {
  const dir = path.join(project.dir, folder);
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.md')); } catch { return []; }
  const records = [];
  for (const name of names) {
    const file = path.join(dir, name);
    const parsed = fromMarkdown(readText(file));
    if (!parsed?.fields.id) continue;
    const { fields, body } = parsed;
    records.push({
      ...fields,
      id: String(fields.id),
      type: folder === 'notes' ? 'note' : 'session',
      when: String(fields.updated || fields.created || fields.started || ''),
      title: String(/^#\s+(.+)$/m.exec(body)?.[1] || clip(body, 100)),
      files: Array.isArray(fields.files) ? fields.files.map(String) : [],
      body, file, project: project.name,
    });
  }
  return records.sort((a, b) => (a.when < b.when ? 1 : -1));
}

export const sessions = (project) => readFolder(project, 'sessions');
export const notes = (project) => readFolder(project, 'notes');
export const everything = (project) => [...notes(project), ...sessions(project)];

export function saveNote(project, { text, kind = 'fact', files = [], pinned = false, replaces = [], branch }) {
  const body = scrub(String(text ?? '').trim()).slice(0, 2000);
  if (!body) throw new Error('The note is empty.');
  if (!KINDS.includes(kind)) throw new Error(`Unknown kind "${kind}". Use one of: ${KINDS.join(', ')}.`);
  const existing = notes(project);
  const same = existing.find((n) => !n.replaced_by && n.body === body && n.kind === kind);
  if (same) return { ...same, repeated: true };

  const old = replaces.map((id) => existing.find((n) => n.id === id) || (() => { throw new Error(`No note ${id} to replace.`); })());
  const id = `n-${crypto.randomBytes(3).toString('hex')}`;
  const file = path.join(project.dir, 'notes', `${id}.md`);
  const fields = { id, kind, created: new Date().toISOString(), branch, files: files.map((f) => scrub(f)).slice(0, 10), pinned: pinned || null };
  if (!fs.existsSync(path.join(project.dir, 'project.json'))) saveProjectMeta(project);
  writeFile(file, toMarkdown(fields, body));
  for (const note of old) {
    const parsed = fromMarkdown(readText(note.file));
    writeFile(note.file, toMarkdown({ ...parsed.fields, replaced_by: id }, parsed.body));
  }
  return { ...fields, body, file, type: 'note' };
}

export function removeRecord(project, record) {
  fs.rmSync(record.file, { force: true });
  // The event lines hold the same material, so they go too.
  if (record.type === 'session' && record.session) removeLive(project, String(record.session));
}

export const liveFile = (project, session, ext = 'jsonl') =>
  path.join(project.dir, 'live', `${String(session).replace(/[^\w-]/g, '').slice(0, 80) || 'session'}.${ext}`);

export function removeLive(project, session) {
  for (const ext of ['jsonl', 'state.json', 'brief']) fs.rmSync(liveFile(project, session, ext), { force: true });
}

export function appendLive(project, session, event) {
  const file = liveFile(project, session);
  makeDir(path.dirname(file));
  fs.appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), ...event }) + '\n', { mode: 0o600 });
}

export function readLive(project, session) {
  const events = [];
  for (const line of (readText(liveFile(project, session)) || '').split('\n')) {
    try { if (line) events.push(JSON.parse(line)); } catch { /* a line cut short by a crash */ }
  }
  return events;
}

export function liveNames(project) {
  try { return fs.readdirSync(path.join(project.dir, 'live')).filter((n) => n.endsWith('.jsonl')).map((n) => n.slice(0, -6)); } catch { return []; }
}

// Event lines are only needed while a session may still be resumed.
export function tidy(project, keepDays) {
  const stale = (file, days) => Date.now() - (fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > days * 864e5;
  for (const session of liveNames(project)) if (stale(liveFile(project, session), 14)) removeLive(project, session);
  if (keepDays > 0) {
    for (const record of sessions(project)) if (Date.now() - Date.parse(record.when) > keepDays * 864e5) removeRecord(project, record);
  }
}

// Has the code moved on since this was written down?
export function drift(record, project) {
  const gone = [], changed = [];
  const since = Date.parse(record.when);
  for (const rel of record.files.slice(0, 20)) {
    if (rel.startsWith('~')) continue;
    const stat = fs.statSync(path.resolve(project.top, rel), { throwIfNoEntry: false });
    if (!stat) gone.push(rel);
    else if (stat.mtimeMs > since + 60_000) changed.push(rel);
  }
  return { gone, changed };
}

export function driftText(record, project) {
  const { gone, changed } = drift(record, project);
  const say = (list, what) => (list.length ? `${list.slice(0, 2).join(', ')}${list.length > 2 ? ` and ${list.length - 2} more` : ''} ${what}` : '');
  return [say(gone, 'no longer there'), say(changed, 'changed since')].filter(Boolean).join('; ');
}

export const show = (record) => inert(readText(record.file) || '');
