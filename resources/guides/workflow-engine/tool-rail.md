# The tool rail, step by step

Read when: The tool rail, step by step. Summary: `convertigo://guides/workflow-engine`.
Previous: `convertigo://guides/workflow-engine/overview`. Next: `convertigo://guides/workflow-engine/definition`.

---

## Tool rail

1. `workflow-list` (design view): the workflows with their `draftRevision`, `publishedVersion`, `hasUnpublishedChanges`, validation counts and requests; the templates (`purchase-request`, `sample-approval`, `expense-orchestration`, `sample-form-controls`, and `Project:key` from the `workflows/definitions` folder of any loaded project). `view: "startable"` lists what the user can start.
2. `workflow-catalog`: what a step can use: sequences (`serviceReady` for a service step), NGX pages with their routes, shared components with their inputs, published No Code Studio forms (150 entries by default: narrow with `project`, `kind`, `search`). Read it before writing `ui` or `service`.
3. `workflow-draft-create`: a draft from a template (`templateKey`), a whole `definition`, a published No Code Studio form (`fromForm`, `circuit`), or blank. Pick the `workflowKey` now: it cannot change once published.
4. `workflow-get`: the draft (`definition`, `draftRevision`, `validation`, `versions`). `version: "published"` or a number reads a published version.
5. `workflow-draft-put`: save with `expectedRevision` = the `draftRevision` just read. Small changes: `patch`, a JSON merge patch (objects merge, `null` removes a key, a list is replaced whole: send the whole list). Large changes: the whole `definition`. Each save returns the new `draftRevision` and the validation; keep that revision for the next save. A `conflict` means someone saved in between: read again, redo the change on what you read.
6. `workflow-validate`: errors block publication, warnings do not; each has the `path` of the option. A definition can be checked before saving (`definition`).
7. `workflow-simulate`: without `event`, the screen of a state with `data` (actions and their fields, sections, notices, `fieldErrors`, progress, `ui`, `service`); with `event` and `payload`, where the action leads after the automatic routing (`steps[].moves`), or why it is refused (`code`, `details.fields`); with `path`, actions chained. Service calls, emails and data stores are skipped: to test the routing after a service step, put its result in `data`. `instanceId` dry-runs one action on a real request with the rights of the token user.
8. `workflow-publish`: only when the user explicitly asked to publish this workflow. Without `confirm: true` it publishes nothing and answers what would be published; with it, give the `draftRevision` the user checked. A draft with errors is refused; an unchanged draft answers `unchanged`. Running requests keep their version.
9. `workflow-requests`: the inbox (`scope` `inbox`), the requests started or acted on, every request (`all`, administrators), or one request (`instanceId`: state, data, screen of its step, `next`, history). Read-only.

Report to the user: the workflow key, the draft revision saved, the validation result, what the simulation proved, and whether it is published (version) or waits for their go.
