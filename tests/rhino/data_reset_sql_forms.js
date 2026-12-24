// Run in Rhino 1.9.3 (validate_rhino_round_2312.cjs): the forms of SQL that empty or drop a table, the normal DELETE and
// the SQL words in a string that are none, and the rows of a table whose name can only be read quoted.
load("tests/rhino/harness.js");
var context = { set: function () {}, remove: function () {} };
var Packages = {};
var C8O = {};
function include() {}
load("js/util.js");
var R = C8O.requestable;

test("the forms that empty or drop a table", function () {
  [["DELETE FROM `contact`", "contact"], ["DELETE FROM [dbo].[contact]", "contact"], ["TRUNCATE contact", "contact"],
    ["DELETE FROM contact c", "contact"], ["DELETE contact", "contact"], ["DROP TABLE a, `b`", "a,b"],
    ["DELETE FROM contact -- old rows\nWHERE id = -1", "contact"], ["DELETE FROM`contact`", "contact"], ["DELETE FROM contact WHERE ((1=1))", "contact"],
    ["UPDATE t SET p = 'C:\\' WHERE id = 1; DELETE FROM contact; UPDATE t SET p = 'x' WHERE id = 2", "contact"],
    ["INSERT INTO t VALUES (3, \"a \\\" b\"); DELETE FROM contact; INSERT INTO t VALUES (4, \"x\")", "contact"],
    ["-- seed\nINSERT INTO t VALUES (1, 'l'ancien'); DELETE FROM contact", "contact"],
    ["/* a /* b */ l'ancien */ UPDATE t SET a = 1; DELETE FROM contact", "contact"],
    ["DELETE FROM contact WHERE 1=1", "contact"], ["DELETE FROM contact WHERE TRUE;", "contact"]].forEach(function (c) {
    assert.equal(R.resetTables(c[0]).join(","), c[1], c[0]);
  });
});

test("a normal DELETE, and SQL words in a string or a comment", function () {
  ["DELETE FROM contact WHERE id = {id}", "DELETE FROM contact WHERE 1=1 AND id = 2", "DELETE FROM contact WHERE id IN (SELECT id FROM old)",
    "INSERT INTO faq VALUES ('DROP TABLE t')", "-- DELETE FROM t\nSELECT 1"].forEach(function (sql) {
    assert.equal(R.resetTables(sql).length, 0, sql);
  });
});

test("a long seed is read in a few seconds (500 000 characters each)", function () {
  var repeat = function (text, times) { return new Array(times + 1).join(text); };
  var start = java.lang.System.nanoTime();
  assert.equal(R.resetTables("INSERT INTO t VALUES ('" + repeat("lorem ips ", 50000) + "');" + repeat("INSERT INTO t VALUES (1, 'a b');\n", 15000) +
    "DELETE FROM contact").join(","), "contact");
  assert.equal(R.resetTables("INSERT INTO t VALUES ('" + repeat("l\\'or ", 80000) + "'); DELETE FROM contact").join(","), "contact");
  // one INSERT of many rows
  assert.equal(R.resetTables("INSERT INTO t VALUES " + repeat("(1, 'abc', \"d\"),\n", 30000) + "(1); DELETE FROM contact").join(","), "contact");
  assert.equal(R.resetTables("DELETE FROM " + repeat("a", 500000) + " !").length, 0);
  // a comment opened many times and never closed
  assert.equal(R.resetTables(repeat("/* ", 160000)).length, 0);
  assert.ok((java.lang.System.nanoTime() - start) / 1e9 < 30, "too slow");
});

test("the rows of a table whose name needs its quotes are counted", function () {
  var asked = [];
  var realJava = java;
  var jdbc = {
    getMetaData: function () { return { getIdentifierQuoteString: function () { return "`"; } }; },
    createStatement: function () {
      return { close: function () {}, executeQuery: function (sql) {
        asked.push(sql);
        var rows = { "contact": 3, "`order`": 3, "app.contact": 2, "`Contact`": 5 }[sql.replace("SELECT COUNT(*) FROM ", "")];
        if (rows === undefined) {
          throw new Error("syntax");
        }
        return { next: function () { return true; }, getLong: function () { return rows; } };
      } };
    },
    close: function () {}
  };
  java = { lang: { Class: { forName: function () {} } }, sql: { DriverManager: { getConnection: function () { return jdbc; } } } };
  var counts;
  try {
    counts = R._countRows({ getRealJdbcURL: function () { return "jdbc:mariadb://db/lab"; }, getRealJdbcUserName: function () { return "u"; },
      getRealJdbcUserPassword: function () { return ""; }, getJdbcDriverClassName: function () { return "d"; } }, ["contact", "order", "gone", "contact", "Contact"],
      ["contact", "[order]", "gone", "app.contact", "`Contact`"]);
  } finally {
    java = realJava;
  }
  assert.equal(JSON.stringify(counts), JSON.stringify([{ table: "contact", rows: 3 }, { table: "order", rows: 3 }, { table: "gone", rows: 0 },
    { table: "contact", rows: 2 }, { table: "Contact", rows: 5 }]));
  assert.equal(asked.length, 1 + 3 + 3 + 1 + 1, "the first way that reads the table is enough");
});

done();
