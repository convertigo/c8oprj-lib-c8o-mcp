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
   The answer is the draft: `definition`, `draftRevision`, `validation` and `forms` (each with `published`, `changed` and its `issues`).
3. `nocode-workflow-update` `{workflowKey, expectedRevision, patch}`: a JSON merge patch of the definition (objects merge, `null` removes a key, a list is replaced whole), at the `draftRevision` of the last answer. Read the workflow with `nocode-workflow-get` first when its definition is not in this conversation. Each answer gives the new `draftRevision`: use it for the next call.
4. `nocode-workflow-form-create` `{workflowKey, expectedRevision, kind, stateKey}`: the form of the start (`kind: "start"`, the fields of `startForm`), of each step where a person acts (`kind: "step"`, `stateKey`: the data of the request, the fields and the choice of its actions) or of the invitation of a service step (`kind: "invite"`, `fields`). The form is published and recorded in the workflow; one call per form, each with the `draftRevision` the previous one answered. Change a form afterwards with the nocode-form tools (`nocode-form-get` with its id without `published_`), keeping its workflow variables and its submit action.
5. Check `validation.valid`, its `errors` (each with its `path` in the definition) and the `issues` of the forms; fix them with step 3 or 4.
6. `nocode-workflow-publish` only when the user explicitly asked to publish: without `confirm` it publishes nothing and answers what would be published, forms included; then `{workflowKey, expectedRevision, confirm: true}` with the `draftRevision` the user checked. Its forms changed since their publication are published with it. Requests already running keep their version.

Then tell the user where it is, in the words No Code Studio shows in their language: the menu Workflows; New request to start one (fr « Nouvelle demande », es « Nueva solicitud », it « Nuova richiesta »); the Inbox where each role handles its steps (fr « À traiter », es « Por tratar », it « Da gestire »); My requests for the requester (fr « Mes demandes », es « Mis solicitudes », it « Le mie richieste »). Write these words alone, never followed by their English name. Each role is a group of No Code Studio: only its users see the steps of the role, so tell the user which group each role is and that an administrator puts the right people in it (Settings, Group management; fr « Paramètres », « Gestion des groupes »). Call the role `initiator` the requester, in the language of the user (fr « le demandeur », es « el solicitante », it « il richiedente »): never by its key, not even next to the word that translates it (no « initiator (le demandeur) »).

The definition, as `nocode-workflow-get` answers it:

- `fields`: `{name: {label, type, required, options...}}`; `type` is `text`, `textarea`, `number`, `currency`, `date`, `select` (with `options`), `checkbox`, `user`...
- `startForm`: `{title, fields: [names]}`, the fields the requester fills; `form` once its No Code Studio form exists.
- `roles`: `[{key, label}]`. A role key is the name of a group of No Code Studio: the users of that group see the step in their inbox. `initiator` is the requester.
- `initialState`, and `states`: `{key: {label, roles: [role keys], on: {action: {label, target: state key, payloadForm: {fields: [{name, required}]}, set: {field: "=actor"}}}, view: {sections: [{title, fields}]}, ui: {form}}}`; a state with `final: true` ends the request (approved, rejected, cancelled).
- Expressions start with `=`: `=actor` (who acts), `=nowIso()`, `data.amount > 0` in a `guard`.
- Keep the keys of states, actions and fields stable once published: running requests use them.

On `conflict`, someone saved the workflow meanwhile: read it again with `nocode-workflow-get`, apply the change to what it answers and retry with its `draftRevision`. On `invalid` or `bad_request`, the message names the argument or the `path` to fix; never send the same call again unchanged.
