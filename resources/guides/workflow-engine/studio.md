# Workflow Studio, deadlines, emails and C8Oforms

Read when: Workflow Studio, deadlines, emails and C8Oforms. Summary: `convertigo://guides/workflow-engine`.
Previous: `convertigo://guides/workflow-engine/app-home`. Next: `convertigo://guides/workflow-engine/pitfalls`.

---

## Workflow Studio and other surfaces

- The Workflow Studio, the designer for people, is the page `studio` of the application of `lib_WorkflowEngine_ui_ngx` (`<server>/convertigo/projects/lib_WorkflowEngine_ui_ngx/DisplayObjects/mobile/studio`, for `WorkflowDesigner` and `WorkflowAdmin`; in C8Oforms, menu Workflows). It edits the same draft as the tools: a save there changes `draftRevision`, so read again before saving.
- Its simulator draws a step with `WorkflowStep` in preview; `workflow-simulate` gives the same view model as data.
- Deadlines and reminders fire only when the Private sequence `lib_WorkflowEngine.workflowProcessTimers` is scheduled: `scheduler-apply` with `project` `lib_WorkflowEngine`, `sequence` `workflowProcessTimers`, `cron` `0 * * * * ?`.
- Emails need `lib_WorkflowEngine.notifySequence` (and `usersOfRoleSequence` to find the members of a role); nothing is sent without it.
- C8Oforms (No Code Studio) with `lib_WorkflowEngine_c8oforms`: forms as start forms and steps, groups as roles, data in a No Code database. Its forms are published on their own (No Code Studio, or the Workflow Studio when it publishes the workflow).
