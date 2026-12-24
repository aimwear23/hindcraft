# How it works

```
 Claude Code hooks                     ~/.hindcraft/projects/<name>-<hash>/
 ─────────────────                     ───────────────────────────────────
 prompt, edit, command, reply  ──────▶ live/<session>.jsonl     event lines, cleaned first
 reply finished, session over  ──────▶ sessions/<date>-<id>.md  the readable record
 memory_save, or "remember…"   ──────▶ notes/<id>.md            decisions, causes, preferences
 session starts                ◀────── a brief made from notes and sessions
```

The whole engine is in `skills/hindcraft/scripts`, so the plugin and the standalone skill run the same code.

| File | Job |
| --- | --- |
| `hook.mjs` | takes a hook event, writes a line or returns text for the agent |
| `privacy.mjs` | removes secrets, applies the ignore rules and the prompt markers |
| `digest.mjs` | turns event lines into a session record |
| `store.mjs` | reads, writes and deletes the files |
| `brief.mjs` | builds the starting text and the pointers |
| `search.mjs` | ranks records by keyword (BM25), with a slight lean toward recent ones |
| `mcp.mjs` | offers `memory_search`, `memory_read` and `memory_save` to the agent |
| `hindcraft.mjs` | the command line |
| `page.mjs` | the browser page |

## Hooks

| Event | What happens |
| --- | --- |
| `SessionStart` | returns the brief; does nothing on resume, where the conversation already has it |
| `UserPromptSubmit` | notes the request; returns up to two pointers if it clearly touches old work |
| `PostToolUse`, `PostToolUseFailure` | for edits and shell commands only: notes the path, or the command and how it ended |
| `Stop` | notes the reply and rewrites the session's record, so a crash loses at most one turn |
| `SessionEnd` | rewrites the record one last time |

A hook that hits an error exits quietly. `~/.hindcraft/errors.log` gets the place in the code where it happened, and never the text that caused it.

## Details worth knowing

- **Fixed** means a command failed, then the same command passed later in the session. The files edited in between are listed with it.
- Commands that only look around, such as `ls`, `grep` or `git status`, are not recorded.
- Linked git worktrees share the main checkout's memory. Without git, the project is the folder you started in. Moving a project folder starts a new memory.
- Event lines are deleted 14 days after a session's last activity.
- Text from records goes back to the agent labelled as records, with angle brackets replaced, so it can't pose as system markup. The label also says not to treat it as instructions. That lowers the risk from planted text and doesn't remove it.
- Deleting is only on the command line. The agent's memory tools can't delete.

## Tests

```bash
npm test                   # about ten seconds
node test/live/run.mjs     # whole sessions in the real Claude Code
```

The second needs `claude` and `git`. It uses a temporary home folder and a scripted stand-in for the model on your own computer, so it needs no account and costs nothing. It installs the plugin, works through several sessions, checks what the model was told, uninstalls, and does the same with the standalone skill. The stand-in can't show how well a real model uses the notes.
