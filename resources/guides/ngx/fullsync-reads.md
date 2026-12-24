# FullSync reads in the UI

Read when: FullSync data in a page. Summary: `convertigo://guides/ngx`.
Previous: `convertigo://guides/ngx/smartsource`. Next: `convertigo://guides/ngx/action-data`.

---

## FullSync reads in the UI
A page reads a FullSync database with a `FullSyncViewAction` (a view) or a `FullSyncGetAction` (one document), then binds its answer with a SmartSource of filter `Database`. The SmartSource is not live by itself: `__live` on the action makes it live.
- `marker`: the key of the answer (`fs://<connector>.view#<marker>`, `.get#<marker>`). It holds no view name: make it unique per database and verb in the whole app.
- `__live`: the id of the live task; a second action with the same id cancels the first. Give it the marker. The task runs again when the local database changes, the sync included.

The view is written on the design document, a `couchdb.DesignDocument` under the FullSync connector, with `databaseobject-tree-apply`: `"properties": {"views": {"<view>": {"map": "function (doc) { if (doc.type === 'order') { emit(doc.status, null); } }", "reduce": "_count"}}}` (`reduce` optional, views merged by name).

Action, in the page's load or event (`ngx.components.UIDynamicAction#FullSyncViewAction`):
```json
{"fsview": {"mode": "PLAIN", "value": "<P>.<fsConnector>.<ddoc>.<view>"},
 "marker": {"mode": "PLAIN", "value": "openCount"}, "__live": {"mode": "PLAIN", "value": "openCount"},
 "reduce": {"mode": "PLAIN", "value": "true"}}
```
Source that reads it (`mode` `SOURCE`; `verb` defaults to `get`, write `view`):
```json
{"filter":"Database","project":"<P>","input":"","model":{"data":[{"includeDocs":false,"connector":"<P>.<fsConnector>","document":"<P>.<fsConnector>.<ddoc>","queryview":"<view>","verb":"view","marker":"openCount"}],"path":"?.rows?.[0]?.value","prefix":"","suffix":" ?? 0","custom":"","useCustom":false}}
```
Only `connector`, `verb` and `marker` make the code; the same read in `SCRIPT`: `listen(['fs://<fsConnector>.view#openCount'])?.rows?.[0]?.value ?? 0`.
- A value or a count: a reduce view with `reduce` `true` on the action, path `?.rows?.[0]?.value`, suffix ` ?? 0`. Never `rows.length`: a view answers 500 rows by default.
- A list: `UIControlDirective` `ForEach` on path `?.rows`, item `row`; read `row.value.x`, or `row.doc.x` only with `include_docs` `true` on the action (default `false`).
- One document: `FullSyncGetAction` with `_id`, `marker` and `__live`; source `verb` `get`, path `?.<field>`.
- An agGrid (`lib_ExtendedComponents_ui_ngx`): `rowData` from `?.rows` with suffix ` || []` (undefined shows one blank row and no empty text), `overlayNoRowsTemplate` set, columns `field` `value.x` or `doc.x`, no arrow function in the template.
- Empty local database: before the first answer the source reads `{}`, so keep `?.` and a default. The first query can fail while the design document is not synced yet; the live task stays and answers after the sync. Bind the source in the template, never a copy made once into `router.sharedObject` or a page variable: it stays at its first value.
