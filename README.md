# hindcraft

**Your coding agent picks up where the last session stopped.**

hindcraft keeps a short record of each Claude Code session and gives the useful part to the next one: what was decided, what broke and what fixed it, which files changed, and what was left open. The memory is a folder of Markdown files on your computer. You can read them, edit them and delete them like any others.

<p align="center"><img src="docs/demo.gif" width="100%" alt="A first session fixes a refund bug. hindcraft writes a Markdown record of it. In a second session, the agent is asked where the work stopped and answers from the record."></p>
<p align="center"><i>The record and the text given to the second session are real output from hindcraft in Claude Code. The agent's replies are scripted for the recording.</i></p>

## What makes it small

- **Nothing runs in the background.** Hooks start, write a few lines and exit. Each took under a tenth of a second when tested, and about a quarter of a second to search 1,000 recorded sessions. There is no server, port or database.
- **No extra model calls.** Records are built from what happened, by plain rules. Your agent, which already knows the reasons, writes the lasting notes itself.
- **Nothing leaves your computer.** The code has no network calls and no analytics, and a test fails if either is added. What does reach your model is the starting brief, at most 3,500 characters (roughly 900 tokens), and whatever the agent looks up.
- **No dependencies.** Node.js 18.17 or newer is all it needs.

## Install

### As a plugin (recommended)

In Claude Code:

```
/plugin marketplace add aimwear23/hindcraft
/plugin install hindcraft@hindcraft
```

Start a new session and work as usual. The first one has nothing to recall; the second one does.

### As a skill

```bash
npx skills add aimwear23/hindcraft
```

This installs the skill and its command line, and records nothing yet. Ask your agent to *"turn on hindcraft recording"*. It adds the hooks to your Claude Code settings and keeps a copy of the old file. Pick one of the two routes, not both.

## A record

```markdown
---
id: s-44c9d1
started: 2026-12-24T04:39:47.874Z
branch: main
files: ["refund.js"]
---
# Refunds are a cent short on some orders.

## Asked
- Refunds are a cent short on some orders. Find out why and fix it.

## Changed
- `refund.js` (+1 -1)

## Fixed
- `node refund.test.js` failed with "AssertionError [ERR_ASSERTION]: 2499 == 2500", then passed after changes to `refund.js`

## Commits
- 18065ff Round refund lines to the nearest cent

## Left off
Each line was cut down to whole cents, and now it is rounded. The nightly export in jobs/export.js still cuts cents the old way, so that is next.
```

If you edit a record, hindcraft leaves your version alone. If you delete one, it stays deleted.

## Using it

Mostly you don't have to. When you want something, ask in your own words:

> *"What did we decide about rounding?"* · *"Remember that we deploy from the release branch."* · *"Forget yesterday's session."* · *"Pause hindcraft for this project."* · *"Show me everything it has on this project."*

- **At the start** of a session, the agent gets saved notes, the last session and a list of earlier ones.
- **When a request touches old work**, it gets a one-line pointer to that record, once.
- **When files move on**, a note about them is marked "changed since", so the agent checks before trusting it.
- **After a long conversation is compacted**, the session gets back its own list of what it had done.

Everything also works from the command line. With the skill installed for your account:

```bash
node ~/.claude/skills/hindcraft/scripts/hindcraft.mjs --help
```

`page` writes a single HTML file with search and filters, for reading it all in a browser.

## Privacy

**What is kept:** the start of each prompt, paths and line counts of edited files, commands that build, test, install, commit or run something, one line of the error when a command fails, commit subjects, and the start of the last reply. **What is not:** file contents, the output of commands that worked, web pages, and what other tools return.

**Keeping things out**

| To keep out | Do this |
| --- | --- |
| one message and the work that follows it | start it with `off the record` |
| part of a message | wrap it in `<nomem>…</nomem>`; commands and the reply in that turn are skipped too |
| some files, or a whole project | list paths in `.hindcraftignore`, written like `.gitignore`; a line with only `*` turns the project off |
| everything, for now | ask to pause it, or start Claude Code with `HINDCRAFT_OFF=1` |

**Secrets.** Text is cleaned before it is written. Known key formats, `password=`-style values, logins inside URLs, private keys, card numbers and long random strings become `[removed]`. Files such as `.env`, `*.pem` and `~/.ssh` are skipped, along with commands that name them. This catches a lot and cannot catch everything: a password that looks like an ordinary word gets through. If one does, `redact` blanks it out of every record.

**Deleting.** Ask your agent, or use `forget <id>`, `forget --match "text"`, `forget --since 3h`, `forget --project` or `forget --everything`. Each shows what would go before it does anything. The last two delete only what hindcraft wrote: files of your own in the same folders stay, and are named. Removing a file by hand works too.

**Where it lives.** `~/.hindcraft`, readable only by your user account. Set `HINDCRAFT_HOME` to move it. It is not encrypted, so it is as safe as your home folder. Projects are kept apart: commands stay in the project you are in unless you add `--all`, and the agent's memory tools stay there unless you turn on `searchAllProjects`.

## Security scan results

Skills Directory gives hindcraft an F. Its scanner looks for risky-looking patterns, and a tool that keeps records and filters out secrets has several. Here is what each one is, so you can check it yourself:

- **"Reads or references SSH private keys"** (`privacy.mjs`): this file lists names such as `id_rsa` and `.ssh/`, and the text that marks a private key, so that hindcraft can leave them out of its records. It does not open those files.
- **"Performs destructive filesystem operations"** (`hindcraft.mjs`, `store.mjs`, `util.mjs`): hindcraft deletes its own records, working logs, error log, settings and browser page, all inside its memory folder. That is `~/.hindcraft`, or the folder you set with `HINDCRAFT_HOME`. The `forget` command shows what would go and deletes only with `--yes`. If the folder also holds files that hindcraft didn't write, `forget --everything` and `forget --project` leave them there and name them. A folder of its own is still best, because hindcraft writes `config.json`, `page.html` and `errors.log` at the top of it.
- **"Reads environment variables"** (`hindcraft.mjs`, `hook.mjs`, `mcp.mjs`, `util.mjs`): it reads four, and none holds a secret: `HINDCRAFT_HOME`, `HINDCRAFT_OFF`, `CLAUDE_CONFIG_DIR` and `CLAUDE_PROJECT_DIR`.

The scripts are plain, unminified JavaScript in `skills/hindcraft/scripts`, and they make no network calls.

## Uninstall

`/plugin uninstall hindcraft@hindcraft`, or for the skill, ask your agent to turn hindcraft recording off and then remove the skill folder. Your notes stay in `~/.hindcraft` until you delete that folder.

## Settings

Optional, in `~/.hindcraft/config.json`:

| Setting | Default | Meaning |
| --- | --- | --- |
| `briefChars` | `3500` | most characters added at the start of a session |
| `nudge` | `true` | pointers when a request touches old work |
| `keepDays` | `0` | delete session records after this many days; 0 keeps them |
| `searchAllProjects` | `false` | let the agent's memory tools search your other projects |
| `ignore` | `[]` | path patterns to skip in every project |
| `paused` | `false` | stop recording and recalling everywhere |

## Good to know

- Search matches words, not meaning. "Login" won't find a note that only says "sign-in".
- A session is described by what it did. The reasons are in the notes the agent saves, so if a decision matters, say *"remember that"*.
- It works with Claude Code. Recording in other agents isn't supported yet.
- Tested on Linux with Node 18 and 22. macOS should behave the same. Windows is untested.

[How it works](docs/how-it-works.md) covers the hooks, the files and the tests. MIT licensed.
