if (typeof C8O === "undefined") {
  var C8O = {};
}

// The value of a StepVariable (a variable of a TransactionStep or SequenceStep call) is a literal default, never the name of
// a variable. With no source, the engine takes the JavaScript variable of the StepVariable's own name in the sequence scope
// (a sequence variable, a var of an earlier SimpleStep), then the context, and only then its value, sent as text. So a
// call variable fkClient whose value is "idClient" sends the text "idClient" whatever the caller's idClient holds, and a
// variable X whose value is "X" sends the text "X" when X is empty. An agent wrote fkX = "idX" in a Toulouse project,
// taught by two guides of this MCP (feedback group f1ed8472, 30/11). tree-apply warns on such a write
// (js/databaseobject_batch.js) and project-lint reports it (js/tools_project_lint.js, SEQ-CALL-VARIABLE-NAME).
(function () {
  var api = C8O.callVariableValues = C8O.callVariableValues || {};
  api.RULE = "SEQ-CALL-VARIABLE-NAME";

  function text(value) {
    return value === null || value === undefined ? "" : String(value).replace(/^\s+|\s+$/g, "");
  }

  // input: {qname, variable (the StepVariable's name), value (its value), hasSource, callerVariables (the names of the
  // calling sequence's variables)}. {severity, message, fix} or null.
  api.finding = function (input) {
    var i = input || {};
    var name = text(i.variable);
    var value = text(i.value);
    if (!name.length || !value.length || i.hasSource === true || !/^[A-Za-z_$][\w$]*$/.test(value)) {
      return null;
    }
    var callerNames = {};
    (Array.isArray(i.callerVariables) ? i.callerVariables : []).forEach(function (n) {
      callerNames[text(n)] = true;
    });
    if (!callerNames[value]) {
      return null;
    }
    var where = text(i.qname) || name;
    if (value === name) {
      return {
        severity: "warning",
        message: where + ": value \"" + value + "\" is the name of the variable itself. With no source, the call already " +
          "takes the sequence variable " + value + "; the value is only its default, sent as the text \"" + value + "\" when " +
          value + " is empty.",
        fix: "Leave value empty (or give a real default value): the call takes " + value + " by its name."
      };
    }
    return {
      severity: "error",
      message: where + ": value \"" + value + "\" is a literal text, not the sequence variable " + value + ": the call " +
        "receives the text \"" + value + "\". A call variable takes a variable of its own name (" + name + ") only.",
      fix: "Leave value empty and set " + name + " before the call, in a SimpleStep (var " + name + " = " + value + ";), or " +
        "give " + name + " a source; or name the call variable like the sequence variable when the called requestable " +
        "accepts that name."
    };
  };
})();
