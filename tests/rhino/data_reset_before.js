// Run in Rhino 1.9.3 (validate_rhino_round_2312.cjs): the data-reset guard of requestable-execute checks the target of
// the call and each before item, and the transactions a sequence calls through its steps, before anything runs; the
// allowDataReset of the call covers its target only (trial 5 of 23/12). The engine objects are stubs: Java lists, steps
// named by their class, a connector whose SQL empties a table that holds rows.
load("tests/rhino/harness.js");
var marks = {};
var context = {
  set: function (k, v) { marks[k] = v; },
  remove: function (k) { delete marks[k]; }
};
function list(items) {
  var out = new java.util.ArrayList();
  items.forEach(function (item) { out.add(item); });
  return out;
}
function step(className, extra) {
  var out = { getClass: function () { return { getName: function () { return "com.twinsoft.convertigo.beans.steps." + className; } }; },
    isEnabled: function () { return true; } };
  for (var key in extra) {
    out[key] = extra[key];
  }
  return out;
}
var SQL = { init_schema: "CREATE TABLE IF NOT EXISTS clients (id INT);\n\nDELETE FROM clients", list_clients: "SELECT * FROM clients" };
var SEQUENCES = {
  reset_all: [step("BlockStep", { getSteps: function () { return list([step("TransactionStep", { getSourceTransaction: function () { return "Atelier.db.init_schema"; } })]); } })],
  wrapper: [step("SequenceStep", { getSourceSequence: function () { return "Atelier.reset_all"; } })],
  login: [step("SimpleStep", {})],
  maybe: [step("WhileStep", { getSteps: function () { return list([step("TransactionStep", { getSourceTransaction: function () { return "Atelier.db.init_schema"; } })]); } })]
};
var connector = { getTransactionByName: function (name) { return SQL[name] ? { getSqlQuery: function () { return SQL[name]; } } : null; } };
var project = {
  getConnectorByName: function (name) { return name === "db" ? connector : null; },
  getSequenceByName: function (name) { return SEQUENCES[name] ? { getSteps: function () { return list(SEQUENCES[name]); } } : null; }
};
var Packages = { com: { twinsoft: { convertigo: { engine: { Engine: { theApp: { databaseObjectsManager: {
  getOriginalProjectByName: function (name) { return name === "Atelier" ? project : null; } } } } } } } } };
var C8O = {};
function include() {}
load("js/util.js");
var R = C8O.requestable;
R._countRows = function (_connector, tables) {
  return tables.map(function (table) { return { table: table, rows: table === "clients" ? 3 : 0 }; });
};
function call(requestable, extra) {
  var parts = requestable.split(".");
  var plan = { requestable: requestable, project: parts[0], connector: parts.length > 2 ? parts[1] : null, name: parts[parts.length - 1],
    isSequence: parts.length === 2 };
  for (var key in extra) {
    plan[key] = extra[key];
  }
  return plan;
}
function refusal(plan) {
  try {
    R.guardDataResets(plan);
  } catch (e) {
    return String(e.message);
  }
  return null;
}

test("a reset in before, direct or through the sequences it calls, is refused, allowDataReset of the call or not", function () {
  var plan = call("Atelier.db.list_clients", { allowDataReset: true, before: JSON.stringify([{ requestable: "Atelier.login" }, "Atelier.wrapper"]) });
  assert.match(refusal(plan), /^before\[1\] Atelier\.wrapper calls Atelier\.db\.init_schema, which empties or drops tables that hold rows: clients \(3 rows\)\./);
  assert.equal(plan.beforeDone, undefined);
  assert.equal(JSON.parse(marks[R.NOT_RUN_KEY]).before, 1);
  assert.match(refusal(call("Atelier.db.list_clients", { before: ["Atelier.db.init_schema"] })), /^before\[0\] Atelier\.db\.init_schema empties/);
});

test("the target itself runs only with allowDataReset, and what empties nothing runs", function () {
  assert.match(refusal(call("Atelier.db.init_schema")), /^Atelier\.db\.init_schema empties or drops tables that hold rows: clients \(3 rows\)/);
  assert.equal(JSON.parse(marks[R.NOT_RUN_KEY]).requestable, "Atelier.db.init_schema");
  assert.match(refusal(call("Atelier.reset_all")), /^Atelier\.reset_all calls Atelier\.db\.init_schema, which empties/);
  assert.equal(refusal(call("Atelier.db.init_schema", { allowDataReset: true })), null);
  assert.equal(refusal(call("Atelier.wrapper", { allowDataReset: true, before: ["Atelier.login"] })), null);
  assert.equal(refusal(call("Atelier.db.list_clients", { before: ["Atelier.login", "Atelier.db.list_clients"] })), null);
  assert.equal(marks[R.NOT_RUN_KEY], undefined, "a call that runs leaves no mark");
});

test("a reset in a loop or a branch is refused as one that may empty the tables", function () {
  assert.match(refusal(call("Atelier.maybe")), /^Atelier\.maybe calls Atelier\.db\.init_schema in a step that runs under a condition \(a branch or a loop\), which may empty or drop tables that hold rows: clients \(3 rows\)/);
  assert.equal(JSON.parse(marks[R.NOT_RUN_KEY]).conditional, true);
  assert.equal(JSON.stringify(R.resetsBySql({ project: "Atelier", name: "maybe", isSequence: true })),
    JSON.stringify([{ requestable: "Atelier.db.init_schema", tables: ["clients"], conditional: true }]));
});

done();
