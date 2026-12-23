# REST endpoint (URL mapping)

Read when: Exposing a sequence at a REST URL for another system. Summary: `convertigo://guides/backend`.
Previous: `convertigo://guides/backend/when-to-escalate-to-references`.

---

## REST endpoint: sequence first, then its URL mapping
A sequence is not a REST endpoint by itself. The URL comes from the project's URL mapper:
`core.UrlMapper` (one per project) > `rest.PathMapping` (a path) > one operation per HTTP method
(`rest.GetOperation`, `rest.PostOperation`, `rest.PutOperation`, `rest.DeleteOperation`, `rest.HeadOperation`)
> its parameters and responses. The plan of an endpoint always has these four steps:
1. The target sequence, proven with `requestable-execute` and the variable names the URL will give.
2. The mapping: path, operation, `targetRequestable`, one parameter per value the call sends.
3. Protection: a mapping ignores `accessibility` (see `convertigo://guides/auth`); set `authenticatedContextRequired` on the target when the endpoint needs a signed-in user.
4. The HTTP proof (below), then `project-save`.

Read the project with `databaseobject-tree-get` first: add the `core.UrlMapper` only when the project has none, and confirm classes and properties with `palette-describe`.

## Shapes (databaseobject-tree-apply, inside the UrlMapper)
```json
{"name": "orders", "className": "rest.PathMapping", "properties": {"path": "/orders/{id}"},
 "children": [
  {"name": "Get", "className": "rest.GetOperation",
   "properties": {"targetRequestable": "Shop.getOrder", "outputContent": "toJson"},
   "children": [
    {"name": "id", "className": "rest.PathParameter", "properties": {"required": true}},
    {"name": "fields", "className": "rest.QueryParameter", "properties": {"mappedVariableName": "columns"}},
    {"name": "NotFound", "className": "rest.OperationResponse", "properties": {"statusCode": "404", "statusText": "Not Found"}}
   ]}
 ]}
```
- `{id}` in the path is a `rest.PathParameter` of that name (letters, digits, `_`).
- A parameter gives the target variable of its name, or of `mappedVariableName` when set.
- Other parameter classes: `rest.QueryParameter`, `rest.HeaderParameter`, `rest.FormParameter`, `rest.BodyParameter` (JSON body: `inputContent` `toJson`, or `noConvert` to pass the text).
- `outputContent`: `toJson`, `toXml`, `toBinary`, `toCxml` or `useHeader` (the `Accept` header chooses).
- `terminateSession: true` on an operation ends the engine session after each call (a stateless API).

## HTTP proof
The URL is `<engine>/convertigo/api` + the prefix of the UrlMapper (when set) + the path, for example
`http://localhost:18080/convertigo/api/orders/42`. `requestable-execute` proves the sequence, not the mapping.
- With a shell: `curl -i` the URL with each method, then check the status and the JSON body; once without credentials when the endpoint is protected (expect a refusal).
- Without a shell (Tigo): give the user the exact `curl -i` commands and the expected answers; say the mapping is unproven until they run.
