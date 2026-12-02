# Home page, component inputs and own field components

Read when: Home page, component inputs and own field components. Summary: `convertigo://guides/workflow-engine`.
Previous: `convertigo://guides/workflow-engine/app-pages`. Next: `convertigo://guides/workflow-engine/studio`.

---

3. The home: a `PageEnter` that sets `entered` (as above, on `<App>.Application.NgxApp.pg:Page`, `at` `self`, `mode` `merge`), then its content, here replacing the welcome card of the starter (`<App>.Application.NgxApp.pg:Page.Content`, `at` `self`, `mode` `replace`) with three `UIUseShared`:
   - `WorkflowStart` (`lib_WorkflowEngine_ui_ngx.MobileApplication.Application.WorkflowStart`): `workflowKey` PLAIN `<workflowKey>`, `mode` PLAIN `button`, `requestPage` PLAIN `request/:instanceId`;
   - `WorkflowTaskList` (`...Application.WorkflowTaskList`): `scope` PLAIN `inbox`, `workflowKey`, `requestPage`, `refresh` SCRIPT `local.entered`;
   - a second `WorkflowTaskList` with `scope` PLAIN `started`;
   - a heading above each list (an `h2` element with a `UIText`, "To do" and "My requests"): the lists show no title of their own.
   Each variable is a child `{ "name": "<input>", "className": "ngx.components.UIUseVariable#UIUseVariable", "properties": { "varValue": { "mode": "PLAIN" or "SCRIPT", "value": "..." } } }` named exactly as the input of the component (`workflow-catalog` with `project` `lib_WorkflowEngine_ui_ngx` and `kind` `components` lists them).
4. In the definition, nothing is needed for the steps drawn by `WorkflowStep` (the components open `requestPage`); set `ui.exitPage` to the home route (`home`) so users go back there when the next step is not theirs, and `ui.page` only for a step done in another page of the application.
5. `project-save`, then `mobile-builder-open` and check in the viewer. The requests need a signed-in session with roles: inside the Studio the application of `lib_WorkflowEngine_ui_ngx` offers the developer login of the engine (pick a user and roles) for manual tests; in production, your login flow sets the user (and `lib_WorkflowEngine.roles` in the session, or the roles sequence).

Main inputs: `WorkflowStep` `instanceId`, `requestPage`, `refresh`, `follow` (`here` default: the next step of the same user in this component; `pages`: the page of the next step), `history` (`auto`, `always`, `never`), `head`, `view`; event `changed`. `WorkflowStart` `workflowKey`, `mode` (`form` or `button`), `requestPage`, `follow` (`pages` default, or `here`), `label`, `askBusinessKey`, `businessKey`, `listPage`; event `started`. `WorkflowTaskList` `scope` (`inbox`, `started`, `involved`, `all`), `workflowKey`, `status`, `search`, `limit`, `requestPage`, `emptyText`, `refresh`; event `loaded`.

Your own field components (mode 2): instead of `WorkflowStep`, a request page holds `WorkflowStepHeader` (loads the request, title, progress, notices, sections; event `changed` gives `event.step`, kept in `local.step`), a `ForEach` on `local.step.fields` with a `Switch` on `field.kind` (`input`, `select`, `textarea`, `checkbox`, `read`) drawing your components bound to `local.step.values[field.name]` (two way) and `local.step.errors[field.name]`, then `WorkflowStepActions` (`step`, `follow`, `requestPage`; event `changed`). The readme of `lib_WorkflowEngine_ui_ngx` (Use your own field components) and the sample `WorkflowSampleSupplier` (page `SupplierRequestCustom`) give the full tree.
