# Workflows

Read it before using a `nocode-workflow-*` tool or proposing a workflow. Summary: `SKILL.md`, in this folder.

---

## Workflows

A workflow is a request that goes through steps, each given to a role, with an inbox for each role, a history and a progress, until a final state: a leave request a manager approves, a purchase a manager then a director approves. No Code Studio shows them in its menu Workflows (New request, the inbox, the Workflow Studio). A single status change on a row (a manager ticks Approved) is not one: it stays a form over a table (the recipe `approvalWorkflow` of the contract).

The `nocode-workflow-*` tools are listed only when the server has the workflow libraries. When they are not listed, or answer `unavailable`, say that workflows are not available on this server and that the user's administrator can add them; never imitate a workflow with forms and tables unless the user then asks for that instead. Only the designers of workflows may build them: `forbidden` with a role hint means the user must ask their administrator for that role; never work around it.

Route, in this order:

1. `nocode-workflow-list` `{language}`: the user's workflows (`workflowKey`, `title`, `publishedVersion`, `hasUnpublishedChanges`) and the `templates` to start from. A workflow the user names is changed, never created again.
2. `nocode-workflow-create` `{title, language}` with one source:
   - `fromForm` (the id of a published form of the user, `circuit` `approval` or `two-levels`): the fields of the form, the form itself as the start of the requests (its submit gets the action Start a workflow and it is published again), the steps of the circuit and their forms. The usual way when the user already has the form.
   - `templateKey` (a template of the list): its fields, steps and roles, in the language given; the forms are made at step 4.
   - neither: a blank workflow to fill at step 3.
   The answer is the draft: `definition`, `draftRevision`, `validation`, `roleChoices` (who can act, below) and `forms` (each with `published`, `changed` and its `issues`).
3. `nocode-workflow-update` `{workflowKey, expectedRevision, patch}`: a JSON merge patch of the definition (objects merge, `null` removes a key, a list is replaced whole), at the `draftRevision` of the last answer, written as No Code Studio writes a form (below). Read the workflow with `nocode-workflow-get` first when its definition is not in this conversation. Each answer gives the new `draftRevision`: use it for the next call.
4. `nocode-workflow-form-create` `{workflowKey, expectedRevision, kind, stateKey}`: the form of the start (`kind: "start"`, the fields of `startForm`), of each step where a person acts (`kind: "step"`, `stateKey`: the data of the request, the fields and the choice of its actions) or of the invitation of a service step (`kind: "invite"`, `fields`). The form is published and recorded in the workflow; one call per form, each with the `draftRevision` the previous one answered. Change a form afterwards with the nocode-form tools (`nocode-form-get` with its id without `published_`), keeping its workflow variables and its submit action.
5. Check `validation.valid`, its `errors` (each with its `path` in the definition), its `warnings` (a placeholder or a condition that reads no field of the workflow) and the `issues` of the forms; fix them with step 3 or 4.
6. `nocode-workflow-publish` only when the user explicitly asked to publish: without `confirm` it publishes nothing and answers what would be published, forms included; then `{workflowKey, expectedRevision, confirm: true}` with the `draftRevision` the user checked. Its forms changed since their publication are published with it. Requests already running keep their version.

Speak of the workflow, its forms, steps, actions and fields by the titles and labels No Code Studio shows the user, as for its screens: never by a key or an id, not even in parentheses (no `workflowKey`, no form id such as `published_…`, no key of a step, an action or a field). Then tell the user where it is, in the words No Code Studio shows in their language: the menu Workflows; New request to start one (fr « Nouvelle demande », es « Nueva solicitud », it « Nuova richiesta »); the Inbox where each role handles its steps (fr « À traiter », es « Por tratar », it « Da gestire »); My requests for the requester (fr « Mes demandes », es « Mis solicitudes », it « Le mie richieste »). Write these words alone, never followed by their English name. Tell the user who acts at each step: a group of No Code Studio (only its users see the step; an administrator puts the right people in it: Settings, Group management; fr « Paramètres », « Gestion des groupes »), a user (by their e-mail address) or a role of the role directory (the rows of its table give it). Call the role `initiator` the requester, in the language of the user (fr « le demandeur », es « el solicitante », it « il richiedente »): never by its key, not even next to the word that translates it (no « initiator (le demandeur) »).

### Values and conditions

Write a workflow as No Code Studio writes a form, never with the `=` expressions of the engine:

- A value (`instanceTitle`, the `to`, `subject` and `message` of `notify`, the `text` of a notice, `assignee`, the values of `set`, `entrySet` and `exitSet`, a `defaultValue`) is a text with `{{ }}` placeholders, as the HTML texts of a form read them: a field of the workflow by its name (`{{ amount }}`, `{{ supplier.name }}`), who acts (`{{ api.user.email }}`, `{{ api.user.name }}`), the date (`{{ api.clock.today }}`, `{{ api.clock.now }}`) or the request (`{{ api.workflow.requester }}`, `{{ api.workflow.step }}`, `{{ api.workflow.link }}` its address). Example: `"instanceTitle": "{{ item }} ({{ amount }} EUR)"`, `"set": {"approvedBy": "{{ api.user.email }}"}`. A value that is a single placeholder keeps what it reads as it is (a number, a list of users).
- A condition (the `guard` of an action, `visibleIf`, the `when` of a notice, of a case or of an automatic rule) is a C8Oforms condition, as `visibleIf` in a form: `{ field, operator, value }`, `{ all: [...] }` or `{ any: [...] }` nested, or `{ never: true }`. Operators: equals, different, greater, greaterequals, minus, minusequals, among_following and out_following (value is an array), contains, not_contains, is_filled and is_empty (no value), and for a `file` field contains_a_file, contains_multiple_files and does_not_contain_file. `field` is a name as in a placeholder, without braces; `value` may be a template (`"{{ budget }}"`).
- A `file` field holds the attachments of the request: they follow it from step to step.
- `nocode-workflow-get` shows the definition written this way; an expression that has no equivalent is listed in `advancedExpressions`: keep it as it is, and say what it does in plain words. `nocode-workflow-update` converts an `=` expression it is sent when it can (`converted`), and keeps and names the others (`expressionsKept`): write that value or condition the C8Oforms way, or tell the user it stays as it is. `valueExpr` (a computed value) stays an expression.

### Who acts

The `roles` of a state (who acts on the step) and of an action (who may perform it), `startRoles` (who may start a request) and `readRoles` (who may read the requests) are lists of:

- groups of No Code Studio, by name: `roleChoices.groups` lists those the user can choose (every group for an administrator of No Code Studio or a holder of its workflow right, else their own groups);
- users, by their e-mail address (`"jane@example.com"`), as the user gives it: the tool stores the user of No Code Studio;
- `initiator` (the requester) and `*` (anyone signed in);
- roles of the role directory of the workflow (`roleChoices.directory.roles`).

`roleChoices.inUse` gives the people the workflow already names, each with its kind: `group`, `user`, `directory`, `requester`, `anyone`, or `other` (no group the user sees, no role of the directory: check it with the user). Never invent a group: propose those of `roleChoices.groups`, or the name the user gives.

A group the steps need and that does not exist (`roleWarnings` code `role_without_group` in the answers of get, create and update):
- `nocode-group-list` lists the groups (`canManage`: the user is an administrator of No Code Studio).
- Only an administrator creates a group or adds members: `nocode-group-create` `{name, members}` and `nocode-group-member-add` `{group, members}` (e-mail addresses). Each always waits for the user's answer on a card, switch on or off: call it once, as for the other writes, without asking in chat first. `not_an_administrator`: tell the user an administrator does it, where the answer says, and give the group and its members.
- `role_not_declared`: the workflow lists its roles in `roles`; add `{key, label}` there for the group.

Role directory: when the user keeps who holds which role in a table of the no-code database (a column of e-mail addresses, a column of roles, several separated by commas), set `roleDirectory` `{ table: { id }, emailColumn, roleColumn }` with a table of `nocode-baserow-catalog-list` (`includeColumns` with its `tableId` gives the names of its columns). The tool checks it and fills its path and name, and the engine records whose account reads it: never write `owner`. The roles of that table are then given like groups. Tell the user what the answer says: whoever can edit the rows of that table can give themselves a role of the workflow, so only trusted people should edit it.

### The definition

As `nocode-workflow-get` answers it:

- `fields`: `{name: {label, type, required, options...}}`; `type` is `text`, `textarea`, `number`, `currency`, `date`, `select` (with `options`), `checkbox`, `user`, `file`...
- `startForm`: `{title, fields: [names]}`, the fields the requester fills; `form` once its No Code Studio form exists.
- `roles`: `[{key, label}]`, the label each screen shows for a role.
- `initialState`, and `states`: `{key: {label, roles, on: {action: {label, target: state key, guard, cases: [{when, target}], payloadForm: {fields: [{name, required}]}, set: {field: "{{ api.user.email }}"}}}, view: {sections: [{title, fields}]}, ui: {form}}}`; a state with `final: true` ends the request (approved, rejected, cancelled).
- When the next step of an action depends on the request (above an amount, another step; otherwise accepted), write one action with `cases` and no `target`, as the conditional next steps of an action in No Code Studio (fr « Étapes suivantes selon conditions »): `"submit": {"label": "Send", "cases": [{"when": {"field": "amount", "operator": "greater", "value": 1000}, "target": "manager_review"}, {"target": "approved"}]}`. The cases are read in order, the last one without `when` is taken otherwise. A `guard` only decides whether the action is offered: never two actions of the same label with opposite guards.
- `roleDirectory`: `{table: {id, path, name}, emailColumn, roleColumn, owner}`, or none.
- Keep the keys of states, actions and fields stable once published: running requests use them.

On `conflict`, someone saved the workflow meanwhile: read it again with `nocode-workflow-get`, apply the change to what it answers and retry with its `draftRevision`. On `invalid` or `bad_request`, the message names the argument or the `path` to fix; never send the same call again unchanged.
