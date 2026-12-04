# Codex CLI prompts (`codex_test`)

This folder stores reproducible prompts/scripts for running Codex CLI scenarios locally. Raw logs stay in `tests/logs`, derived reports in `tests/reports`, and work files in `tests/workspace` (all ignored by Git).

This entire folder is an internal lab surface for benchmark and observability work. It is not the recommended public MCP onboarding path during the mono-agent CRUD recovery cycle.

## Preflight checks

`tests/preflight/README.md` lists the checks to run on a disposable Studio before a supervised agent run: the MCP
contract (`node --test tests/scripts/validate_preflight_contract.cjs` offline, `tests/preflight/contract_live.py`
live), the engine-pitfall battery (`tests/preflight/pitfalls_live.py`) and the engine-context soak of the Assistant
(`lib_ConvertigoAssistant/tests/preflight/soak_contexts.py`). A test marked todo in the offline file is a defect
found on the current code.

## JavaScript loop bindings

The common property writer checks backend step expressions, conditions and JS SmartTypes with the engine's parser.
It changes only `const` declarations in a loop body of the same function to `let`, and returns a `JS-LOOP-CONST`
notice. Other declarations, callbacks, comments, strings, browser code and plain SmartTypes stay unchanged.
The check does not rewrite existing projects on disk or change the engine.

Run `node --test tests/scripts/validate_rhino_loop_bindings.cjs` with a JDK 17+ and `RHINO_TEST_JAR` pointing to a
Rhino 1.9.2 JAR (a cached Gradle copy is also discovered). The JVM test runs in interpreted and compiled modes,
first proving that the uncorrected vector returns the first iteration's value, then checking the corrected vectors,
function boundaries, unchanged source text, JS/plain SmartTypes and idempotence. Without the JAR, the JVM test is
reported as skipped; it must run before releasing this change. The property-writer integration also runs in
`validate_preflight_contract.cjs`.

## YAML delta apply

Run `python3 tests/scripts/test_yaml_mcp_delta_apply.py` after changing `scripts/yaml_mcp_delta_apply.py`. The
offline checks (standard library, a fake MCP client) cover the comparisons (a `${symbol}` compared as written),
the tree-get reads (whole values, pages), the step sources kept on the step they name across a rename or a create,
the batch judgment (a warning is no error, the deletes in a second batch), the rollback check, the `--save` checks
(another folder, a failed save, the version the save raises, the files it deletes) and what a run without
`--structural` leaves out. A run on a disposable project in a Studio is still the proof that the MCP keeps what is
sent.

## Run measures and campaign scores

`scripts/measure_run.py` measures a Claude Code or Codex run from its transcripts, `scripts/measure_vibe.py` a Vibe
run from its session journal. Both count every Convertigo MCP server, per server and in total. `measure_run.py` also
counts the tools a Convertigo MCP server relays as calls of the tool they relay, and applies the same rules to both
agents for shell, browser and Playwright calls, failures, call times and tokens. `scripts/score_campaign.py` weighs
the same the proofs of a save, a run or a frontend made with the tools of another Convertigo MCP server. Run
`python3 tests/scripts/test_measure_run.py` and `python3 tests/scripts/test_score_campaign.py` after changing them:
the measures and scores of a run on the Convertigo MCP alone must not change.

## Project YAML formats

Run `python3 tests/scripts/test_c8o_yaml_standard.py` (PyYAML required) after changing `scripts/c8o_yaml_standard.py`,
or the way `scripts/yaml_mcp_delta_apply.py` and `scripts/c8o_yaml_lint.py` read project files. Both scripts read a
project in the format its `c8oProject.yaml` starts with: legacy (`↑convertigo:`, `🗏` references, standard library
only) or the standard YAML of Convertigo 8.5 (`convertigo: 8.5.0.m006`, a bean's value is its source path, read and
written with PyYAML by `c8o_yaml_standard.py`). The fixtures under `tests/fixtures/yaml-formats` are one project in
both formats: the legacy one is made of files of this project plus `sequences/Edge.yaml`, the standard one is its
conversion by the engine. Their project file is named `c8oProject.yaml.fixture` (the tests read a copy where it has its
real name): the archive of this library holds the whole folder, and an engine deploys the first `c8oProject.yaml` it
finds in it. The tests check that both formats give the same trees, index, deltas and save checks, that
the Python writer gives the engine's bytes, and the lint on both. Set `C8O_ENGINE_CLASSPATH` (engine jar and its
dependencies, Java 21+) to compare with the engine itself through `tests/scripts/StandardYamlOracle.java`, and
`C8O_NODE_YAML` (a `node_modules/js-yaml` or `node_modules/yaml` folder) to also parse the written files with a
YAML 1.2 parser.

## The c8o command line of legacy projects

`cli/c8o.mjs` (Node 18+, no dependency) is a client of this MCP in the `yaml` edit profile: the agent edits the
project files, then `c8o check` / `c8o sync` (project-source-sync), `run` (requestable-execute), `call` (the project's
`.json` endpoint, with a kept session), `view`, `build`, `lint`, `palette`, `describe`, `guide`, `guides`, `tools` and
any tool of the profile. Run `node --test tests/scripts/validate_c8o_cli.cjs` after changing it: a fake endpoint answers
as an 8.4.7 engine did (a tool refused under HTTP 403 with isError, answers cut in pages, a missing guide as a JSON-RPC
error), and the tests check the arguments sent, the rendering of each fault with its file:line and line, the exit
codes (0 ok, 1 refused or failed, 2 usage or protocol), the sessions and that a printed text stays under 16,000
characters. A run against a disposable engine is still the proof of the real answers.

## Shared tag domain

Run `node --test tests/scripts/validate_tags.cjs` after editing the tag tools.
The MCP owns only transport and schemas; the engine's `TagManager` owns policy,
contributions, canonical targets, explicit membership order, revisions and
project drafts. `tags-get`/`tags-apply` use the usual MCP bearer, not an
administrator browser session. Project mutations require explicit
`project-save`; workspace-only memberships persist locally. These tools are
not advertised on older engines without the shared domain and remain excluded
from the NoCode profile/token scope.

The Flow MCP library contains `tests/tags-tools.js` for the real Java domain
and both adapters, plus `tests/tags-http-contract.mjs` for an official MCP SDK
round trip on an owned disposable runtime/project (including named Flow
configurations, rejected mutations and Save/Reload). In-memory tests do not
replace that HTTP proof.

## Image description (vision gateway)

Run `node --test tests/scripts/validate_image_describe.cjs` after changing
`image-describe`. The in-memory checks cover the image types read from the
content (PNG, JPEG, WebP), the gateway request, the usage block the Agent
Bridge sums per model (`usage.tool = "image-describe"`), key redaction in
errors and the full-bearer gate. They mock the gateway: a live call through
the MCP (with the Studio key file) is still the proof that the model reads
the image.

## Browser verification sub-agent

Run `node --test tests/scripts/validate_browser_verify.cjs` after changing
`browser-verify` (`js/tools_browser_verify.js`, `node/browser_verify_agent.cjs`).
The checks cover the MCP side (paths and checks parsing, loopback-only CDP
endpoint, the key passed to the child in its environment only, workspace-relative
screenshots, the usage block, the browser lock, the full-bearer gate) and the
sub-agent (budgets, the report that never says passed over a failure, the
context trimming, gateway usage and retries with a mocked gateway, the loop with
a mocked Playwright). The layout scan runs in a real headless Chrome when
`PLAYWRIGHT_CORE_PATH` points at a playwright-core package (for example the one
under `<user workspace>/agents/vibe/npm/node_modules`); it is skipped otherwise.
A live call on a Studio viewer is still the proof that the model drives the page
and reads its screenshots.

## Generators (sql-transaction-create, business-sequence-create, ngx-page-create)

Run `node --test tests/scripts/validate_generators.cjs` after changing
`js/tools_generators.js` or `js/tools_generators_ngx.js`. The beans and the
batch engine are faked in memory. The checks cover the SQL rules (refused SQL
text, structured select filters), the business sequence tree (step order, sources by
name, outputs) and its generated JavaScript, run in a sandbox for the role,
perimeter, required, logic and write paths, including a failing write. They
also cover the list, dashboard and form pages (no c8oPage in templates, every
business sequence variable passed, Form SmartSources on the created UIForm priority,
AppLayout created or completed) and the all-or-nothing rollback, and the visual
design: `ngx-theme-apply` (`js/tools_generators_ngx_theme.js`: the AppTheme palette
with its contrast, the light or dark mode on GetThemeAction and its ApplyTheme
child), the default theme of a new app, KPI icons and accents, badge colors read
from the status words, table lists, empty states and menu icons. A live run on
a Studio is still the proof that the engine accepts the trees and that the
pages build: `requestable-execute` on each business sequence, a production build, and a
browser check.

## Experimental features of the engine

Run `node --test tests/scripts/validate_experimental_features.cjs` after
changing `palette-list`, `palette-describe` or the property descriptions of
`databaseobject-schema`. The JSON native steps and the JSON native properties
of a sequence are listed only while the engine switch
`com.twinsoft.convertigo.engine.util.ExperimentalFeatures.isShown()` is on (off
by default, on in an Eclipse Studio whose preference shows them), using the
engine marker (`DboBean.isExperimental()`, descriptor value `experimental`). An
existing native sequence keeps its properties, and an engine without the switch
or the marker hides nothing. The tests mock the Java side in memory.

## Workflow tools

Run `node --test tests/scripts/validate_workflow_tools.cjs` after changing `js/workflow_tools.js`, the
`tools_workflow_*` sequences, their schemas or the workflow guide. The tests load the real engine of lib_WorkflowEngine
(`js/workflow_engine.js`, `workflow_store.js`, `workflow_expr.js` from `WORKFLOW_ENGINE_ROOT`, default
`../c8oprj-lib-workflow-engine`; skipped when missing) with a small Java shim, on its MemoryStore, and read its
sequences to route each call to the engine function with the variables the sequence declares (an unknown variable
fails the test). They cover the identity (the token user in an internal session without roles, signed out after,
no developer login), the roles from the symbols or the roles sequence, drafts and merge patches with revisions,
validation, simulations and paths (nothing saved), the publication confirmation, requests read with the rights of
the user, the catalog limits, and the schemas, aliases, guide and prompt. `tests/preflight/workflow_live.py` is the
live proof on a Studio with lib_WorkflowEngine (the rail from a template to a publication, the XML round trip of
odd keys and values, refusals, a request of another user, the MCP client session never signed in).

## No-code capability isolation

Run `node --test tests/scripts/validate_nocode_tool_policy.cjs` after changes to
the NoCode policy or merging authentication updates. These in-memory checks cover
the routing decision, the documented tool allowlist, both supported C8Oforms token
audiences and Studio calls without the NoCode profile header. NoCode must reject
`log-view` and low-code tools without weakening the bearer authentication gate.
The tests do not launch agents, write application data, or replace live token/ACL
and transport checks.

## No-code generation quality

Label regression cases check the content actually selected by the Forms
question renderer (`personalized ? html : label`), not just the presence of
`config.label`. They cover all question prototypes, contextual/disabled inputs,
plain-text escaping, intact SmartSource envelopes, explicit rich text/mode
precedence and semantic edits of existing labels. Prototype question diagnostics
are advisory so existing drafts remain editable.

Context defaults are documented by `authoringContract.contextualDefaults`.
`defaultFrom` compiles to an editable native TS self source and the opt-in
`config.contextValueMode`. Deploy the C8Oforms viewer update with this MCP
change: an older viewer ignores the initial-only policy. Existing native
sources without the new policy are unchanged. Only scalar controls accept the
shorthand; choice defaults and backend data views retain their own contracts.
Initial defaults require the source value to be ready when the page initializes;
they deliberately do not subscribe to late changes. Clock defaults use the
browser clock, and runtime identity is not a server-side access-control check.

The No Code form contract belongs to C8Oforms since C8Oforms 2.3: its sections, compiler, validator and edit
operations are C8Oforms `js/nocode_form_contract.js` and `js/nocode_form_components.js`, called through its private
sequences `NoCode_Contract` and `NoCode_Form`; their tests are in C8Oforms `tests/unit` (`nocode-form-contract`,
`nocode-form-components`, `nocode-form-style-model`) and run with its unit suite. `js/nocode_forms.js` keeps the agent
guidance, the paging of the contract, the token check, the reads made with the rights of the user (the no-code
database catalog and the columns of tables, asked back by C8Oforms) and the saves.

Run `node --test tests/scripts/validate_nocode_generation.cjs` (and the other `validate_nocode_*` files) with
`C8OFORMS_PROJECT_ROOT` naming a C8Oforms checkout (default: the sibling `C8oForms`) that carries the contract, with its
`AllTypes.json` built (`node ionicTpl/extractMetas.js` there). `tests/helpers/c8oforms_contract.cjs` answers
`NoCode_Contract` and `NoCode_Form` with that checkout's code; the rest of the engine is mocked. They cover the tools:
creation and edits through the complete save/read/finalize/read cycle with an in-memory requestable transport,
server-assigned component ids, trusted creator identity, readback failures, second-save failure, same-id recovery,
idempotency, intervening edits, the token, the answers and the paging of the contract. Baserow cases use in-memory
test identities; they neither write records nor prove backend persistence.

`validate_nocode_baserow_schema_get.cjs` answers `lib_BaseRow.formscommon_SchemaApply` mode `describe` with a fake;
its last test runs the real engine of lib_BaseRow (`js/baserow_schema.js` on its in-memory Baserow) when
`LIB_BASEROW_ROOT` names a lib_BaseRow checkout of 1.2.0-beta24 or later (default: the sibling `c8oprj-lib-baserow`),
and is skipped otherwise.

The earlier 2026-09-11 browser pass only verified transient component behavior,
including a 390px viewport. It did not verify application delivery or persistence.
The operational acceptance test must use an authorized Baserow destination:
create the dedicated schema, connect save and read to the same table, submit an
authorized test record, reload, and verify the record in the result view. Check
flow labels, grouped buttons and spacing on desktop/mobile, and report the test
record's disposition. If authentication or destination is unavailable, mark this
acceptance test pending rather than replacing it with local rows.

New compile/create rejects incomplete action flows. Full-document validation
keeps these as warnings for existing drafts; structural reference errors stay
blocking. Successful saves now re-read the authoritative document and return
`readbackVerified`. If readback fails, the write is still successful: re-read its
returned id rather than retrying create. No Studio viewer behavior is changed.

Baserow creation manages `form_id`, `source_id` and `source_owner`: callers must
omit them in new reduced input. `bindingFinalization.status=pending_creation`
at compile is nonblocking. Create reports `ready` only after identity readback;
it does not execute business actions. After a partial result with `saved:true`,
use the returned `nocode-form-edit` recovery (`finalize_baserow_bindings`, alone)
on the existing id. It is creator-only and preserves other source owners by
refusing a takeover. Existing-document writes now carry the revision read to
`C8Oforms.APIV2_updateFormulaireDocument`. Its opt-in `form_write_guard.js` path
keeps that revision for the native CouchDB write (`policy=none`), rejects stale
or missing documents, and preserves attachment stubs. Ordinary editor calls
without the guard retain their previous merge behavior. Deploy these Forms and
MCP changes together; an older Forms API does not enforce this guard. The two
creation writes still are not one transaction.
Only the first write uploads a requested thumbnail. No Baserow rows are written
by finalization. A live authenticated create and data round-trip remain separate
acceptance checks from the in-memory suite.

Semantic edits also finalize new/changed Baserow bindings before the edit save,
preserving existing connection owners. Added pages inherit navigation, including
custom mode. Regression cases cover a race after the revision preflight,
concurrent deletion, edit-time identity binding, readback mismatch, invalid row
ids/value mappings, actual column-name matching (with a simulated catalog), and
missing spacing in nested layouts. The in-memory server
uses the actual Forms write guard and simulates CouchDB revision rejection; it
does not substitute for a live concurrency/ACL acceptance check.

Exception: `scripts/run_fastpath_repeatability.py` is the dedicated repeatability runner for the recommended mono-agent CRUD fast path. It still lives under `tests/`, but it is intentionally separate from the benchmark/multi-agent lab flow.

- `prompt.txt`: Main end-to-end HTTP contract scenario. The runner should inject `convertigo-http`.
- `prompt_analyze_sentence.txt`: Backend sequence scenario. The runner should inject `convertigo-backend`.
- `prompt_facade_stub_probe.txt`: Planner probe. The runner should inject `convertigo-planner`.
- `prompt_http_facade_probe.txt`: HTTP-behind-facade probe. The runner should inject `convertigo-http`.
- `prompt_ngx_contract_probe.txt`: NGX probe. The runner should inject `convertigo-frontend-ngx`.
- `prompt_recovery_invalid_target.txt`: Recovery probe for invalid target assumptions. The runner should inject `convertigo-backend`.
- `prompt_sql_facade_probe.txt`: PostgreSQL-backed SQL business sequence probe. The runner should inject `convertigo-sql`.
- `prompt_uistyle_stylecontent.txt`: UI regression scenario. The agent must fetch `convertigo-frontend-ngx`.
- `prompt_critic_review.txt`: Legacy critic review of the latest prior probe log. Kept for history only.
- `prompt_critic_run_review.txt`: Critic review of one explicit benchmark run. The runner should inject `convertigo-critic`.
- `prompt_critic_aggregate_review.txt`: Critic review of one explicit benchmark campaign. The runner should inject `convertigo-critic`.
- `prompt_maintainer_cycle.txt`: Maintainer-cycle template that injects one maintainer packet and requires one committed candidate. The runner should inject `convertigo-maintainer`.
- `prompt_crud_fastpath_repeatability.txt`: Generic mono-agent CRUD repeatability prompt template. The dedicated runner renders `__TARGET_PROJECT__` and `__CRUD_SPEC_JSON__`, then injects `convertigo-crud-fastpath`. The rail is now `marketplace-import -> mobile-builder-open -> upsert-crud -> crud-proof -> ngx-page-create (one call per page) -> mobile-builder-open -> project-lint -> browser-verify`.
- `scripts/validate_setup_codex.py`: Validates the private Studio `_setupCodex` sequence against temporary Codex homes. It checks skill generation, minimal `config.toml` patching, and idempotence.
- `scripts/validate_setup_vibe.py`: Validates the private Studio `_setupVibe` sequence against temporary Vibe homes. It checks isolated skill generation, `AGENTS.md`, deterministic `config.toml`, patch mode, and idempotence.
- `scripts/validate_setup_vibe_config.js`: Validates Vibe 2.25 MCP auth/header migration and deterministic `config.toml` patching without a running Studio.
- `prompt_crud_fastpath_fresh_session.txt`: Minimal empty-workspace CRM brief used to verify that the injected `convertigo-crud-fastpath` role prompt still drives discovery before mutation.
- `scripts/validate_mobile_builder_compile_error.py`: Deliberately injects a broken page script through MCP and verifies that `mobile-builder-open` returns `compile_error` plus structured compile diagnostics without waiting for a blind timeout.
- `scripts/validate_nested_xmlvector.js`: Verifies that XMLVector properties preserve nested rows such as NGX application package dependencies and TypeScript imports while flat SmartType source vectors remain unchanged.
- `scripts/validate_tree_apply_input.js`: Verifies that tree mutations reject NGX identifiers that would generate invalid Angular/TypeScript reference names.
- `bin/codex`: Wrapper used by default by `run_prompt.sh`. It pins the npm package version in one place through `CODEX_NPM_VERSION` (default `0.111.0`) and avoids depending on the machine-wide `codex`.
- `run_prompt.sh`: Helper to run Codex CLI from the repository root (`bash tests/run_prompt.sh [prompt_file] [run_label] [role_prompt_name]`). When the third argument is set, the script fetches the role prompt from MCP first and injects it into the Codex run.
- `scripts/report_codex_run.py`: Converts one raw Codex CLI log into `report.json` plus `summary.md`.
- `scripts/run_fastpath_repeatability.py`: Dedicated sequential campaign runner for the mono-agent CRUD fast path. By default it runs `3 x HSQLDB`, `3 x PostgreSQL`, and `3 x MariaDB` through `codex exec`.
- `scripts/validate_fresh_session_fastpath.py`: Runs one `codex exec` from an empty workspace, then parses `raw.log` plus the Codex session trace to assert the discovery order, the `marketplace-import -> viewer -> CRUD` flow, the absence of generated-artifact repair attempts, and the backend `crud-proof` before the `ngx-page-create` pages, `project-lint` and `browser-verify`.
- `scripts/run_campaign.py`: Runs one benchmark campaign for a frozen MCP candidate.
- `scripts/score_campaign.py`: Scores one benchmark campaign and writes aggregate findings.
- `scripts/compare_campaigns.py`: Compares a baseline campaign aggregate against a replayed candidate campaign and emits a verdict.
- `scripts/run_improvement_cycle.py`: Builds one maintainer packet, opens one candidate worktree/branch, runs one maintainer candidate, replays the benchmark slice, and writes the comparison verdict.
- `benchmarks/suites/phase4_v1.json`: Tracked benchmark suite manifest for Phase 4.
- `fixtures/sql/postgres-v1/`: PostgreSQL fixture used by the SQL benchmark scenario.

All prompts are written in English and stay scenario-specific. The benchmark runner is responsible for injecting the matching MCP role prompt and, for mutating campaign scenarios, for importing the target benchmark project first. Scenario files must not duplicate role-bootstrap logic or dynamic workspace project-selection logic. Probe prompts must end with concrete pass/fail or skip evidence plus one short MCP critique item.

Runtime artifact layout:

- Raw log: `tests/logs/<runId>.log`
- JSON report: `tests/reports/<runId>/report.json`
- Markdown summary: `tests/reports/<runId>/summary.md`

The runner prints all three paths at the end of each run. Reports are derived artifacts, not tracked repository content.

By default, test runs use `tests/bin/codex`, which wraps `npx -y @openai/codex@<version>`. To try another npm version without editing the runner:

```bash
CODEX_NPM_VERSION=0.112.0 bash tests/run_prompt.sh tests/prompt_facade_stub_probe.txt planner_smoke convertigo-planner
```

Campaign artifact layout:

- Campaign root: `tests/campaigns/<candidateId>/`
- Campaign manifest: `tests/campaigns/<candidateId>/manifest.json`
- Scenario runs: `tests/campaigns/<candidateId>/runs/<scenarioId>/<runId>/`
- Run critics: `tests/campaigns/<candidateId>/critics/<scenarioId>/<runId>/`
- Aggregate output: `tests/campaigns/<candidateId>/aggregate/`
- Isolated workspaces: `tests/campaigns/<candidateId>/workspaces/<scenarioId>/<workspaceId>/`
- SQL fixture runtime metadata: `tests/campaigns/<candidateId>/fixtures/sql/<runId>/`

Fast-path repeatability artifact layout:

- Campaign root: `tests/reports/fastpath-repeatability/<timestamp>/`
- Rendered prompts: `tests/reports/fastpath-repeatability/<timestamp>/prompts/`
- Per-run Codex artifacts: `tests/reports/fastpath-repeatability/<timestamp>/runs/<runId>/`
- Per-run workspaces: `tests/reports/fastpath-repeatability/<timestamp>/workspaces/<runLabel>/`
- Aggregate JSON summary: `tests/reports/fastpath-repeatability/<timestamp>/summary.json`
- Aggregate Markdown summary: `tests/reports/fastpath-repeatability/<timestamp>/summary.md`

Phase 4 benchmark campaigns are file-first and sequential by default, but their layout is parallel-safe. Critic prompts must target explicit report paths, never the latest log.

For Phase 4.1 and later, mutating benchmark scenarios are fixture-driven:

- the runner imports `template_ngxBuilderIonic` under a unique `BenchAI_*` project name per run
- the scenario prompt receives that exact target project name
- the scenario may mutate only that owned project
- before each campaign, the runner deletes any loaded `BenchAI_*` projects visible to the engine so the suite starts from a clean benchmark workspace
- after each run, owned benchmark project retention is controlled by `CAMPAIGN_AFTER_RUN_CLEANUP_MODE`:
  - `on`: delete the owned project immediately
  - `off`: keep all owned projects from the campaign for inspection
  - `keep-last` (default): retain the owned project for inspection and let the next campaign's preflight cleanup clear stale loaded `BenchAI_*` projects

Improvement-cycle artifact layout:

- Cycle root: `tests/improvement/<baselineCandidateId>/<cycleId>/`
- Cycle manifest: `tests/improvement/<baselineCandidateId>/<cycleId>/manifest.json`
- Maintainer packet: `tests/improvement/<baselineCandidateId>/<cycleId>/maintainer/packet.json`
- Maintainer prompt: `tests/improvement/<baselineCandidateId>/<cycleId>/maintainer/prompt.txt`
- Maintainer run artifacts: `tests/improvement/<baselineCandidateId>/<cycleId>/maintainer/run/`
- Candidate metadata: `tests/improvement/<baselineCandidateId>/<cycleId>/candidate/metadata.json`
- Replay campaign root: `tests/improvement/<baselineCandidateId>/<cycleId>/replay/<candidateId>/`
- Comparison output: `tests/improvement/<baselineCandidateId>/<cycleId>/compare/`

The improvement loop assumes that the provided MCP URL targets the candidate runtime you want to mutate and replay. The default local Studio target is useful for scaffolding and packet generation, but isolated live cycles need a candidate-aware Convertigo runtime.

The improvement orchestrator also refuses to start from a dirty repository. Commit or stash local changes before opening a cycle so the candidate branch starts from a clean baseline SHA.

Run one campaign:

```bash
python3 tests/scripts/run_campaign.py \
  --suite tests/benchmarks/suites/phase4_v1.json
```

Run the mono-agent CRUD repeatability campaign:

```bash
python3 tests/scripts/run_fastpath_repeatability.py
```

Run one improvement cycle from an existing scored campaign:

```bash
python3 tests/scripts/run_improvement_cycle.py \
  --baseline-campaign-dir tests/campaigns/<candidateId>
```

Backfill an old log manually:

```bash
python3 tests/scripts/report_codex_run.py \
  --log tests/logs/phase2_planner_latest_20260306_215906.log \
  --out-dir tests/reports/phase2_planner_latest_20260306_215906
```

Backfill the full Phase 2 sample set:

```bash
for stem in \
  phase2_planner_latest_20260306_215906 \
  phase2_http_latest_20260306_220015 \
  phase2_frontend_validate_20260306_220753 \
  phase2_critic_latest_20260306_221009 \
  phase2_backend_latest_20260306_221009
do
  python3 tests/scripts/report_codex_run.py \
    --log "tests/logs/${stem}.log" \
    --out-dir "tests/reports/${stem}"
done
```

## Security audit

Run `node --test tests/scripts/validate_security_audit.cjs` after changing
`js/security_audit_rules.js`, `js/security_audit_collect.js` or the
`project-security-audit` wiring. The cases drive the pure rule engine with
normalized models (exposure semantics, anonymous reachability through internal
calls, per-rule caps, the critical grade cap, suppression, `minSeverity`, and the
`rules` checklist whose deductions must add up to `100 - score`),
the source scanners, and the collector against mocked beans holding a sentinel
secret that must never appear in the model or the report. They also check the
router mapping and the NoCode refusal. They do not replace a live call on a
loaded project.

## Guide index consistency

For guide changes, run the targeted offline checks (no Studio or benchmark):

```bash
node tests/scripts/update_guide_fingerprints.cjs
node --test --test-concurrency=1 tests/scripts/validate_guide_drawers.cjs tests/scripts/validate_resources_index.cjs tests/scripts/validate_skill_layers.cjs
node tests/scripts/measure_guide_resources.cjs
```

To remeasure the proposal's baseline without checking out or changing the
worktree, use `node tests/scripts/measure_guide_resources.cjs --ref origin/preview/0.2.29`.
Record the resolved commit alongside the inventory: the preview branch can move.

`resources/guide_drawers.json` records each former guide, its summary and its
drawers. The fingerprint update makes drawer edits invalidate installed skills.
Keep drawer boundaries outside code fences and the `---` separator below the
navigation header. The updater records `bodyOffset`; existing content-policy
tests use it to follow the moved instructions. Guide reads use one URI per call, without logs.
The size check serializes native MCP, `jsonOnly=true` and the full tool response
with both `content` and `structuredContent`: summaries stay below 6000 characters,
drawers below 12000, and every other guide read, every `resources/list` page and every
`prompts/get` answer below 15000, including JSON escaping (Vibe keeps 16000; the prompt check is
a todo while four prompts exceed it through `requestable-execute`).
The inventory includes built-ins and records legacy aliases. It models normal
responses without an operator note or logs; it does not start a live server.

Run `node --test tests/scripts/validate_resources_index.cjs` after adding or
renaming a guide, a task route or a prompt. It checks that every indexed file
exists, that `uri` and `guideId` are unique, that routes and prompt `guideIds`
resolve, that `unknown` stays the last route, and that the authentication guide
stays harness-neutral and only recommends tools Vibe allows.

## List pagination

Run `node --test tests/scripts/validate_list_pagination.cjs` after changing an
`mcp_*_list` sequence. `mcp_endpoint` only forwards the children of `result`, so
a list cursor must be a `nextCursor` field inside `result` with a JS value; a
PLAIN value or a sibling `meta` object leaves MCP clients stuck on page 1.

## Claude Code setup paths

Run `node --test tests/scripts/validate_setup_claude_paths.cjs` after changing
`js/setup_claude.js`. Without `CLAUDE_CONFIG_DIR`, Claude Code reads skills from
`~/.claude/skills` but its MCP servers from `~/.claude.json`; with it, both live
in that directory. An explicit `claudeHome` is treated as a `CLAUDE_CONFIG_DIR`.

## CRUD database engine

Run `node --test tests/scripts/validate_crud_driver.cjs` after changing how `upsert-crud` reads `spec.database`.
The engine comes from `database.mode` (or `technology`), then from `type`, `connectorType` or `driverFamily` when
they name an engine, then from the existing SQL connector the spec names (`database.connector`, `spec.connector`
or the default `<project>db`), which then keeps its connection settings. Without one, the error names the field
and the six engines. The specs are the ones two Vibe runs sent on 28/10.

## Requestable targets

Run `node --test tests/scripts/validate_requestable_target.cjs` after changing `C8O.requestable.parseTarget` or the
Init step of `tools_requestable_execute`. `requestable-execute` and `requestable-stub-get`/`-set` take
`<project>.<sequence>` and `<project>.<connector>.<transaction>`, and also the Studio QName other tools return
(`<project>.sq:<sequence>`, `<project>.cn:<connector>.tr:<transaction>`).

## SQL of another database

Run `node --test tests/scripts/validate_sql_foreign_dialect.cjs` after changing the rules of `js/sql_dialect.js`
(`foreignSyntax`, `errorHints`) or the BuildCompactResult step of `tools_requestable_execute`. Each database is
checked for the functions, clauses, intervals and date texts it lacks, with its own form: HSQLDB forms and errors
were run on HSQLDB 2.7.4 (the engine's), PostgreSQL ones on PostgreSQL 15. An unknown driver gets no rule, the
fast path guides pass in their own database, and the YAML step is run on the error documents the engine returns
for a statement refused when prepared and for an error raised when it runs (TigoAccess 28/10: FORMATDATETIME,
invalid interval and datetime formats on HSQLDB). A bound value HSQLDB cannot read as a date raises nothing: the
engine binds NULL (`SqlConnector.prepareParameters`), which is why the guide's optional filter is never flagged.

## Sub-agent process proxy

Run `node --test tests/scripts/validate_subagent_proxy.cjs` after changing the runner launch environment. On engines exposing `ProcessUtils.configureProxyEnvironment(Map)`, the runner applies the engine relay after caller environment overrides, before starting the process. The engine owns PAC routing and authentication. Older engines retain manual proxy support; PAC requires the updated engine explicitly. No separate proxy relay is started by this library.
