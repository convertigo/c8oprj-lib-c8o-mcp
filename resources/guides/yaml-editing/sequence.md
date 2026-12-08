# Add a business sequence

Read when: Add a business sequence. Summary: `convertigo://guides/yaml-editing`.
Previous: `convertigo://guides/yaml-editing/references`. Next: `convertigo://guides/yaml-editing/ngx-page`.

---

## Add a business sequence
1. Copy the closest existing sequence file of the project (`_c8oProject/sequences/<name>.yaml`) to the new name, and renumber its priorities. A project without a sequence starts from the shapes below, never from a sequence of another project (a `lib_*` project has other connectors and conventions).
2. Add its reference line in `c8oProject.yaml`, among the other sequences in alphabetical order: `  ↓<name> [sequences.GenericSequence]: 🗏 sequences/<name>.yaml`.
3. Its body, at column 0:
   - `accessibility` (`Public`, `Hidden` for a sequence the app calls, `Private` for a helper) and `authenticatedContextRequired` (`true` when it reads protected data), `comment`;
   - its steps, in order; each step's children are indented under it;
   - its input variables last: `↓id [variables.RequestableVariable-<priority>]: ` with `comment`, `description` and, when it has one, `value` (its default).
4. Common steps:
   - call a transaction: `↓call_x [steps.TransactionStep-<p>]: ` with `sourceTransaction: <Project>.<connector>.<transaction>`; a child `↓id [variables.StepVariable-<p>]: ` passes the sequence variable (or context entry) of the same name; with no source, nothing of that name and no `value`, it is not sent and the transaction takes its own default;
   - expose its answer to JavaScript: `↓src_x [steps.JsonSourceStep-<p>]: ` whose `sourceDefinition` is the vector `[<priority of call_x>, ./document]` and `variableName: doc_x`; then `doc_x.document.sql_output` is the array of rows (column names as the SQL aliases);
   - compute: `↓logic [steps.SimpleStep-<p>]: ` with an `expression` (JavaScript ES5 for Rhino: `var`, `function`, no arrow functions, no `let`/`const`); sequence variables are JavaScript variables of the same name, and a call's StepVariable also takes a `var` of the same name; a number computed in JavaScript for a transaction is set as a string (`String(n)`), otherwise 5 arrives as `5.0`;
   - answer: `↓out [steps.JsonToXmlStep-<p>]: ` with `key` (a PLAIN SmartType: the field name) and `jsonObject` (a JS SmartType: the expression of the value, an object or an array), or `JsonObjectStep` / `JsonFieldStep` with SOURCE or JS values as the existing sequences show. Only an output step writes to the answer: a call or a `SimpleStep` writes nothing by itself, and a sequence without an output step answers empty (the sync warns about a new one).
5. A SQL query the sequence needs and the connector lacks is a new transaction in `_c8oProject/connectors/<connector>.yaml`: `↓name [transactions.SqlTransaction]: ` at column 0, `sqlQuery: |` (plain SQL lines, `{var}` for a variable) and its `↓var [variables.RequestableVariable-<p>]: ` children. Copy a transaction of the same connector.
6. Reload, then prove it: `requestable-execute` with `requestable: "<Project>.<sequence>"` and its variables. A sequence with `authenticatedContextRequired: true` needs a signed-in user: pass `authenticatedUser`, or run the project's login sequence first with `before`.
