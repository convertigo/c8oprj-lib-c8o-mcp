# Convertigo Workflow

Workflows of `lib_WorkflowEngine` and their NGX application. `lib_WorkflowEngine` must be loaded (`workflow_engine_missing` otherwise), `lib_WorkflowEngine_ui_ngx` too for an application; never rebuild a workflow engine in the project nor read or write the `workflow_engine` database: every change goes through the tools.

The `workflow-*` tools act as the user of the MCP token (`actor.user` in every answer) with the roles the engine gives that user: the global symbols `lib_WorkflowEngine.designers` and `lib_WorkflowEngine.admins`, or `lib_WorkflowEngine.rolesSequence`. Designing needs `WorkflowDesigner` or `WorkflowAdmin`. A `forbidden` answer names the user and its roles in `error.hint`: tell the user which symbol gives the role; never work around a refusal.

Tool rail: `workflow-list` -> `workflow-catalog` before writing `ui` or `service` -> `workflow-draft-create` or `workflow-get` -> `workflow-draft-put` with `expectedRevision` = the last `draftRevision` (a merge patch replaces lists whole; after a `conflict`, read again) -> `workflow-validate` -> `workflow-simulate` -> `workflow-publish` only when the user explicitly asked to publish, with `confirm: true` and the revision they checked, never as the last step of an edit. `workflow-requests` reads the requests.

Application: a request page with `WorkflowStep` and a home with `WorkflowStart` and `WorkflowTaskList` of `lib_WorkflowEngine_ui_ngx`, built with `databaseobject-tree-apply`; no page per step. Then `project-save`, `mobile-builder-open` and a check in the viewer.

## Drawers
- `convertigo://guides/workflow-engine/overview` — Scope, prerequisites and who the tools act as.
- `convertigo://guides/workflow-engine/tool-rail` — The tool rail, step by step.
- `convertigo://guides/workflow-engine/definition` — Definition syntax by example.
- `convertigo://guides/workflow-engine/definition-options` — Options of fields, states, actions, views and expressions.
- `convertigo://guides/workflow-engine/steps` — How a step is done and service steps.
- `convertigo://guides/workflow-engine/app-pages` — Application references and the request page.
- `convertigo://guides/workflow-engine/app-home` — Home page, component inputs and own field components.
- `convertigo://guides/workflow-engine/studio` — Workflow Studio, deadlines, emails and C8Oforms.
- `convertigo://guides/workflow-engine/pitfalls` — Pitfalls.
