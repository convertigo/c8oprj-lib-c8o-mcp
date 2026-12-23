# Baserow rows and Preview capture

Read it before checking or writing rows, a computed value or how a page renders. Summary: `SKILL.md`, in this folder.

---

## Reading Baserow rows

`nocode-baserow-rows-list` reads the rows of a Baserow table with the user's own Baserow account, through the lib_BaseRow sequence the viewer's grids read through; it never writes. Check the data instead of assuming it:

- After a save (a submit tested with the user, rows of `nocode-baserow-schema-apply` or `nocode-app-create`), read the table back and confirm the record holds the values entered: filter on what identifies it, for example `{ column: "Reference", operator: "equal", value: "D-104" }`.
- To check a computed value (a formula, lookup or rollup field, an amount a flow saves), read the rows with the fields it depends on and recompute it from them; report the rows that disagree.
- To explain an empty or surprising list, gallery or chart, read the table of its source (`forms_config.table_id_int`) with the filter of the source written in the reduced shorthand.
- `table` is a table id from `nocode-baserow-catalog-list` or a source's `forms_config.table_id_int`. `fields` lists the columns you need (all by default). `filter` and `sort` take the shorthand of `baserowShorthand` with literal values: `{ field }` reads a component at runtime and is refused here. `size` is 20 rows by default, 50 at most.
- The answer gives `rows` (each with its `id`; a select by its label, a link as `{ id, value }`, a file by its name), `total` (the rows that match) and `nextPage` while more pages follow. Read further pages only when the check needs them, and show the user only the rows the check is about.
- `unauthorized` (`table_not_readable`, `baserow_account_unavailable`): the user's account cannot read that table; say so and use no other tool to read it. `invalid_request` names the field, operator or page to fix; `baserow_refused_query` means an operator does not fit the type of its column.

## Writing rows

`nocode-baserow-rows-create` adds rows to an existing table and `nocode-baserow-rows-update` changes rows of it, with the user's own Baserow account: only tables that account may change (`table_not_writable` otherwise: say so, use no other tool). Write data only when the user asks for it (a record to add, a value to correct); never to test an application, unless the user asked for test rows.

- `table` as for `nocode-baserow-rows-list`; `rows` lists the rows, each an object of its fields by their names as the table holds them, 200 rows a call at most. An update gives each row its `id` (from `nocode-baserow-rows-list`) and only the fields it changes. A create gives no `id`.
- Values: a text, a number, a date (`YYYY-MM-DD`), `true` or `false`; a single select by its label (or option id), a multiple select as a list of labels; a link as the list of the ids of the linked rows. An empty value empties the field. Formula, lookup, rollup, count and other computed fields are never written (`read_only_field`, with the fields that are), nor file fields (`unsupported_field`).
- `mode: "plan"` checks the rows and writes nothing; `mode: "apply"` (the default) writes them. One call writes all its rows or none: an error names the row and the field to fix. The answer lists the rows written with their `id` and their first field; tell the user how many and which.
- New tables with sample rows are made by `nocode-baserow-schema-apply` (`sources.md`); rows are deleted with `nocode-baserow-rows-delete` (`workflow-existing.md`).

## Preview inspection and capture

`nocode-form-preview-inspect` reads the saved form as the user's browser runs it, with no image: the Tigo panel opens it out of the user's sight, as the signed-in user, and answers its `text`, its `controls` as a screen reader reads them (refs `e12`), the `issues` of its layout (page wider than the screen, content past the edge or cut, overlapping controls, broken images, low contrast), the `errors` of its scripts and its `failedCalls`. `steps` play a short path in the same call (`fill`, `click`, `run`, `page`) and say what each one changed. Nothing is written: a flow runs as a dry run and a call a step would send that may write data is `held`, never sent. It asks the user nothing and costs little.

- After creating or changing pages, inspect each page you changed with `device:"mobile"`, and with the desktop when its layout changed, before telling the user the work is done (an application `nocode-app-create` just made: its first page on mobile). Fix in the form what `issues`, `errors` and `failedCalls` show (`studio: true` is a file of No Code Studio, not of the form), then inspect again: at most 2 correction rounds, then report what is left.
- To check a button, a validation message, a calculation or a flow, give `steps` that fill its inputs then `click` its button, or `run` a button or a flow by its name. Each step answers `values` (the fields it changed: formulas, default values), `flowSteps` (each step of a flow, its `value` and the `vars` its formulas gave; a formula failing on a fill too) and the flow's `notSent` (what it would have sent). A step that would send or leave the page is `skipped`; `wouldOpen` names the page it would have opened: reach it with a `page` step. Compare them with the expected result instead of reasoning on the expressions. A `held` call is no failure: test a real write with announced test data through the no-code tools (`flow-values.md`).
- A layout defect `issues` do not explain (a gap, a misplaced or cut element): read up to 3 elements with `detail` (refs or names, `parents` for the boxes around): their HTML, secret values masked, and computed styles (box, margin, padding, display, overflow, font, colors). Fix the form from them, never with custom code.
- `pending` with an `inspectId`: call again once with it. `unavailable`: say it in one sentence, do not inspect again in this turn.

`nocode-form-preview-capture` shows you the saved form as the user's browser renders it: the open No Code Studio page takes the image, and you get its `path` in the conversation attachments and a `description` of it (exact texts, layout top to bottom, visual defects). It works only while the user has No Code Studio open with Tigo; the first capture of a browser session asks the user, in the Tigo panel, to allow it. Like the Preview, it runs as that signed-in user: a filter on the connected user (`{ user: "email" }`) and `defaultFrom` `user` show that user's rows, so check them there before publishing; another user's view needs that user signed in.

- Capture when the look itself matters (colors, images, charts, a design the user asked for) or the user asks to see it: after creating or visually changing an application with your own reduced JSON or edits, capture each page whose look you changed (`page`: its pageTechName, its name or its number from 1; empty for the first one) before telling the user the work is done. A questionnaire saved with a valid answer, or an application `nocode-app-create` just made, needs no capture unless the user asks to see it. Use `device:"mobile"` when the phone layout matters (several columns, action bars, lists, charts). Pass a `question` for what you need checked ("Are the three filter buttons on one line?").
- At most 4 captures per turn and 2 correction rounds for what they show; then report what is left instead of capturing again.
- Report what the last capture shows, not what your edit intended: never write that components are aligned, on one line, fixed or as asked when its `description` or the image still shows the gap. Say what remains and what you tried.
- A change that leaves the capture as it was may have been refused: read `saved` and `validation.issues` of the edit before trying another way.
- `pending` with a `captureId`: the final answer comes within `secondsLeft`. Call again with that `captureId` until it comes (each call waits up to 25 s; it is the same capture, not a new one): `captured`, or `unavailable` (`sharing_off` when the user did not allow the preview). `unavailable`: tell the user in one sentence, do not ask for a capture again in this turn (after `declined`, in this conversation, unless they ask for one), and rely on the `validation` of the last create or edit. `no_conversation` (a call outside a Tigo panel conversation, a sub-session for one) answers the same on every call: never ask again, check `previewUrl` in your own browser (`external-agent.md`), else give `previewUrl` to the user and say the visual check is theirs.
- Never claim you checked the rendering without an inspection or a capture: say that the visual check is pending.
- An external agent gets no image and no inspection from these tools: it checks in its own browser (`external-agent.md`).
