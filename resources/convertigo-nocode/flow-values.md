# Values in flows and texts

Read it before writing a step, a condition or a text that reads a step or a formula, an image whose address is computed, or a save of a computed value. Summary: `SKILL.md`, in this folder.

---

### Values in flows and texts

No tool runs a flow: these are the rules the viewer was seen to follow. `nocode-form-validate` warns `step_read_before_it_runs`, `step_value_path`, `step_name_reused`, `placeholder_in_attribute` and `placeholder_saved_as_text` when one is broken.

- In JavaScript (a `business_logic`, a `set_value` `expression`, a condition `{ expression }`), `actions.<step>` is the entry of the step, `{ name, type, value }`: read `actions.<step>.value`. A `submit` holds the answer of its last action (a call to a server: `actions.<step>.value.document.object.<key>`; a `saveTo`: the row written, `id` included), a formula its result. `actions.total == 3` compares the entry and is always false: write `actions.total.value == 3`.
- In a `{{ }}` text, `actions.<step>` is already the value: `{{ actions.lookup.document.object.title }}`, `{{ actions.total }}`. `{{ actions.lookup.value... }}` shows nothing.
- Each run of a flow first empties the values of its own steps, and a step is computed once, when the flow reaches it. A formula step placed before the `submit` it reads keeps `""` and is never computed again. Read a step in a step placed after it, or in a formula of the `formulas` flow: that one, and every text showing it, is computed again each time the step answers, whatever flow ran it. A `submit` inside a branch of an `if_else` is read the same way, in the branch and after the `if_else`.
- Give each step and formula a name used once in the application: two steps of one name are two values, and what reads the name follows one of them only.
- `{ field: "<grid or card list>", operator: "is_empty" }` tests its selected row, not its rows: it is true while none is chosen, even when the list shows rows. Whether a list read rows: `{ expression: "api.rows('<list>').length == 0" }`. A row is `api.rows('<list>')[0]`, a cell `.<Column>.value`, the row id `.id.value`.

An image or a link whose address comes from a step or a formula:
- A `{{ }}` inside an HTML tag (`src`, `href`, `style`) is not read: the braces stay in the address. Make a formula of the `formulas` flow return the whole tag, the address escaped, and show it with `{{ actions.<formula> }}` (or `{{ actions.<formula>.<key> }}` when it returns an object). It is shown again each time the step answers; the viewer drops the `id` and `on...=` attributes of that HTML.
  `{ type: "business_logic", name: "cover", expression: "actions.lookup && actions.lookup.value ? '<img alt=\"\" src=\"' + api.escape(actions.lookup.value.document.object.image) + '\">' : ''" }`, then `<p>{{ actions.cover }}</p>` in the description.

A save of a computed value: `saveTo.values` takes a field name, `{ value }`, `{ field, path }` or `{ user }`. A `{{ }}` in `{ value }` is saved as written, braces included, and a number or date column refuses the row, which stops the flow. Name the formula or the step by its reference instead (the tools write the id); no hidden field, no `set_value` before the save:
`"Total": { value: "$$STARTtotal{\"c8otype\":\"path\",\"c8opath\":\"\"}ENDtotal$$" }` for a formula, `"Title": { value: "$$STARTlookup{\"c8otype\":\"path\",\"c8opath\":\"value.document.object.title\"}ENDlookup$$" }` for a step (its path starts with `value.`).

Look in a table first, else call the service and keep the row:
- A grid or a card list of the table (it may stay hidden, `visibleIf: { never: true }`) whose source is filtered on the key: `filter: { column: "Key", operator: "equal", value: { field: "key" } }`.
- The flow refreshes it first. The source reads again after the key changes, but later: a flow run right after the user typed the key reads the rows of the key before (the wrong branch, a row saved twice).
```
[{ type: "refresh_grid", targetGrid: "known" },
 { type: "if_else", condition: { expression: "api.rows('known').length == 0" },
   then: [{ type: "submit", name: "lookup", actions: { "lib_HttpAction.forms_HttpCall": { vars: { forms_http_url: "https://api.example.com/items?key=$$STARTkey{\"c8otype\":\"path\",\"c8opath\":\"\"}ENDkey$$" } } } },
          { type: "submit", name: "keep", saveTo: { table: 123, values: { Key: "key", Title: { value: "$$STARTlookup{\"c8otype\":\"path\",\"c8opath\":\"value.document.object.title\"}ENDlookup$$" } } } }] }]
```
- After the save the list is read again in the same flow: show the row from it in both cases, with a formula reading `api.rows('known')[0]` (`.Title.value`).
