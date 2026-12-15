# Flow values and web services

Read it before a step, a condition or a text reads a step or a formula, or a flow calls a web service (an HTTP API). Summary: `SKILL.md`, in this folder.

---

### Flow values

No tool runs a flow: these are the rules the viewer was seen to follow. `nocode-form-validate` warns `step_read_before_it_runs`, `step_value_path`, `step_name_reused`, `placeholder_in_attribute`, `placeholder_saved_as_text` and `text_value_looks_like_code` when one is broken.

- In JavaScript (a `business_logic`, a `set_value` `expression`, a condition `{ expression }`), read `actions.<step>.value`. A `submit` holds the answer of its last action (a call to a server: `actions.<step>.value.document.object.<key>`; a `saveTo`: the row written, `id` included), a formula its result. The tools save it as the reference No Code Studio writes, so that opening the step there changes nothing. Never use `actions.<step>` alone: written so, it is the entry `{ name, type, value }` (`actions.total == 3` is always false) until the user opens it in No Code Studio, where it becomes the value.
- A value reading data (`api.…`, `fields.…`, `actions.…`) goes in `{{ }}` or `expression`, else it is that text: fix a saved step with the `update_flow_element` its warning gives.
- In a `{{ }}` text, `actions.<step>` is already the value: `{{ actions.lookup.document.object.title }}`, `{{ actions.total }}`, `{{ actions.item.title }}`. `{{ actions.lookup.value... }}` shows nothing.
- An `if_else` `{ expression }` takes « then » only when it gives `true` (or 1): a text, an object or `"true"` takes « else ». Write a comparison: `api.rows('known').length == 0`, `actions.lookup.value.document.object.found == true`.
- Each run of a flow first empties the values of its own steps, and a step is computed once, when the flow reaches it: a formula step placed before the `submit` it reads keeps `""`. Read a step in a step placed after it, or in a formula of the `formulas` flow: that one, and every text showing it, is computed again each time the step answers, whatever flow ran it. A `submit` inside a branch is read the same way, in the branch and after it.
- Give each step and formula a name used once in the application: two steps of one name are two values, and what reads the name follows one of them only.
- `{ field: "<grid or card list>", operator: "is_empty" }` tests its selected row, not its rows. Whether a list read rows: `has_no_row` / `has_rows` if the contract has them, else `api.rows('<list>').length == 0`; a row is `api.rows('<list>')[0]`, a cell `.<Column>.value`, the row id `.id.value`.
- A list filtered on a field reads again after the field changes, later: a step run right after reads the rows of the value before (a wrong branch, a double save). Put `{ type: "refresh_grid", targetGrid: "<list>", waitRows: true }` before the step that reads it. Run such a flow from a button or a change of the key, never a change of the list.
- `saveTo.values` saves a formula or a step: `{ formula: "total" }`, `{ formula: "item", path: "title" }`, `{ step: "lookup", path: "document.object.title" }` (path under the value, as in a text). A `{{ }}` in `{ value }` is saved as written, braces included, and a number column then refuses the row. No hidden field, no `set_value` before the save.
- A `{{ }}` inside an HTML tag (`src`, `href`, `style`) is not read: the braces stay in the address. A formula of the `formulas` flow returns the whole tag, the address escaped, shown with `{{ actions.<formula> }}` (or `{{ actions.<formula>.<key> }}` for an object), again each time the step answers; the viewer drops `id` and `on...=` from it: `{ type: "business_logic", name: "cover", expression: "actions.lookup.value ? '<img alt=\"\" src=\"' + api.escape(actions.lookup.value.document.object.image) + '\">' : ''" }`, then `<p>{{ actions.cover }}</p>`.

A flow calls a web service (an HTTP API, a URL answering JSON or text) with a `submit` whose action is `lib_HttpAction.forms_HttpCall` (« Appeler une API HTTP » in No Code Studio). It needs the library `lib_HttpAction` on the server: `nocode-form-contract-get` `flowAuthoring.steps` says in `webService.state` whether this server has it. Never tell the user a form cannot call a web service; if the library is missing, say so: an administrator installs it.

Look in a table first, else call the service and keep the row (the list may stay hidden; after the save it is read again in the same flow, so the text shows the row in both cases):
```
fields: [{ type: "text", name: "key", label: "Code" },
  { type: "button", name: "find", label: "Chercher", flow: "find" },
  { type: "grid", name: "known", label: "Connus", visibleIf: { never: true },
    source: { table: 123, columns: ["Key", "Title"], filter: { column: "Key", operator: "equal", value: { field: "key" } } } },
  { type: "description", name: "found", description: "<p>{{ actions.shown }}</p>" }],
flows: [{ id: "formulas", elements: [{ type: "business_logic", name: "shown",
    expression: "api.rows('known')[0] ? api.escape(api.rows('known')[0].Title.value) : ''" }] },
  { id: "find", name: "Chercher", elements: [
    { type: "refresh_grid", targetGrid: "known", waitRows: true },
    { type: "if_else", condition: { expression: "api.rows('known').length == 0" }, then: [
      { type: "submit", name: "lookup", actions: { "lib_HttpAction.forms_HttpCall": { vars: {
        forms_http_url: "https://api.example.com/items?key=$$STARTkey{\"c8otype\":\"path\",\"c8opath\":\"\"}ENDkey$$" } } } },
      { type: "submit", name: "keep", saveTo: { table: 123, values: { Key: "key", Title: { step: "lookup", path: "document.object.title" } } } }] }] }]
```

A flow saved with a clean validation is written, not tried. Call it tried only when you ran it and saw it work (a capture, rows read back); otherwise tell the user it is saved but untried, and what to do and see to try it. A trial in their application (a row, a step, a component) is announced first and removed after.
