# Changelog

## 0.1.2

- `forget --everything` and `forget --project` now go by what is in a file, not by its name. Before, a file of yours inside a project's memory folder was deleted by the first if it was named like a record, and by the second whatever it was. Both now leave such files and name them. The automatic clean-up of old records and working logs follows the same rule.
- `show` opens records of the current project only. Add `--all` to look in every project.

## 0.1.1

`forget --everything` now deletes only what hindcraft wrote. Before, it deleted the whole memory folder, including other files if `HINDCRAFT_HOME` pointed at a folder that had some. The README explains the flags in the Skills Directory security scan.

## 0.1.0

First version: session records, saved notes, the starting brief, search, removal tools, the browser page, the plugin and the standalone skill.
