// Records on disk. One Markdown file per session, one per saved note. Everything here is meant to be opened by hand.
//
//   ~/.hindcraft/projects/<name>-<hash>/
//     sessions/2026-01-31-s-ab12cd.md
//     notes/n-ab12cd.md
//     live/<session>.jsonl          short-lived event lines the session file is built from
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DEFAULTS, home, makeDir, readText, readJson, writeFile, saveProjectMeta, sha, clip } from './util.mjs';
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

// What "forget everything" may touch. HINDCRAFT_HOME can point at a folder that holds other things, and names like
// config.json or projects/ are common, so a file goes only if its name and its content are ones hindcraft writes.
const TEMP = String.raw`\.\d+\.[0-9a-f]{6}\.tmp`; // left by a write that was cut off
const isTemp = (name, of) => new RegExp(`^(?:${of})${TEMP}$`).test(name);
const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

const OWN = {
  'config.json': (text) => {
    let saved;
    try { saved = JSON.parse(text); } catch { return false; }
    const keys = isObject(saved) ? Object.keys(saved) : [];
    return keys.length > 0 && keys.every((k) => Object.hasOwn(DEFAULTS, k));
  },
  'page.html': (text) => /<title>[^<]* · hindcraft<\/title>/.test(text) && text.includes('id="data"'),
  'errors.log': (text) => /[\\/](?:brief|digest|hindcraft|hook|mcp|page|privacy|search|store|util)\.mjs\b/.test(text)
    && text.split('\n').every((l) => !l || /^\s+at /.test(l) || /^\d{4}-\d\d-\d\dT[\d:.]+Z \w+ \w*$/.test(l)),
};

const RECORD = String.raw`(?:.{1,10}-s|n)-[0-9a-f]{6}\.md`;
const LIVE = String.raw`[\w-]{1,80}\.(?:jsonl|state\.json|brief)`;
const isLiveLog = (text) => { try { const e = JSON.parse(text.split('\n')[0]); return !Number.isNaN(Date.parse(e.at)) && typeof e.k === 'string'; } catch { return false; } };

const listDir = (dir) => { try { return fs.readdirSync(dir).sort(); } catch { return []; } };
const isDir = (p) => fs.statSync(p, { throwIfNoEntry: false })?.isDirectory() || false;

// One folder under projects/: which files in it are ours, and which are not. Null when the folder isn't one of ours.
function ownProject(dir) {
  const hash = /^[\p{L}\p{N}-]+-([0-9a-f]{8})$/u.exec(path.basename(dir))?.[1];
  if (!hash || !isDir(dir)) return null;
  const metaFile = path.join(dir, 'project.json');
  const meta = readJson(metaFile, null);
  let sure = typeof meta?.root === 'string' && sha(meta.root).startsWith(hash);
  const files = [], kept = [];
  let records = 0;
  for (const name of listDir(dir)) {
    const at = path.join(dir, name);
    if (!isDir(at) && (name === 'project.json' || isTemp(name, 'project\\.json'))) { files.push(at); continue; }
    if (!['sessions', 'notes', 'live'].includes(name) || !isDir(at)) { kept.push(at); continue; }
    for (const n of listDir(at)) {
      const file = path.join(at, n);
      const id = name !== 'live' && n.endsWith('.md') && fromMarkdown(readText(file))?.fields.id;
      const named = new RegExp(`^${name === 'live' ? LIVE : RECORD}$`).test(n);
      if (isDir(file)) { kept.push(file); continue; }
      if (id) records += 1;
      if (id || named || isTemp(n, name === 'live' ? LIVE : RECORD)) files.push(file); else kept.push(file);
      // project.json can be lost or damaged. A record or a working log shows whose folder it is all the same.
      sure ||= name === 'live' ? n.endsWith('.jsonl') && isLiveLog(readText(file) || '') : Boolean(id && named);
    }
  }
  if (!files.length && !kept.length) sure = true; // only empty folders are left
  return sure ? { files, kept, records, folders: [...['sessions', 'notes', 'live'].map((n) => path.join(dir, n)), dir] } : null;
}

// Everything hindcraft wrote, and what else is there. Nothing is deleted here.
export function ownFiles() {
  const base = home(), files = [], kept = [], folders = [];
  let records = 0, projects = 0;
  for (const name of listDir(base)) {
    const at = path.join(base, name);
    if (name === 'projects' && isDir(at)) {
      for (const n of listDir(at)) {
        const own = ownProject(path.join(at, n));
        if (!own) { kept.push(path.join(at, n)); continue; }
        projects += 1; records += own.records;
        files.push(...own.files); kept.push(...own.kept); folders.push(...own.folders);
      }
      folders.push(at);
    } else if (!isDir(at) && (isTemp(name, 'config\\.json|page\\.html') || (Object.hasOwn(OWN, name) && OWN[name](readText(at) || '')))) files.push(at);
    else kept.push(at);
  }
  return { base, files, kept: kept.map((f) => path.relative(base, f)), folders: [...folders, base], records, projects };
}

// Folders go only once they are empty. Returns whether the memory folder itself is gone.
export function removeOwn({ base, files, folders }) {
  for (const file of files) fs.rmSync(file, { force: true });
  for (const dir of folders) try { fs.rmdirSync(dir); } catch { /* it still holds something else */ }
  return !fs.existsSync(base);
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
