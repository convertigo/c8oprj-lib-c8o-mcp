# Options of fields, states, actions, views and expressions

Read when: Options of fields, states, actions, views and expressions. Summary: `convertigo://guides/workflow-engine`.
Previous: `convertigo://guides/workflow-engine/definition`. Next: `convertigo://guides/workflow-engine/steps`.

---

Workflow: `workflowKey` (letters, digits, `-`, `_`, 80 at most), `title`, `description`, `category`, `roles` (`key`, `label`, `description`), `startRoles` (who starts; empty: anybody), `readRoles` (who reads every request), `instanceTitle`, `uniqueBusinessKey`, `notifications`, `fields`, `initialData`, `startForm`, `initialState`, `states`, `progress`, `ui`, `dataStore` (data kept in a No Code database table, with C8Oforms), `layout` (positions in the Workflow Studio diagram; keep it as read).

Fields (the catalogue, by name): `type` among `text`, `textarea`, `number`, `integer`, `currency`, `date`, `datetime`, `email`, `url`, `phone`, `select`, `multiselect`, `checkbox`, `boolean`, `user`, `json`; options `label`, `required`, `min`, `max`, `minLength`, `maxLength`, `pattern` (a regular expression) and `patternMessage`, `options` (values, or `{ value, label }`), `placeholder`, `help`, `width` (`full`), `rows`, `mode` (`edit` or `read`), `valueExpr` (computed), `defaultValue`, `visibleIf` (condition). Where a field is used (start form, action form, section), `{ "name": "iban", "label": "...", "required": true, "valueExpr": "..." }` changes its options there only.

Start form: `startForm` `{ title, description, submitLabel, fields }`, or `startForm.form` a published No Code Studio form (`published_<id>`) that starts the requests instead.

States: `label`, `description`, `color`, `roles` (who acts; `initiator` is the requester, `*` anybody; compared without case), `assignee` (expression giving user names), `final`, `on` (actions), `always` (automatic routing, the first rule whose `when` holds wins), `entrySet` / `exitSet` (data updates), `onEnter` (service calls), `timeout` (`after` `30m` / `4h` / `2d`, and the `event` fired), `notify` (`false`, or `{ to, subject, message }`), `reminder` (`{ after }`), `view`, `ui`, `service`. A state key starts with a letter, then letters, digits, `-` or `_`.

Actions (`on`): `label`, `target` or `stay: true`, `cases` (`[{ when, target }]`), `guard` (condition to offer it), `roles` (instead of those of the state), `payloadForm` (`{ title, submitLabel, fields }`, validated on the server), `set`, `actions` (service calls), `confirm`, `description`, `button` (`color`, `fill` `solid` / `outline` / `clear`, `icon` an Ionicons name, `iconSlot` `start` / `end`). Colours: `primary`, `secondary`, `tertiary`, `success`, `warning`, `danger`, `light`, `medium`, `dark`, `blue`, `indigo`, `green`, `teal`, `purple`, `orange`, `amber`, `red`, `gray`.

What a step shows (`view`): `sections` (`title`, `description`, `fields`, `visibleIf`; read-only), `notices` (`{ text, when, color, icon }`, `text` a text or an `=expression`, a list gives one notice per item), `fieldErrors` (`=data.checks.errors`, or `{ field: "text or =expression" }`: errors under the fields, such as a check that sent the request back), `history` (`true`: the history with the step).

Progress (`progress`): the steps the users see, in order: a state key, or `{ label, states, key }` for several states shown as one.

Expressions: a value starting with `=` in `set`, `entrySet`, `input`, `instanceTitle`, `text`; conditions (`when`, `guard`, `visibleIf`) are written without `=`. Variables `data`, `payload`, `actor`, `roles`, `instance`, `workflow`, `transition`, `businessKey`, `state`, `input`, `result`, `item`, `error`; functions `nowIso now today date millis addMinutes addHours addDays daysBetween isEmpty isNumber len lower upper trim contains startsWith endsWith number string bool round floor ceil abs min max sum count coalesce concat join keys get json uuid hasRole`. No `eval`, no Java.
