---
name: convertigo-legacy-cli
description: Build or change a Convertigo project in the legacy YAML format (c8oProject.yaml, _c8oProject/**, js/**) as files on disk with the c8o command, without an MCP client. Use when the working directory is such a project and c8o is on the PATH, to check, sync, run and view it, read its guides and call the engine's reading and testing tools.
---

# Convertigo legacy projects with c8o

The project files are authoritative: edit them with your file tools, and `c8o` checks them, loads them in the engine,
runs and shows the project. No engine tool changes a project in this mode, but the marketplace import. `c8o help`
lists the commands.

## A new project, a library

- A new project starts from a marketplace template, never from files written from nothing:
  `c8o import template_ngxBuilderIonic --name <Project>` for an NGX app (`c8o marketplace --topic starter` lists the
  templates). Then work in the folder it prints: its files are the project. The `mobilebuilder_tpl_*` folders of the
  workspace are the Mobile Builder's own templates, never a project: `c8o check` and `c8o sync` refuse them.
- An app that calls a web API: `c8o guide yaml-editing/http-app` gives the YAML of the connector, the sequence and the
  page controls, since a template has none to copy.
- Before building a capability (CSV, PDF, chart, login, map...), search the marketplace for a library that provides it:
  `c8o marketplace <word>`. `c8o import <library>` imports it and adds its reference to the project: the import saves
  the project, so `c8o sync` first (it refuses otherwise), and read `c8oProject.yaml` again after it.

## The loop

1. Read (`rg`, `cat`) the file you change and the closest object of the same kind, then edit the files (the rules are
   below). Command output may reach you JSON-encoded: a `\"` you read is a `"` in the file. Write the characters, never
   their escapes, and anchor an edit on a line without quotes. `c8o where <name>` gives an object's file and lines.
2. `c8o sync` in the project folder: it checks the changed files, then loads the project in the engine only if they
   pass (`c8o check` checks and loads nothing).
3. Read every line of the answer:
   - `<file>: loaded`, then `<project>: reloaded.`: done.
   - `<file>: REFUSED`, then `<file>:<line>: error <RULE>: <cause>` and `| <the line>`: nothing was loaded, and the
     engine keeps the project of the last sync. Fix each line, then sync again.
   - `failed`: the check passed but the engine did not load the project: fix what the answer says, then sync again.
   - `unsaved`: the project has changes in memory that its files do not have; `c8o sync --force` lets the files win,
     and those changes are lost.
   - `unchanged`: no file changed since the last sync.
   A `js/*.js` file alone needs no sync: a sequence includes it at each run.
4. `c8o run <sequence> key=value key:=<json>` runs a sequence without a session (as a user: `c8o help run`): the payload
   as JSON on stdout, notes on stderr. `c8o call <sequence> k=v` calls it over HTTP as the app does, in a session kept
   between calls: sign in with the app's own sign-in sequence first, `--as <name>` for separate sessions, `--anonymous`
   for a public sequence, and `c8o session end --as <name>` frees a licence session. Never guess passwords or create
   accounts that were not asked for; if access fails, stop and report it.
5. `c8o lint` lists the known build and run pitfalls of the project, each with its fix. `c8o view` prints the app's
   viewer URL on its first line, then its compile errors: they point to generated files, so fix the YAML that
   generates them, never the generated file. Check the page in the browser; `c8o session cookie --as <name>` gives
   a session's cookies for `addCookies`.

Exit code: 0 ok, 1 refused or failed, 2 usage or connection error. Chain with `&&`; in a pipe, `set -o pipefail`.
`--json` gives the whole answer.
macOS: `sed -i ''`, `cat -vet` (no `cat -A`), `python3 -c` only.

## Prove a page in the browser

- Act on the references of the last snapshot; name a control by role and label, never a bare `ion-*` tag.
- After an action that calls the engine, wait for a text only the answer brings (not the title), then read.
- Prove a case in one script, returning only what you check. The snapshot joins texts that share a line: to prove
  a text is on its own line, read its element (`browser_evaluate`).

## Guides and tools

- The guides name engine tools. With c8o:

  | A guide says | Run |
  | --- | --- |
  | `project-reload` (its `status` and `errors[]`), `c8o_yaml_lint.py` | `c8o sync`: read its answer as above |
  | `requestable-execute` | `c8o run` |
  | `project-lint` | `c8o lint` |
  | `mobile-builder-open`, `mobile-builder-build` | `c8o view`, `c8o build` |
  | `palette-list`, `palette-describe` | `c8o palette [word] --target <qname>`, `c8o describe <class>` |
  | `marketplace-list`, `marketplace-import` | `c8o marketplace [word]`, `c8o import <entry>` |

- Another tool a guide names that reads (`databaseobject-tree-get`, `databaseobject-search`, `marketplace-describe`,
  `log-view`) runs as
  `c8o <tool> key=value`; the project is added. `c8o tools [word]` lists them, `c8o help <tool>` gives their
  arguments.
- A tool that changes a project (`databaseobject-tree-apply`, a generator, `project-js-set`, `project-save`) does not
  exist here: edit the files, then `c8o sync`. A specification that says "through the MCP" means through `c8o`.
- No sub-agent in this mode (`subagent-run`, `browser-verify`): build and prove the project yourself.
- `convertigo://guides/<path>` is `c8o guide <path>` (`c8o guide yaml-editing/sequence`); `c8o guides [word]` lists
  the guides.

## The rules of the files (guide yaml-editing)

{{YAML_EDITING}}

- Skill guidance version: `{{GUIDANCE_VERSION}}`.
