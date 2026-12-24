import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const SCRIPTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'hindcraft', 'scripts');

export function sandbox(name = 'shop') {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hindcraft-')));
  const project = path.join(base, name);
  const memory = path.join(base, 'memory');
  fs.mkdirSync(path.join(project, '.git'), { recursive: true });
  fs.writeFileSync(path.join(project, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  const env = { PATH: process.env.PATH, HOME: base, HINDCRAFT_HOME: memory, CLAUDE_CONFIG_DIR: path.join(base, '.claude') };
  const run = (script, args, input, cwd = project) => {
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args], { cwd, env, input: input ?? '', encoding: 'utf8' });
    return { out: r.stdout, err: r.stderr, code: r.status };
  };
  let n = 0;
  const hook = (session, event, fields = {}, cwd = project) => {
    const r = run('hook.mjs', ['plugin'], JSON.stringify({ session_id: session, cwd, hook_event_name: event, ...fields }), cwd);
    return { ...r, json: r.out ? JSON.parse(r.out) : null };
  };
  const box = {
    base, project, memory, env, run, hook,
    cli: (...args) => run('hindcraft.mjs', args),
    start: (s, source = 'startup') => hook(s, 'SessionStart', { source }).json?.hookSpecificOutput?.additionalContext || '',
    ask: (s, prompt) => hook(s, 'UserPromptSubmit', { prompt, prompt_id: `p${++n}` }).json?.hookSpecificOutput?.additionalContext || '',
    edit: (s, file, cwd) => hook(s, 'PostToolUse', { tool_name: 'Edit', tool_use_id: `t${++n}`, tool_input: { file_path: path.resolve(cwd || project, file) }, tool_response: { structuredPatch: [{ lines: ['-a', '+b', '+c'] }] } }, cwd),
    bash: (s, command, stdout = '') => hook(s, 'PostToolUse', { tool_name: 'Bash', tool_use_id: `t${++n}`, tool_input: { command }, tool_response: { stdout } }),
    fail: (s, command, error) => hook(s, 'PostToolUseFailure', { tool_name: 'Bash', tool_use_id: `t${++n}`, tool_input: { command }, error }),
    stop: (s, text) => hook(s, 'Stop', { last_assistant_message: text }),
    stored: () => {
      const all = [];
      const walk = (d) => { for (const f of fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }) : []) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else all.push({ file: p, text: fs.readFileSync(p, 'utf8') }); } };
      walk(memory);
      return all;
    },
    records: (folder) => box.stored().filter((f) => f.file.includes(`${path.sep}${folder}${path.sep}`)),
    clean: () => fs.rmSync(base, { recursive: true, force: true }),
  };
  return box;
}

export function mcp(box, calls) {
  const lines = [{ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, { jsonrpc: '2.0', method: 'notifications/initialized' },
    ...calls.map(([method, params], i) => ({ jsonrpc: '2.0', id: i + 1, method, params }))];
  const r = box.run('mcp.mjs', [], lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  return r.out.trim().split('\n').map((l) => JSON.parse(l));
}
export const tool = (name, args) => ['tools/call', { name, arguments: args }];
