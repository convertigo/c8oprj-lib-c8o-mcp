# Mandatory proof sequence

Read when: Mandatory proof sequence. Summary: `convertigo://guides/postgresql`.
Previous: `convertigo://guides/postgresql/overview`.

---

## Mandatory proof sequence
Run these in order before claiming success:
1. At creation only, on a new database: `requestable-execute` on `<PROJECT_NAME>.<CONNECTOR_NAME>.init_schema` (it
   creates the tables and inserts the demo rows; `upsert-crud` already runs it). Never on an app in use: it deletes the
   user's rows, and requestable-execute refuses it when its tables hold rows. Steps 2 to 5 run in every case.
2. `requestable-execute` on `<PROJECT_NAME>.<CONNECTOR_NAME>.list_contacts`
3. `requestable-execute` on `<PROJECT_NAME>.<CONNECTOR_NAME>.count_contacts`
4. `requestable-execute` on `<PROJECT_NAME>.<CONNECTOR_NAME>.list_companies`
5. `requestable-execute` on `<PROJECT_NAME>.<CONNECTOR_NAME>.count_companies`

## Do not do on first pass
- no advanced pagination
- no search/sort extras
- no write-path family unless the brief explicitly requires it
- no dialect exploration beyond the connector plus the five transactions above

## Expected specialist output anchors
- `Primary Target`: `<PROJECT_NAME>.<CONNECTOR_NAME>`
- `Fast-Path Used`: `postgresql-service`
