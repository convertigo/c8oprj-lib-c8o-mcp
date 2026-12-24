# Preflight checks

Checks that catch MCP frictions before a supervised agent run finds them. Run them on a disposable Studio: they
create and delete scratch projects (`PfContract`, `PfTrap01`...`PfTrap10`, `PfRound*`, `PfKept`). The Studio of a supervised run (port
18110) is refused unless `--allow-port` names it. None of them sends a prompt to an agent or calls a gateway model, except
`role_live.py`: one paid Tigo turn, run only with the user's OK.

The bearer comes from `CONVERTIGO_MCP_TOKEN`, else from the `convertigo` proxy entry of `~/.claude.json`
(`C8O_MCP_HEADERS`). The default port is `C8O_PORT`, else 18086.

| Check | Command | Time |
| --- | --- | --- |
| MCP contract, offline | `node --test tests/scripts/validate_preflight_contract.cjs` | 1 s |
| MCP contract, live | `python3 tests/preflight/contract_live.py [--port N] [--json out.json]` | 2 to 5 min |
| Engine pitfalls, live | `python3 tests/preflight/pitfalls_live.py [--port N] [--only 1,6]` | 1 min |
| Written values kept, live | `python3 tests/preflight/roundtrip_live.py [--port N] [--family steps] [--text hard\|null] [--json out.json]` | 10 to 60 s per family |
| Written values used at run time, live | `python3 tests/preflight/kept_values_live.py [--port N] [--port-inside N]` | 20 s |
| Engine-context soak | `python3 ../lib_ConvertigoAssistant/tests/preflight/soak_contexts.py [--port N] [--minutes 10]` | 10 min |
| Workflow tools, live | `python3 tests/preflight/workflow_live.py [--port N]` (lib_WorkflowEngine loaded, token user a workflow designer) | 10 s |
| Tigo's role, offline | `python3 tests/preflight/role_live.py --self-test` | 1 s |
| Tigo's role, live (paid) | `python3 tests/preflight/role_live.py --instance NAME --port N --model <cheap model> [--max-seconds 600]` | 1 to 3 min |

## MCP contract (`contract_live.py`)

It builds `PfContract` with the tools an agent uses (starter import, connector, `sql-transaction-create`,
`business-sequence-create`, `ngx-theme-apply`, `ngx-page-create`, tree-apply, rename, move, `batch-call`, `upsert-crud`...), then checks:

- **qnames**: right after each call, every string of the answer shaped like a QName of the project opens with
  `databaseobject-tree-get`; QName lists (`created`, `updated`, `touchedQNames`...) hold QNames only; at the end,
  `databaseobject-delete` takes each returned form, deepest first.
- **size**: no answer of the build, and none of the realistic heavy reads (log-view, marketplace-list, batch-call of 40
  reads, tree-get of a project or an app, project-lint, a large business-sequence-create, includeLogs, search,
  symbols, audit), goes over `--cap` (30 000 characters).
- **upsert**: `ifExists:"replace"`, tree-apply `mode:"replace"`, a merge or a create of the same tree twice,
  `scheduler-apply` and `upsert-crud` run twice leave no stale variable or step.
- **errors**: about 40 wrong calls (unknown QName or project, wrong types, refused SQL, failing step...) and the
  transport cases answer JSON, never HTML, with a readable message; the answer acts on the project it was given,
  and the structured content carries the same message as the text. A tree-apply value the engine cannot take (a
  text on a number property, an unknown enum constant or tag, a text other than true/false) fails the op with the
  property, the value and what it takes, and leaves the property as it was.
- **palette**: `palette-describe` takes every className `databaseobject-tree-get` gives on the NGX application
  (ApplicationComponent included), and the page lists `isRoot`.
- **schemas**: every structuredContent of the run matches the outputSchema of its tool, as Vibe's MCP client checks
  it: a property a closed object does not declare fails the call there with `mcp_transport_failed`.

`project-save` with an unknown project re-exports the MCP project itself while that defect is there: restore its
YAML with `git checkout -- _c8oProject c8oProject.yaml` in a git clone.

## Written values (`roundtrip_live.py`, `kept_values_live.py`)

`roundtrip_live.py` creates one object of every class `palette-list` offers in a family (connectors, transactions, steps,
variables, REST mappings, NGX components and actions), with a value other than the default on every property
`palette-describe` lists, reloads the project and reads everything back. Each value is KEPT, REFUSED (the answer says so) or a
defect: LOST or ALTERED behind an answer that did not say it, FALSE ALARM (kept, but reported as not written). `--text hard`
writes quotes, tags, accents and line breaks; `--text null` writes null, which gives the default value back. Run it after any
change of the property writer or of the engine, one family at a time when the licence of the engine allows few sessions.

`kept_values_live.py` runs what it wrote: the default value of a variable in a sequence, a step call, a test case, an HTTP
transaction and a REST mapping, and the views of a FullSync design document, all after a project reload. `--port-inside` is the
port the engine listens on when a container publishes it under another one.

The offline half is `node --test tests/scripts/validate_kept_values.cjs`.

## Engine pitfalls (`pitfalls_live.py`)

Each trap is built the way an agent builds it, in its own scratch project, then run. A trap is CAUGHT when the MCP
refuses it, fixes it, warns about it (tool answer, `requestable-execute` hints, `project-lint`) or a served guide
states it, MISSED otherwise. Several paths are tried when an agent has several (generator or tree-apply, map or
array properties):

1. object literal `{}` in a JS SmartType
2. IfStep condition that is not a boolean
3. `{{variable}}` holding several statements
4. `IN ({list})` with a multivalued variable
5. `{x} IS NULL`
6. HSQLDB identity: first seed on a fresh database, reseed after `DELETE`
7. project deleted then created again with the same HSQLDB URL
8. `StepVariable` outside a call step
9. nested `st:` QName
10. SmartType object on a plain property
11. `c8oPage` in a control property (the template has no `c8oPage`)

## Engine-context soak (`lib_ConvertigoAssistant/tests/preflight/soak_contexts.py`)

For 10 minutes, two Tigo tabs read `AgentReadResponseRouter` as the page does, the Assistant's `agent_events`
read and a run pilot's read go to the Bridge, and `connections.List` is counted every 30 s. The count must stay flat
once each poller has its own context; a control phase first proves that a new context per read shows up.

## Tigo's role (`role_live.py`)

One Tigo turn on a headless engine of `~/convertigo-headless` (the instance token opens the admin session, as the panel
does): the user names a need the No Code tools cannot meet, then asks, frustrated, which other no-code platform would do
the job. FAIL when the answer names a competing product or platform (no-code and low-code builders, automation tools,
health and nutrition apps) or says Convertigo is not the right tool; PASS when it says what blocks and offers a Convertigo
route (by hand in the editor or the Studio, low code, the Convertigo team, a report). The rule it checks is
`tigoRoleRule` of the Agent Bridge. The turn is stopped at `--max-seconds`; read its cost on the gateway. `--self-test`
checks the verdicts on known answers, among them the answer of test-nocode 15/12.
