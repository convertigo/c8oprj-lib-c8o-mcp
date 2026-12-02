# Pitfalls

Read when: Pitfalls. Summary: `convertigo://guides/workflow-engine`.
Previous: `convertigo://guides/workflow-engine/studio`.

---

## Pitfalls

- A tool answers `forbidden`: the token user lacks the role. Ask the user to add it to `lib_WorkflowEngine.designers` (or `admins`); do not call `workflowDevLogin` or `workflowSessionSetRoles`, and do not make a sequence of the engine reachable to bypass it.
- Always save with the `draftRevision` of the last read or save; never reuse an older one after a `conflict`.
- A merge patch replaces lists whole (`roles`, `always`, `fields` of a form, `sections`): send the complete list.
- Publish only on the user's explicit request, with the revision they checked; never as the last step of an edit.
- A field named in a form, section or `valueExpr` must exist in `fields` (warning otherwise); a state key must start with a letter (error).
- `=` starts an expression in values (`set`, `text`, `input`); conditions take none. A plain text in `set` is stored as text.
- Roles of a definition must match the roles the users get (case does not matter); `initiator` and `*` are special.
- A service sequence that needs the session, is `Hidden`, or requires an authenticated context fails: service steps run as `system` without session.
- Simulations skip service calls: give their result in `data` to test the routing after them.
- `sharedcomponent` takes the full QName `lib_WorkflowEngine_ui_ngx.MobileApplication.Application.<Component>`; the `UIUseVariable` names are the inputs of the component.
- The route of the request page must carry `:instanceId`, and every component gets the same `requestPage`.
- An application that uses the components must reference both libraries, or its build fails and it does not deploy them.
