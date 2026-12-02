# Scope, prerequisites and who the tools act as

Read when: Scope, prerequisites and who the tools act as. Summary: `convertigo://guides/workflow-engine`.
Next: `convertigo://guides/workflow-engine/tool-rail`.

---

# Convertigo Workflow

## When to read this
Read this when the user wants an approval circuit, a request that goes through steps and people, a process with roles, deadlines or emails, or an application built on `lib_WorkflowEngine` (designing, changing, checking or publishing a workflow, or adding the pages that start and handle its requests).

## What this guide covers
- What must be in the workspace, who the tools act as and what that user needs.
- The tool rail: discover, create a draft, edit it, validate, simulate, publish on request, read requests.
- The definition syntax: fields, start form, states, actions, views, progress, how a step is done (page, component, No Code Studio form, external page, sequence).
- The application side: references, a request page with `WorkflowStep`, a home with `WorkflowStart` and `WorkflowTaskList`, the screen flow, your own field components.
- The Workflow Studio, and the pitfalls.

The full references are the readmes of the libraries: `marketplace-describe` with `project` `lib_WorkflowEngine` (engine, sequences, definition format, C8Oforms, emails, deadlines) and `lib_WorkflowEngine_ui_ngx` (components, actions, Workflow Studio) returns them from the workspace (their repositories: https://github.com/convertigo/c8oprj-lib-workflow-engine and https://github.com/convertigo/c8oprj-lib-workflow-engine-ui-ngx). Read them for an option this guide does not show.

## Prerequisites and identity

- `lib_WorkflowEngine` must be loaded (`workflow-list` answers `workflow_engine_missing` otherwise); `lib_WorkflowEngine_ui_ngx` too for an application. When they are missing, import them with `marketplace-import` if `marketplace-list` has them, else ask the user to import them into the Studio (project import of their repositories); never rebuild a workflow engine in the project.
- The data lives in the CouchDB database `workflow_engine` of the FullSync server. Never read or write it directly: every change goes through the tools, which call the sequences of the engine and nothing else.
- The `workflow-*` tools act as the user of the MCP token (`actor.user` in every answer, for example `c8o:admin` for a token created in the administration console) with the roles the engine gives that user: the global symbols `lib_WorkflowEngine.designers` and `lib_WorkflowEngine.admins` (comma separated user names, or `*`), or the sequence named by `lib_WorkflowEngine.rolesSequence`. Designing (list, get, create, save, validate, simulate a draft, publish, catalog) needs `WorkflowDesigner` or `WorkflowAdmin`; reading a request needs the rights of a user of that request, or `WorkflowAdmin`.
- A `forbidden` answer names the user and its roles in `error.hint`. Tell the user which symbol gives the role; never work around a refusal (no developer login, no role written in a session, no direct database call).
