if (typeof C8O === "undefined") {
  var C8O = {};
}

C8O.crudProof = C8O.crudProof || {};

(function () {
  if (C8O.crudProof._initialized === true) {
    return;
  }
  C8O.crudProof._initialized = true;

  function trimmed(ctx, value) {
    return ctx.trimmed(value);
  }

  function ensureArray(ctx, value) {
    return ctx.ensureArray(value);
  }

  function collectNestedValue(payload, paths) {
    for (var i = 0; i < paths.length; i++) {
      var current = payload;
      var parts = paths[i];
      var ok = true;
      for (var j = 0; j < parts.length; j++) {
        var key = parts[j];
        if (current == null || typeof current !== "object" || !(key in current)) {
          ok = false;
          break;
        }
        current = current[key];
      }
      if (ok && current !== undefined && current !== null) {
        return current;
      }
    }
    return null;
  }

  // The run requestable-execute reports in what requestablePayload answers. Its envelope ({ result: { requestable, status,
  // error, payload } }) always carries the status of the run: "ok", or "error" with the error. The engine's own error
  // document ({ error: { code, message, details } }, no envelope) answers a call that could not start: an unknown
  // sequence, a refusal. crud-proof read the status at the top, where the envelope has none, and took the missing status
  // for "ok": a sequence that does not exist, or that throws, was proven (trial 3 of 23/12).
  function executionRun(payload) {
    if (payload && typeof payload === "object") {
      var envelope = payload.result;
      if (envelope && typeof envelope === "object" && (envelope.requestable !== undefined || envelope.status !== undefined)) {
        return envelope;
      }
      if (payload.status !== undefined) {
        return payload;
      }
      if (payload.error !== undefined && payload.error !== null && payload.error !== "") {
        return { status: "error", error: payload.error };
      }
    }
    return { status: "error", error: { message: "requestable-execute gave no result" } };
  }

  function filledError(value) {
    if (value === null || value === undefined || value === false || value === "") {
      return false;
    }
    return typeof value !== "object" || Object.keys(value).length > 0;
  }

  // One line on why a run failed: the message of the error (the cause the engine gives when the message says nothing).
  function runErrorMessage(error) {
    if (!error || typeof error !== "object") {
      return error == null ? "" : String(error);
    }
    var text = "";
    try {
      if (typeof C8O.requestableFailure === "undefined" || typeof C8O.requestableFailure.messageOf !== "function") {
        include("js/requestable_failure.js");
      }
      text = String(C8O.requestableFailure.messageOf(error) || "");
    } catch (_noExplain) {
      text = "";
    }
    if (!text.length) {
      text = String(error.message || error.cause || "");
    }
    text = text.replace(/\s*\n[\s\S]*$/, "");
    return text.length > 300 ? text.substring(0, 297) + "..." : text;
  }

  // The mark requestable-execute leaves on a refusal that protects the data (js/util.js guardDataReset, NOT_RUN_KEY): the
  // engine copies the variables of the context into its error document, error.context, as variable elements ({attr:
  // {name, value}} once read as JSON). {kind, requestable, tables} for the requestable asked, else null.
  var NOT_RUN_KEY = "lib_ConvertigoMCP.notRun";
  function notRunMark(error, requestable) {
    var found = null;
    var visit = function (node, depth) {
      if (found || !node || typeof node !== "object" || depth > 6) {
        return;
      }
      if (Array.isArray(node)) {
        for (var i = 0; i < node.length; i++) {
          visit(node[i], depth + 1);
        }
        return;
      }
      var attr = node.attr && typeof node.attr === "object" ? node.attr : node;
      if (String(attr.name) === NOT_RUN_KEY && typeof attr.value === "string") {
        try {
          var mark = JSON.parse(attr.value);
          if (mark && typeof mark === "object" && mark.kind) {
            found = mark;
          }
        } catch (_unreadableMark) {}
        return;
      }
      for (var key in node) {
        if (Object.prototype.hasOwnProperty.call(node, key) && key !== "attr") {
          visit(node[key], depth + 1);
        }
      }
    };
    if (error && typeof error === "object") {
      visit(error.context, 0);
    }
    if (!found) {
      return null;
    }
    if (found.requestable && requestable && String(found.requestable) !== String(requestable)) {
      return null;
    }
    return found;
  }

  // A transaction that empties tables holding rows (init_schema of an app in use) is not run by requestable-execute: no
  // failure of the backend, and no proof either. Never a hint to force it: the proof of an app with rows is its list and
  // count transactions.
  function notRunSummary(requestable, mark) {
    var tables = Array.isArray(mark.tables) ? mark.tables.map(String) : [];
    return {
      requestable: requestable,
      status: "not_run",
      ok: false,
      notRun: true,
      reason: String(mark.kind),
      message: "Not run: " + requestable + (mark.transaction ? " calls " + String(mark.transaction) + ", which" : "") +
        (mark.conditional === true ? " may empty or drop" : " empties or drops") + " tables that hold rows" + (tables.length ? " (" + tables.join(", ") +
        ")" : "") + ", and requestable-execute keeps them. This is neither a failure nor a proof, and it does not change the " +
        "status of crud-proof. Leave it out of proofRequestables on an app with rows: its list and count transactions prove " +
        "the backend. Never empty the tables to run it."
    };
  }

  // The run failed when its status is not a success or it carries an error. The requestable's own answer may say so too,
  // with a status of its own at its top ({ status: "error", message }); a sequence of the project that answers normally
  // without a status field is a success.
  function summarizeRequestableProof(ctx, payload, requestable, result) {
    var safe = ctx.toJsonSafe ? ctx.toJsonSafe(payload, {
      warnings: ctx.ensureWarnings(result),
      path: "$.runtimeEvidence." + ctx.normalizedIdentifier(requestable)
    }) : payload;
    var run = executionRun(safe);
    var mark = notRunMark(run.error, requestable);
    if (mark) {
      return notRunSummary(requestable, mark);
    }
    var answer = executionDocument(safe);
    var runStatus = ctx.normalizeStatus(run.status, "error");
    var runFailed = !ctx.isSuccessLikeStatus(runStatus) || filledError(run.error);
    var ownStatus = answer && typeof answer === "object" && !Array.isArray(answer) && typeof answer.status === "string" ?
      ctx.normalizeStatus(answer.status, "") : "";
    var ownFailed = !runFailed && ownStatus.length > 0 && !ctx.isSuccessLikeStatus(ownStatus);
    var summary = {
      requestable: requestable,
      status: runFailed ? (runStatus.toLowerCase() === "ok" ? "error" : runStatus) : (ownFailed ? ownStatus : runStatus),
      ok: !runFailed && !ownFailed
    };
    if (runFailed) {
      summary.message = runErrorMessage(run.error) || ("requestable-execute answered " + runStatus + ".");
    }
    var source = answer && typeof answer === "object" ? answer : safe;

    var totalValue = collectNestedValue(source, [
      ["total"],
      ["result", "total"],
      ["response", "total"],
      ["item", "total"],
      ["document", "total"]
    ]);
    if (totalValue != null && totalValue !== "") {
      var totalNumber = Number(totalValue);
      summary.total = isNaN(totalNumber) ? String(totalValue) : totalNumber;
    }

    var itemsValue = collectNestedValue(source, [
      ["rows"],
      ["result", "rows"],
      ["response", "rows"],
      ["document", "rows"],
      ["items"],
      ["result", "items"],
      ["response", "items"],
      ["document", "items"]
    ]);
    if (Array.isArray(itemsValue)) {
      summary.itemCount = itemsValue.length;
    }
    var rowValue = collectNestedValue(source, [
      ["row"],
      ["result", "row"],
      ["response", "row"],
      ["document", "row"]
    ]);
    if (summary.itemCount == null && rowValue && typeof rowValue === "object") {
      summary.itemCount = 1;
    }

    var sourceValue = collectNestedValue(source, [
      ["source"],
      ["result", "source"],
      ["response", "source"],
      ["document", "source"]
    ]);
    if (sourceValue != null && sourceValue !== "") {
      summary.source = String(sourceValue);
    }

    var messageValue = collectNestedValue(source, [
      ["message"],
      ["result", "message"],
      ["response", "message"],
      ["error"],
      ["result", "error"],
      ["response", "error"]
    ]);
    if (!summary.ok && !summary.message && messageValue != null && messageValue !== "") {
      summary.message = typeof messageValue === "object" ? runErrorMessage(messageValue) : String(messageValue);
    }

    return summary;
  }

  function requestablePayload(ctx, requestable, variables, result, options) {
    var extra = options && typeof options === "object" ? options : {};
    try {
      var args = {
        requestable: requestable,
        variables: variables || {}
      };
      if (extra.recordSchema === true) {
        args.recordSchema = true;
      }
      if (extra.includeLogs === true) {
        args.includeLogs = true;
      }
      if (extra.allowDataReset === true) {
        args.allowDataReset = true;
      }
      return ctx.callInternalSequence("tools_requestable_execute", args);
    } catch (proofError) {
      ctx.addWarning(result, "Unable to execute proof for " + requestable + ": " + String(proofError));
      return {
        status: "error",
        error: String(proofError)
      };
    }
  }

  function proofRequestable(ctx, requestable, variables, result, options) {
    var payload = requestablePayload(ctx, requestable, variables, result, options);
    return summarizeRequestableProof(ctx, payload, requestable, result);
  }

  // requestablePayload answers what requestable-execute answers: { result: { requestable, status, totalItems,
  // payload } }, where payload is the document of the requestable, its first 12 rows for a list. The rows were looked
  // for at the top, as in the document itself, and were never found: upsert-crud could not infer the id of the row it
  // created (status partial), and crud-proof had no parent row to filter a relation with.
  function executionDocument(payload) {
    var envelope = payload && typeof payload === "object" ? payload.result : null;
    if (envelope && typeof envelope === "object" && envelope.requestable !== undefined) {
      return envelope.payload && typeof envelope.payload === "object" ? envelope.payload : {};
    }
    return payload;
  }

  function firstSqlOutputRow(_ctx, payload) {
    payload = executionDocument(payload);
    var row = collectNestedValue(payload, [
      ["row"],
      ["result", "row"],
      ["response", "row"],
      ["document", "row"]
    ]);
    if (row && typeof row === "object") {
      return row;
    }
    var rows = collectNestedValue(payload, [
      ["rows"],
      ["result", "rows"],
      ["response", "rows"],
      ["document", "rows"],
      ["sql_output"],
      ["result", "sql_output"],
      ["response", "sql_output"],
      ["document", "sql_output"]
    ]);
    if (Array.isArray(rows) && rows.length) {
      return rows[0];
    }
    return null;
  }

  function collectSqlOutputRows(_ctx, payload) {
    payload = executionDocument(payload);
    var rows = collectNestedValue(payload, [
      ["rows"],
      ["result", "rows"],
      ["response", "rows"],
      ["document", "rows"],
      ["sql_output"],
      ["result", "sql_output"],
      ["response", "sql_output"],
      ["document", "sql_output"],
      ["transaction", "document", "sql_output"],
      ["result", "transaction", "document", "sql_output"],
      ["response", "transaction", "document", "sql_output"]
    ]);
    if (Array.isArray(rows)) {
      return rows;
    }
    var row = collectNestedValue(payload, [
      ["row"],
      ["result", "row"],
      ["response", "row"],
      ["document", "row"]
    ]);
    return row && typeof row === "object" ? [row] : [];
  }

  function extractRowField(_ctx, row, candidates) {
    if (!row || typeof row !== "object") {
      return null;
    }
    for (var i = 0; i < candidates.length; i++) {
      if (row[candidates[i]] !== undefined && row[candidates[i]] !== null && row[candidates[i]] !== "") {
        return row[candidates[i]];
      }
    }
    return null;
  }

  function rowHasField(_ctx, row, candidates) {
    if (!row || typeof row !== "object") {
      return false;
    }
    for (var i = 0; i < candidates.length; i++) {
      if (row[candidates[i]] !== undefined) {
        return true;
      }
    }
    return false;
  }

  function parseLooseJson(ctx, value) {
    var candidate = value;
    for (var depth = 0; depth < 3; depth++) {
      if (typeof candidate !== "string") {
        return candidate;
      }
      var text = trimmed(ctx, candidate);
      if (!text.length) {
        return "";
      }
      try {
        candidate = JSON.parse(text);
      } catch (_ignoreLooseJson) {
        return text;
      }
    }
    return candidate;
  }

  function toArrayLike(_ctx, value) {
    if (value == null) {
      return null;
    }
    if (Array.isArray(value)) {
      return value.slice();
    }
    try {
      var NativeArray = Packages.org.mozilla.javascript.NativeArray;
      if (value instanceof NativeArray) {
        var nativeLength = Number(value.getLength ? value.getLength() : value.length);
        var nativeItems = [];
        for (var i = 0; i < nativeLength; i++) {
          nativeItems.push(value[i]);
        }
        return nativeItems;
      }
    } catch (_ignoreNativeArray) {}
    try {
      if (value instanceof Packages.java.util.Collection) {
        var collectionItems = [];
        var iterator = value.iterator();
        while (iterator.hasNext()) {
          collectionItems.push(iterator.next());
        }
        return collectionItems;
      }
    } catch (_ignoreJavaCollection) {}
    try {
      var javaClass = value && value.getClass ? value.getClass() : null;
      if (javaClass && javaClass.isArray && javaClass.isArray()) {
        var JavaArray = Packages.java.lang.reflect.Array;
        var arrayLength = JavaArray.getLength(value);
        var arrayItems = [];
        for (var j = 0; j < arrayLength; j++) {
          arrayItems.push(JavaArray.get(value, j));
        }
        return arrayItems;
      }
    } catch (_ignoreJavaArray) {}
    return null;
  }

  function normalizeProofRequestablesInput(ctx, value) {
    var source = value;
    if (source == null) {
      return [];
    }
    var arrayLike = toArrayLike(ctx, source);
    if (arrayLike) {
      return dedupeStrings(ctx, arrayLike);
    }
    if (ctx.toJsonSafe) {
      source = ctx.toJsonSafe(source, { maxDepth: 4 });
      arrayLike = toArrayLike(ctx, source);
      if (arrayLike) {
        return dedupeStrings(ctx, arrayLike);
      }
    }
    if (typeof source === "string") {
      source = parseLooseJson(ctx, source);
    }
    arrayLike = toArrayLike(ctx, source);
    if (arrayLike) {
      return dedupeStrings(ctx, arrayLike);
    }
    if (Array.isArray(source)) {
      return dedupeStrings(ctx, source);
    }
    if (source && typeof source === "object") {
      if (Array.isArray(source.requestables)) {
        return dedupeStrings(ctx, source.requestables);
      }
      arrayLike = toArrayLike(ctx, source.requestables);
      if (arrayLike) {
        return dedupeStrings(ctx, arrayLike);
      }
      if (typeof source.requestables === "string") {
        return normalizeProofRequestablesInput(ctx, source.requestables);
      }
    }
    var text = trimmed(ctx, source);
    if (!text.length) {
      return [];
    }
    if (text.indexOf(",") !== -1) {
      return dedupeStrings(ctx, text.split(","));
    }
    return [text];
  }

  function dedupeStrings(ctx, values) {
    var seen = {};
    var deduped = [];
    var items = ensureArray(ctx, values);
    for (var i = 0; i < items.length; i++) {
      var current = trimmed(ctx, items[i]);
      if (!current.length || seen[current]) {
        continue;
      }
      seen[current] = true;
      deduped.push(current);
    }
    return deduped;
  }

  function resolveProofRequestableQName(ctx, requestable, projectName, connectorName) {
    var text = trimmed(ctx, requestable);
    if (!text.length) {
      return "";
    }
    if (text.indexOf(".") !== -1) {
      if (text.indexOf(projectName + ".") === 0) {
        return text;
      }
      if (text.split(".").length >= 3) {
        return text;
      }
      return projectName + "." + text;
    }
    if (trimmed(ctx, connectorName).length) {
      // a short name is a transaction of the connector, or else a sequence of the project (crud_list_agents): proven as
      // the sequence, not as a transaction that does not exist (trial 5 of 23/12)
      var asTransaction = projectName + "." + connectorName + "." + text;
      if (typeof ctx.resolveQName === "function") {
        try {
          if (!ctx.resolveQName(asTransaction, { optional: true }) && ctx.resolveQName(projectName + "." + text, { optional: true })) {
            return projectName + "." + text;
          }
        } catch (_unresolved) {}
      }
      return asTransaction;
    }
    return projectName + "." + text;
  }

  function connectorNameFromResult(ctx, result, fallback) {
    var explicit = trimmed(ctx, fallback);
    if (explicit.length) {
      return explicit.replace(/^cn:/, "");
    }
    var connectorQName = trimmed(ctx, result && result.connectorQname);
    var match = /\.cn:([^\.]+)$/.exec(connectorQName);
    return match ? trimmed(ctx, match[1]) : "";
  }

  function facadeSequenceToTransactionRequestableQName(ctx, facadeRequestableQName, projectName, facadePrefix, connectorName) {
    var requestable = trimmed(ctx, facadeRequestableQName);
    var connector = trimmed(ctx, connectorName);
    if (!requestable.length || !connector.length) {
      return "";
    }
    var sequenceName = requestable.split(".").pop();
    var prefix = trimmed(ctx, facadePrefix) + "_";
    var transactionName = sequenceName.indexOf(prefix) === 0 ? sequenceName.substring(prefix.length) : sequenceName;
    if (!transactionName.length) {
      return "";
    }
    return projectName + "." + connector + "." + transactionName;
  }

  // requestable a sequence of project that requires a signed-in user (authenticatedContextRequired)?
  function signedInSequence(ctx, projectName, requestable) {
    try {
      var parts = String(requestable).split(".");
      if (parts.length !== 2) {
        return false;
      }
      var project = ctx.findProjectByName ? ctx.findProjectByName(parts[0] || projectName) : null;
      var sequence = project ? project.getSequenceByName(parts[1]) : null;
      return !!(sequence && typeof sequence.getAuthenticatedContextRequired === "function" && sequence.getAuthenticatedContextRequired() == true);
    } catch (_noSequence) {
      return false;
    }
  }

  function proofCheck(ctx, id, ok, message, target) {
    var check = {
      id: trimmed(ctx, id),
      status: ok ? "ok" : "missing",
      ok: ok === true
    };
    if (trimmed(ctx, message).length) {
      check.message = String(message);
    }
    if (trimmed(ctx, target).length) {
      check.target = String(target);
    }
    return check;
  }

  function pushMissing(ctx, result, value) {
    if (!result.missing) {
      result.missing = [];
    }
    if (trimmed(ctx, value).length) {
      result.missing.push(String(value));
    }
  }

  function singularize(ctx, value) {
    var text = trimmed(ctx, value).toLowerCase();
    if (!text.length) {
      return "";
    }
    if (/ies$/.test(text) && text.length > 3) {
      return text.substring(0, text.length - 3) + "y";
    }
    if (/ses$/.test(text) && text.length > 3) {
      return text.substring(0, text.length - 2);
    }
    if (/s$/.test(text) && text.length > 1) {
      return text.substring(0, text.length - 1);
    }
    return text;
  }

  function relationListName(ctx, relation, relations) {
    var childPlural = ctx.pluralize ? ctx.pluralize(ctx.normalizedIdentifier(relation && relation.fromEntity || "")) : ctx.normalizedIdentifier(relation && relation.fromEntity || "");
    var parentSingular = singularize(ctx, relation && relation.toEntity || "");
    var suffix = parentSingular;
    var duplicateCount = 0;
    var entries = ctx.ensureArray(relations);
    for (var i = 0; i < entries.length; i++) {
      var current = entries[i];
      if (!current || current.type !== "many-to-one") {
        continue;
      }
      if (ctx.normalizedIdentifier(current.fromEntity || "") !== ctx.normalizedIdentifier(relation && relation.fromEntity || "")) {
        continue;
      }
      if (ctx.normalizedIdentifier(current.toEntity || "") !== ctx.normalizedIdentifier(relation && relation.toEntity || "")) {
        continue;
      }
      duplicateCount += 1;
    }
    if (duplicateCount > 1) {
      var fromFieldSuffix = ctx.normalizedIdentifier(relation && relation.fromField || "").replace(/_id$/, "");
      if (fromFieldSuffix.length) {
        suffix = fromFieldSuffix;
      }
    }
    return "list_" + childPlural + "_by_" + suffix;
  }

  function relationRequestableQName(ctx, projectName, facadePrefix, relation, relations) {
    return projectName + "." + facadePrefix + "_" + relationListName(ctx, relation, relations);
  }

  function parseRelationDescriptorFromSequenceName(ctx, sequenceName, projectName, facadePrefix) {
    var text = trimmed(ctx, sequenceName);
    var prefix = trimmed(ctx, facadePrefix) + "_";
    if (!text.length || text.indexOf(prefix) !== 0) {
      return null;
    }
    var raw = text.substring(prefix.length);
    var match = /^list_(.+)_by_(.+)$/.exec(raw);
    if (!match) {
      return null;
    }
    return {
      inferred: true,
      type: "many-to-one",
      fromEntity: trimmed(ctx, match[1]),
      toEntity: trimmed(ctx, match[2]),
      txName: raw,
      requestableQName: projectName + "." + text
    };
  }

  function findSequenceByName(ctx, project, name) {
    if (!project || !project.getSequencesList || !trimmed(ctx, name).length) {
      return null;
    }
    try {
      var sequences = project.getSequencesList();
      for (var i = 0; i < sequences.size(); i++) {
        var sequence = sequences.get(i);
        if (trimmed(ctx, sequence && sequence.getName ? sequence.getName() : "") === trimmed(ctx, name)) {
          return sequence;
        }
      }
    } catch (_ignoreFindSequence) {}
    return null;
  }

  function discoverProjectRelationDescriptors(ctx, project, projectName, facadePrefix) {
    var descriptors = [];
    var seen = {};
    if (!project || !project.getSequencesList) {
      return descriptors;
    }
    try {
      var sequences = project.getSequencesList();
      for (var i = 0; i < sequences.size(); i++) {
        var sequence = sequences.get(i);
        var descriptor = parseRelationDescriptorFromSequenceName(ctx, sequence && sequence.getName ? sequence.getName() : "", projectName, facadePrefix);
        if (!descriptor) {
          continue;
        }
        if (seen[descriptor.requestableQName]) {
          continue;
        }
        seen[descriptor.requestableQName] = true;
        descriptors.push(descriptor);
      }
    } catch (_ignoreDiscoverRelations) {}
    return descriptors;
  }

  function requestableVariableNames(ctx, requestableQName, result) {
    try {
      var tree = ctx.callInternalSequence("tools_databaseobject_tree_get", {
        target: requestableQName,
        childrenDepth: 2,
        properties: "none",
        limit: 200
      });
      var names = [];
      function visit(node) {
        if (!node || typeof node !== "object") {
          return;
        }
        var className = trimmed(ctx, node.className);
        if (className.indexOf("variables.RequestableVariable") !== -1) {
          var variableName = trimmed(ctx, node.name);
          if (variableName.length && names.indexOf(variableName) === -1) {
            names.push(variableName);
          }
        }
        var children = node.children || [];
        for (var i = 0; i < children.length; i++) {
          visit(children[i]);
        }
      }
      visit(tree && tree.tree);
      return names;
    } catch (variableError) {
      ctx.addWarning(result, "Unable to inspect requestable variables for " + requestableQName + ": " + String(variableError));
      return [];
    }
  }

  function requestableSecurity(ctx, requestableQName, result) {
    if (!trimmed(ctx, requestableQName).length) {
      return {
        qname: "",
        present: false,
        accessibility: "",
        authenticatedContextRequired: false
      };
    }
    if (!ctx.resolveQName(requestableQName, { optional: true })) {
      return {
        qname: requestableQName,
        present: false,
        accessibility: "",
        authenticatedContextRequired: false
      };
    }
    try {
      var tree = ctx.callInternalSequence("tools_databaseobject_tree_get", {
        target: requestableQName,
        childrenDepth: 0,
        properties: "all",
        limit: 1
      });
      var props = tree && tree.tree && tree.tree.properties ? tree.tree.properties : {};
      return {
        qname: requestableQName,
        present: true,
        accessibility: trimmed(ctx, props.accessibility),
        authenticatedContextRequired: props && props.authenticatedContextRequired === true
      };
    } catch (securityError) {
      ctx.addWarning(result, "Unable to inspect requestable security for " + requestableQName + ": " + String(securityError));
      return {
        qname: requestableQName,
        present: true,
        accessibility: "",
        authenticatedContextRequired: false
      };
    }
  }

  function findParentListRequestableQName(ctx, project, projectName, facadePrefix, parentSingular) {
    var expectedPlural = ctx.pluralize ? ctx.pluralize(parentSingular) : (parentSingular + "s");
    var candidates = [];
    if (trimmed(ctx, expectedPlural).length) {
      candidates.push(trimmed(ctx, expectedPlural));
    }
    candidates.push(trimmed(ctx, parentSingular));
    if (project && project.getSequencesList) {
      try {
        var sequences = project.getSequencesList();
        for (var i = 0; i < sequences.size(); i++) {
          var sequence = sequences.get(i);
          var sequenceName = trimmed(ctx, sequence && sequence.getName ? sequence.getName() : "");
          var prefix = trimmed(ctx, facadePrefix) + "_list_";
          if (sequenceName.indexOf(prefix) !== 0 || sequenceName.indexOf("_by_") !== -1) {
            continue;
          }
          var entityName = sequenceName.substring(prefix.length);
          if (candidates.indexOf(entityName) !== -1 || singularize(ctx, entityName) === singularize(ctx, parentSingular)) {
            return projectName + "." + sequenceName;
          }
        }
      } catch (_ignoreParentRequestable) {}
    }
    return projectName + "." + facadePrefix + "_list_" + expectedPlural;
  }

  function relationDescriptors(ctx, spec, project, facadePrefix) {
    var explicit = ctx.ensureArray(spec && spec.relations);
    var seen = {};
    var descriptors = [];
    for (var i = 0; i < explicit.length; i++) {
      var relation = explicit[i];
      if (!relation || relation.type !== "many-to-one") {
        continue;
      }
      var requestableQName = relationRequestableQName(ctx, spec.project, facadePrefix, relation, explicit);
      seen[requestableQName] = true;
      descriptors.push({
        name: relation.name,
        type: relation.type,
        fromEntity: relation.fromEntity,
        fromField: relation.fromField,
        toEntity: relation.toEntity,
        toField: relation.toField,
        labelAlias: relation.labelAlias || (trimmed(ctx, relation.fromField) + "__label"),
        requestableQName: requestableQName,
        parentListRequestableQName: spec.project + "." + facadePrefix + "_list_" + (ctx.pluralize ? ctx.pluralize(relation.toEntity) : relation.toEntity),
        relationVariableName: relation.fromField
      });
    }
    var discovered = discoverProjectRelationDescriptors(ctx, project, spec.project, facadePrefix);
    for (var j = 0; j < discovered.length; j++) {
      var discoveredDescriptor = discovered[j];
      if (seen[discoveredDescriptor.requestableQName]) {
        continue;
      }
      discoveredDescriptor.parentListRequestableQName = findParentListRequestableQName(ctx, project, spec.project, facadePrefix, discoveredDescriptor.toEntity);
      descriptors.push(discoveredDescriptor);
      seen[discoveredDescriptor.requestableQName] = true;
    }
    return descriptors;
  }

  function relationProofResult(ctx, descriptor, proof, labelPresent) {
    return {
      requestable: descriptor.requestableQName,
      parentRequestable: descriptor.parentListRequestableQName,
      variable: descriptor.relationVariableName,
      labelAlias: descriptor.labelAlias,
      status: proof.status,
      ok: proof.ok === true,
      labelPresent: labelPresent === true
    };
  }

  function buildCrudStatus(ctx, spec, connector, result) {
    var project = ctx.findProjectByName(spec.project);
    var crm = ctx.crmRelationContext(spec);
    var status = {
      status: "ok",
      project: spec.project,
      driverFamily: spec.database.driver.id,
      connectorQname: connector && connector.getFullQName ? String(connector.getFullQName()) : "",
      transactions: {
        present: [],
        missing: []
      },
      sequences: {
        present: [],
        missing: []
      },
      auth: {
        loginRequestable: spec.project + ".auth_login",
        logoutRequestable: spec.project + ".auth_logout",
        loginPresent: false,
        logoutPresent: false,
        loginHidden: false,
        loginAuthenticatedContextRequired: false,
        logoutHidden: false,
        logoutAuthenticatedContextRequired: false,
        facadeHiddenAuthenticatedPresent: [],
        insecureFacadeSequences: []
      },
      crm: {
        enabled: !!crm,
        relationRequestable: crm ? (spec.project + "." + spec.facade.prefix + "_list_company_contacts") : ""
      },
      relations: {
        present: [],
        missing: [],
        proofs: []
      },
      relationDescriptors: [],
      missing: [],
      warnings: []
    };
    var relationDescriptorsOut = relationDescriptors(ctx, spec, project, spec.facade.prefix);
    status.relationDescriptors = relationDescriptorsOut.slice();

    var expectedTransactions = ["init_schema"];
    for (var i = 0; i < spec.entities.length; i++) {
      expectedTransactions.push(ctx.txName(spec.entities[i], "list"));
      expectedTransactions.push(ctx.txName(spec.entities[i], "count"));
      expectedTransactions.push(ctx.txName(spec.entities[i], "read"));
      expectedTransactions.push(ctx.txName(spec.entities[i], "create"));
      expectedTransactions.push(ctx.txName(spec.entities[i], "update"));
      expectedTransactions.push(ctx.txName(spec.entities[i], "delete"));
    }
    for (var relationIndex = 0; relationIndex < relationDescriptorsOut.length; relationIndex++) {
      var relationDescriptor = relationDescriptorsOut[relationIndex];
      if (!relationDescriptor || !trimmed(ctx, relationDescriptor.requestableQName).length) {
        continue;
      }
      if (crm && relationDescriptor.requestableQName === status.crm.relationRequestable) {
        continue;
      }
      var relationTxName = trimmed(ctx, relationDescriptor.requestableQName.split(".").pop()).replace(trimmed(ctx, spec.facade.prefix) + "_", "");
      if (relationTxName.length && expectedTransactions.indexOf(relationTxName) === -1) {
        expectedTransactions.push(relationTxName);
      }
    }
    if (!spec.entities.length && connector && connector.getTransactionsList) {
      try {
        var txList = connector.getTransactionsList();
        for (var txIndex = 0; txIndex < txList.size(); txIndex++) {
          var txNameValue = trimmed(ctx, txList.get(txIndex).getName());
          if (txNameValue.length && expectedTransactions.indexOf(txNameValue) === -1) {
            expectedTransactions.push(txNameValue);
          }
        }
      } catch (_ignoreTxList) {}
    }

    for (var j = 0; j < expectedTransactions.length; j++) {
      var txQName = spec.project + "." + spec.database.connector + "." + expectedTransactions[j];
      if (ctx.resolveQName(txQName, { optional: true })) {
        status.transactions.present.push(txQName);
      } else {
        status.transactions.missing.push(txQName);
        status.missing.push(txQName);
      }
    }
    if (!crm && ctx.resolveQName(spec.project + "." + spec.database.connector + ".list_contacts", { optional: true }) && ctx.resolveQName(spec.project + "." + spec.database.connector + ".list_companies", { optional: true })) {
      crm = { inferred: true };
      status.crm.enabled = true;
      status.crm.relationRequestable = spec.project + "." + spec.facade.prefix + "_list_company_contacts";
    }
    if (status.crm.enabled) {
      var relationTxQName = spec.project + "." + spec.database.connector + ".list_company_contacts";
      if (ctx.resolveQName(relationTxQName, { optional: true })) {
        status.transactions.present.push(relationTxQName);
      } else {
        status.transactions.missing.push(relationTxQName);
        status.missing.push(relationTxQName);
      }
    }

    if (ctx.toBoolean(result.sequence, true)) {
      var facadeSequenceQNames = [];
      for (var k = 0; k < spec.entities.length; k++) {
        var entity = spec.entities[k];
        var verbs = ["list", "count", "read", "create", "update", "delete"];
        for (var v = 0; v < verbs.length; v++) {
          var seqName = spec.facade.prefix + "_" + ctx.txName(entity, verbs[v]);
          var seqQName = spec.project + "." + seqName;
          facadeSequenceQNames.push(seqQName);
          if (ctx.resolveQName(seqQName, { optional: true })) {
            status.sequences.present.push(seqQName);
          } else {
            status.sequences.missing.push(seqQName);
            status.missing.push(seqQName);
          }
        }
      }
      for (var relationSeqIndex = 0; relationSeqIndex < relationDescriptorsOut.length; relationSeqIndex++) {
        var relationRequestableQNameValue = trimmed(ctx, relationDescriptorsOut[relationSeqIndex] && relationDescriptorsOut[relationSeqIndex].requestableQName);
        if (!relationRequestableQNameValue.length || relationRequestableQNameValue === status.crm.relationRequestable) {
          continue;
        }
        if (ctx.resolveQName(relationRequestableQNameValue, { optional: true })) {
          status.sequences.present.push(relationRequestableQNameValue);
          status.relations.present.push(relationRequestableQNameValue);
          facadeSequenceQNames.push(relationRequestableQNameValue);
        } else {
          status.sequences.missing.push(relationRequestableQNameValue);
          status.relations.missing.push(relationRequestableQNameValue);
          status.missing.push(relationRequestableQNameValue);
        }
      }
      if (!spec.entities.length && project && project.getSequencesList) {
        try {
          var sequences = project.getSequencesList();
          var sequencePrefix = spec.project + ".sq:" + spec.facade.prefix + "_";
          for (var seqIndex = 0; seqIndex < sequences.size(); seqIndex++) {
            var sequence = sequences.get(seqIndex);
            var seqQNameAny = sequence.getFullQName ? String(sequence.getFullQName()) : "";
            if (seqQNameAny.indexOf(sequencePrefix) === 0) {
              status.sequences.present.push(seqQNameAny);
            }
          }
        } catch (_ignoreSequencesList) {}
      }
      if (status.crm.enabled) {
        var relationSeqQName = spec.project + "." + spec.facade.prefix + "_list_company_contacts";
        if (ctx.resolveQName(relationSeqQName, { optional: true })) {
          status.sequences.present.push(relationSeqQName);
          facadeSequenceQNames.push(relationSeqQName);
          if (status.relations.present.indexOf(relationSeqQName) === -1) {
            status.relations.present.push(relationSeqQName);
          }
        } else {
          status.sequences.missing.push(relationSeqQName);
          if (status.relations.missing.indexOf(relationSeqQName) === -1) {
            status.relations.missing.push(relationSeqQName);
          }
          status.missing.push(relationSeqQName);
        }
      }

      var loginSecurity = requestableSecurity(ctx, status.auth.loginRequestable, status);
      status.auth.loginPresent = loginSecurity.present === true;
      status.auth.loginHidden = loginSecurity.accessibility === "Hidden";
      status.auth.loginAuthenticatedContextRequired = loginSecurity.authenticatedContextRequired === true;
      if (!loginSecurity.present) {
        status.sequences.missing.push(status.auth.loginRequestable);
        status.missing.push(status.auth.loginRequestable);
      } else {
        status.sequences.present.push(status.auth.loginRequestable);
        if (!status.auth.loginHidden || status.auth.loginAuthenticatedContextRequired) {
          status.missing.push(status.auth.loginRequestable);
        }
      }

      var logoutSecurity = requestableSecurity(ctx, status.auth.logoutRequestable, status);
      status.auth.logoutPresent = logoutSecurity.present === true;
      status.auth.logoutHidden = logoutSecurity.accessibility === "Hidden";
      status.auth.logoutAuthenticatedContextRequired = logoutSecurity.authenticatedContextRequired === true;
      if (!logoutSecurity.present) {
        status.sequences.missing.push(status.auth.logoutRequestable);
        status.missing.push(status.auth.logoutRequestable);
      } else {
        status.sequences.present.push(status.auth.logoutRequestable);
        if (!status.auth.logoutHidden || status.auth.logoutAuthenticatedContextRequired) {
          status.missing.push(status.auth.logoutRequestable);
        }
      }

      facadeSequenceQNames = dedupeStrings(ctx, facadeSequenceQNames);
      for (var securedIndex = 0; securedIndex < facadeSequenceQNames.length; securedIndex++) {
        var securedQName = facadeSequenceQNames[securedIndex];
        var securedSecurity = requestableSecurity(ctx, securedQName, status);
        if (securedSecurity.present && securedSecurity.accessibility === "Hidden" && securedSecurity.authenticatedContextRequired === true) {
          status.auth.facadeHiddenAuthenticatedPresent.push(securedQName);
        } else {
          status.auth.insecureFacadeSequences.push(securedQName);
          status.missing.push(securedQName);
        }
      }
    }

    if (status.missing.length) {
      status.status = "partial";
    }
    return status;
  }

  function inspectCrudStatus(ctx, options) {
    var projectName = trimmed(ctx, options.project);
    if (!projectName.length) {
      throw new Error("project is required");
    }
    var project = ctx.findProjectByName(projectName);
    if (!project) {
      return {
        status: "not_found",
        project: projectName,
        connectorQname: "",
        driverFamily: "",
        missing: [projectName],
        warnings: []
      };
    }
    var facadePrefix = trimmed(ctx, options.facadePrefix || "crud");
    var fakeSpec = {
      project: projectName,
      starter: "ngx",
      facade: {
        prefix: facadePrefix,
        publicListSequence: ""
      },
      seed: {
        enabled: true,
        profile: trimmed(ctx, options.profile || (facadePrefix.toLowerCase() === "crm" ? "crm" : "realistic")),
        rowsPerEntity: trimmed(ctx, options.profile || "").toLowerCase() === "crm" || facadePrefix.toLowerCase() === "crm" ? 20 : 2
      },
      database: ctx.normalizeDatabaseSpec({
        project: projectName,
        database: {
          mode: options.mode || "hsqldb",
          connector: options.connector || "appdb"
        }
      }, {}),
      entities: []
    };
    var connectorName = trimmed(ctx, options.connector || "");
    var connector = ctx.findSqlConnectorInProject(project, connectorName);
    if (!connectorName.length && connector && connector.getName) {
      connectorName = String(connector.getName());
    }
    if (!connector && !connectorName.length) {
      connectorName = fakeSpec.database.connector;
    }
    // The transactions are looked for under the connector found (<Project>db for upsert-crud), never under the
    // placeholder name: without connector, crud-status and crud-proof listed every transaction as missing in appdb.
    fakeSpec.database.connector = connectorName;
    var status = buildCrudStatus(ctx, fakeSpec, connector, {
      sequence: true,
      warnings: []
    });
    if (!connector) {
      status.status = "partial";
      status.missing.push(projectName + "." + connectorName);
    } else {
      status.driverFamily = ctx.inferDriverFamilyFromConnector(connector);
    }
    // An app built otherwise (by hand, or with the business sequence and page generators) has none of the CRUD rail:
    // its status listed the kit's sequences, transactions and globals as missing, as if the app were a broken CRUD.
    if (!hasCrudBusinessSequences(project, facadePrefix)) {
      status.status = "not_crud";
      status.message = "No " + facadePrefix + "_<verb>_<entity> business sequence: " + projectName + " was not built with " +
        "upsert-crud, and the CRUD rail (upsert-crud, crud-status, crud-proof) does not apply to it. Change it with " +
        "the tools its objects come from: databaseobject-tree-get, sql-transaction-create, business-sequence-create, " +
        "ngx-page-create, databaseobject-tree-apply.";
    }
    return status;
  }

  function hasCrudBusinessSequences(project, prefix) {
    var pattern = new RegExp("^" + String(prefix).replace(/[^A-Za-z0-9_]/g, "") + "_(list|count|read|create|update|delete)_");
    try {
      var sequences = project.getSequencesList();
      for (var i = 0; i < sequences.size(); i++) {
        if (pattern.test(String(sequences.get(i).getName()))) {
          return true;
        }
      }
    } catch (_noSequences) {
      return true;
    }
    return false;
  }

  function crudStatus(ctx, options) {
    return inspectCrudStatus(ctx, options || {});
  }

  function crudProof(ctx, options) {
    var opts = options || {};
    var result = inspectCrudStatus(ctx, opts);
    result.requestables = [];
    result.checks = [];

    if (result.status === "not_found") {
      result.checks.push(proofCheck(ctx, "project", false, "Project was not found.", result.project));
      return ctx.toJsonSafe ? ctx.toJsonSafe(result, { warnings: ctx.ensureWarnings(result), path: "$" }) : result;
    }
    if (result.status === "not_crud") {
      result.checks.push(proofCheck(ctx, "crud-rail", false, result.message, result.project));
      return ctx.toJsonSafe ? ctx.toJsonSafe(result, { warnings: ctx.ensureWarnings(result), path: "$" }) : result;
    }

    result.checks.push(proofCheck(ctx, "transactions", !(result.transactions && result.transactions.missing && result.transactions.missing.length), (result.transactions && result.transactions.missing && result.transactions.missing.length) ? "Missing SQL transactions remain." : "", result.connectorQname));
    result.checks.push(proofCheck(ctx, "sequences", !(result.sequences && result.sequences.missing && result.sequences.missing.length), (result.sequences && result.sequences.missing && result.sequences.missing.length) ? "Missing CRUD business sequence or auth sequences remain." : "", result.project));
    result.checks.push(proofCheck(ctx, "relations", !(result.relations && result.relations.missing && result.relations.missing.length), (result.relations && result.relations.missing && result.relations.missing.length) ? "Missing relation CRUD requestables remain." : "", result.project));
    result.checks.push(proofCheck(
      ctx,
      "facade-hidden-authenticated",
      !!(result.auth && result.auth.insecureFacadeSequences && !result.auth.insecureFacadeSequences.length),
      !!(result.auth && result.auth.insecureFacadeSequences && !result.auth.insecureFacadeSequences.length) ? "" : "CRUD business sequences must be hidden and require an authenticated context.",
      result.project
    ));
    result.checks.push(proofCheck(
      ctx,
      "auth-sequences",
      !!(result.auth && result.auth.loginPresent && result.auth.logoutPresent && result.auth.loginHidden && !result.auth.loginAuthenticatedContextRequired && result.auth.logoutHidden && !result.auth.logoutAuthenticatedContextRequired),
      !!(result.auth && result.auth.loginPresent && result.auth.logoutPresent && result.auth.loginHidden && !result.auth.loginAuthenticatedContextRequired && result.auth.logoutHidden && !result.auth.logoutAuthenticatedContextRequired)
        ? ""
        : "Generated auth_login/auth_logout skeleton sequences are missing or expose the wrong visibility/auth settings.",
      result.project
    ));

    var requestables = normalizeProofRequestablesInput(ctx, opts.proofRequestables);
    var connectorName = connectorNameFromResult(ctx, result, opts.connector || "");
    for (var i = 0; i < requestables.length; i++) {
      var qname = resolveProofRequestableQName(ctx, requestables[i], result.project, connectorName);
      if (!qname.length) {
        continue;
      }
      var proof = ctx.proofRequestable(qname, {}, result);
      result.requestables.push(proof);
      if (proof.notRun === true) {
        // neither a failure nor a proof: said apart, out of missing and of the status
        result.notRun = result.notRun || [];
        result.notRun.push({ requestable: qname, reason: proof.reason, message: proof.message });
        continue;
      }
      if (proof.ok !== true && signedInSequence(ctx, result.project, qname)) {
        var calledTransaction = facadeSequenceToTransactionRequestableQName(ctx, qname, result.project,
          trimmed(ctx, opts.facadePrefix || "crud"), connectorName);
        if (calledTransaction.length && !ctx.resolveQName(calledTransaction, { optional: true })) {
          calledTransaction = "";
        }
        proof.message = qname + " requires a signed-in user (authenticatedContextRequired) and crud-proof runs without one: " +
          "it proves nothing here. Prove it with requestable-execute and authenticatedUser (a user of the app, from the " +
          "project notes or the user)" + (calledTransaction.length ? ", or give crud-proof the transaction it calls, " +
          calledTransaction : "") + ". " + (proof.message ? "The engine answered: " + proof.message : "");
        proof.message = proof.message.replace(/\s+$/, "");
      }
      result.checks.push(proofCheck(ctx, "requestable:" + ctx.normalizedIdentifier(qname), proof.ok === true, proof.ok === true ? "" : (proof.message || "Runtime proof failed."), qname));
      if (proof.ok !== true) {
        pushMissing(ctx, result, qname);
      }
    }

    if (!(result.crm && result.crm.enabled)) {
      var project = ctx.findProjectByName(result.project);
      var relationDescriptorsForProof = ctx.ensureArray(result.relationDescriptors);
      if (!relationDescriptorsForProof.length) {
        relationDescriptorsForProof = relationDescriptors(ctx, {
          project: result.project,
          facade: {
            prefix: trimmed(ctx, opts.facadePrefix || "crud")
          },
          relations: []
        }, project, trimmed(ctx, opts.facadePrefix || "crud"));
      }
      for (var relationProofIndex = 0; relationProofIndex < relationDescriptorsForProof.length; relationProofIndex++) {
        var relationDescriptorValue = relationDescriptorsForProof[relationProofIndex];
        if (!relationDescriptorValue || !trimmed(ctx, relationDescriptorValue.requestableQName).length) {
          continue;
        }
        if (!ctx.resolveQName(relationDescriptorValue.requestableQName, { optional: true })) {
          continue;
        }
        var relationVariableNames = requestableVariableNames(ctx, relationDescriptorValue.requestableQName, result);
        var relationVariableName = trimmed(ctx, relationDescriptorValue.relationVariableName || relationVariableNames[0] || "");
        if (!relationVariableName.length && relationVariableNames.length) {
          relationVariableName = trimmed(ctx, relationVariableNames[0]);
        }
        if (!relationVariableName.length) {
          ctx.addWarning(result, "Unable to infer the input variable for relation proof " + relationDescriptorValue.requestableQName + ".");
          continue;
        }
        relationDescriptorValue.relationVariableName = relationVariableName;
        var parentListQName = trimmed(ctx, relationDescriptorValue.parentListRequestableQName);
        if (!parentListQName.length) {
          parentListQName = findParentListRequestableQName(ctx, project, result.project, trimmed(ctx, opts.facadePrefix || "crud"), relationDescriptorValue.toEntity);
        }
        var parentTxQName = facadeSequenceToTransactionRequestableQName(ctx, parentListQName, result.project, trimmed(ctx, opts.facadePrefix || "crud"), connectorName);
        var relationTxQName = facadeSequenceToTransactionRequestableQName(ctx, relationDescriptorValue.requestableQName, result.project, trimmed(ctx, opts.facadePrefix || "crud"), connectorName);
        var parentPayload = ctx.requestablePayload(parentTxQName || parentListQName, {}, result);
        var parentProof = ctx.summarizeRequestableProof(parentPayload, parentTxQName || parentListQName, result);
        result.requestables.push(parentProof);
        result.checks.push(proofCheck(ctx, "requestable:" + ctx.normalizedIdentifier(parentListQName), parentProof.ok === true, parentProof.ok ? "" : (parentProof.message || "Parent list proof failed."), parentListQName));
        var parentRow = ctx.firstSqlOutputRow(parentPayload);
        var parentId = ctx.extractRowField(parentRow, [
          String((relationDescriptorValue.toField || "")).toUpperCase(),
          String(relationDescriptorValue.toField || "").toLowerCase(),
          "ID",
          "id"
        ]);
        var relationVariables = {};
        if (parentId != null && parentId !== "") {
          relationVariables[relationVariableName] = String(parentId);
        } else {
          ctx.addWarning(result, "No parent row was available to filter relation proof " + relationDescriptorValue.requestableQName + ". Falling back to an unfiltered proof.");
        }
        var relationPayload = ctx.requestablePayload(relationTxQName || relationDescriptorValue.requestableQName, relationVariables, result);
        var relationProof = ctx.summarizeRequestableProof(relationPayload, relationTxQName || relationDescriptorValue.requestableQName, result);
        var relationRow = ctx.firstSqlOutputRow(relationPayload);
        var labelAlias = trimmed(ctx, relationDescriptorValue.labelAlias || (relationVariableName + "__label"));
        var labelPresent = !!(labelAlias.length && rowHasField(ctx, relationRow, [
          labelAlias,
          String(labelAlias).toUpperCase(),
          String(labelAlias).toLowerCase()
        ]));
        if (!labelPresent && labelAlias.length) {
          var childListQName = result.project + "." + trimmed(ctx, opts.facadePrefix || "crud") + "_list_" + (ctx.pluralize ? ctx.pluralize(relationDescriptorValue.fromEntity) : relationDescriptorValue.fromEntity);
          var childListTxQName = facadeSequenceToTransactionRequestableQName(ctx, childListQName, result.project, trimmed(ctx, opts.facadePrefix || "crud"), connectorName);
          var childListPayload = ctx.requestablePayload(childListTxQName || childListQName, {}, result);
          var childListRow = ctx.firstSqlOutputRow(childListPayload);
          labelPresent = !!rowHasField(ctx, childListRow, [
            labelAlias,
            String(labelAlias).toUpperCase(),
            String(labelAlias).toLowerCase()
          ]);
        }
        result.requestables.push(relationProof);
        result.relations.proofs.push(relationProofResult(ctx, relationDescriptorValue, relationProof, labelPresent));
        result.checks.push(proofCheck(
          ctx,
          "relation:" + ctx.normalizedIdentifier(relationDescriptorValue.requestableQName),
          relationProof.ok === true,
          relationProof.ok
            ? (parentId == null || parentId === "" ? "Relation proved without a filtered parent sample." : "")
            : (relationProof.message || "Relation requestable proof failed."),
          relationDescriptorValue.requestableQName
        ));
        result.checks.push(proofCheck(ctx, "relation-label:" + ctx.normalizedIdentifier(relationDescriptorValue.requestableQName), labelPresent || relationProof.itemCount === 0, (labelPresent || relationProof.itemCount === 0) ? "" : ("Relation label alias `" + labelAlias + "` is missing from the relation payload."), relationDescriptorValue.requestableQName));
        if (relationProof.ok !== true || !(labelPresent || relationProof.itemCount === 0)) {
          pushMissing(ctx, result, relationDescriptorValue.requestableQName);
        }
      }
    }

    if (result.crm && result.crm.enabled) {
      var companiesRequestable = result.project + "." + trimmed(ctx, opts.facadePrefix || "crud") + "_list_companies";
      var companiesTxRequestable = facadeSequenceToTransactionRequestableQName(ctx, companiesRequestable, result.project, trimmed(ctx, opts.facadePrefix || "crud"), connectorName);
      var companyListPayload = ctx.requestablePayload(companiesTxRequestable || companiesRequestable, {}, result);
      var companyListProof = ctx.summarizeRequestableProof(companyListPayload, companiesTxRequestable || companiesRequestable, result);
      result.requestables.push(companyListProof);
      result.checks.push(proofCheck(ctx, "requestable:" + ctx.normalizedIdentifier(companiesRequestable), companyListProof.ok === true, companyListProof.ok ? "" : (companyListProof.message || "Company list proof failed."), companiesRequestable));
      var firstCompanyRow = ctx.firstSqlOutputRow(companyListPayload);
      var firstCompanyId = ctx.extractRowField(firstCompanyRow, ["ID", "id"]);
      var relationRequestable = result.crm.relationRequestable;
      if (firstCompanyId == null || firstCompanyId === "") {
        result.checks.push(proofCheck(ctx, "crm-company-selection", false, "No company row was available to prove the company->contacts relation.", companiesRequestable));
        pushMissing(ctx, result, relationRequestable);
      } else {
        var relationTxRequestable = facadeSequenceToTransactionRequestableQName(ctx, relationRequestable, result.project, trimmed(ctx, opts.facadePrefix || "crud"), connectorName);
        var relationPayload = ctx.requestablePayload(relationTxRequestable || relationRequestable, { company_id: String(firstCompanyId) }, result);
        var relationProof = ctx.summarizeRequestableProof(relationPayload, relationTxRequestable || relationRequestable, result);
        result.requestables.push(relationProof);
        result.checks.push(proofCheck(ctx, "crm-company-contacts", relationProof.ok === true, relationProof.ok ? "" : (relationProof.message || "Company contacts relation proof failed."), relationRequestable));
        if (relationProof.ok !== true) {
          pushMissing(ctx, result, relationRequestable);
        }
      }
    }

    if (result.transactions && result.transactions.missing) {
      result.missing = result.missing.concat(result.transactions.missing);
    }
    if (result.sequences && result.sequences.missing) {
      result.missing = result.missing.concat(result.sequences.missing);
    }
    result.missing = dedupeStrings(ctx, result.missing);
    result.status = result.missing.length ? "partial" : "success";
    return ctx.toJsonSafe ? ctx.toJsonSafe(result, { warnings: ctx.ensureWarnings(result), path: "$" }) : result;
  }

  C8O.crudProof.summarizeRequestableProof = summarizeRequestableProof;
  C8O.crudProof.requestablePayload = requestablePayload;
  C8O.crudProof.proofRequestable = proofRequestable;
  C8O.crudProof.firstSqlOutputRow = firstSqlOutputRow;
  C8O.crudProof.collectSqlOutputRows = collectSqlOutputRows;
  C8O.crudProof.extractRowField = extractRowField;
  C8O.crudProof.rowHasField = rowHasField;
  C8O.crudProof.dedupeStrings = dedupeStrings;
  C8O.crudProof.normalizeProofRequestablesInput = normalizeProofRequestablesInput;
  C8O.crudProof.resolveProofRequestableQName = resolveProofRequestableQName;
  C8O.crudProof.proofCheck = proofCheck;
  C8O.crudProof.pushMissing = pushMissing;
  C8O.crudProof.buildCrudStatus = buildCrudStatus;
  C8O.crudProof.inspectCrudStatus = inspectCrudStatus;
  C8O.crudProof.crudStatus = crudStatus;
  C8O.crudProof.crudProof = crudProof;
})();
