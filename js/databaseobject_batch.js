/*
 * Batch helpers for DatabaseObject operations.
 *
 * Supported operation types:
 * - create
 * - delete
 * - move
 * - setProperties
 * - upsertTree
 *
 * Execution semantics:
 * - Default behavior stops on first failed operation (onError=stop).
 * - onError=continue applies best-effort and reports all failures.
 * - No automatic rollback is attempted.
 * - Response includes enough information to resume from a specific op index.
 */

if (typeof C8O === "undefined" || typeof C8O.dbo === "undefined") {
  include("js/databaseobject.js");
}
include("js/databaseobject_ops.js");
include("js/sql_dialect.js");

(function () {
  if (typeof C8O === "undefined") {
    return;
  }

  C8O.dbo = C8O.dbo || {};

  function nowMillis() {
    return java.lang.System.currentTimeMillis();
  }

  function asTrimmed(value) {
    if (C8O.util && typeof C8O.util.toTrimmedString === "function") {
      return C8O.util.toTrimmedString(value);
    }
    return value == null ? "" : String(value).trim();
  }

  function asBoolean(value, defaultValue) {
    if (C8O.util && typeof C8O.util.toBoolean === "function") {
      return C8O.util.toBoolean(value, defaultValue);
    }
    if (value === null || value === undefined) {
      return defaultValue;
    }
    var text = String(value).toLowerCase();
    if (text === "true" || text === "1" || text === "yes") {
      return true;
    }
    if (text === "false" || text === "0" || text === "no") {
      return false;
    }
    return defaultValue;
  }

  function safeString(value) {
    if (value === null || value === undefined) {
      return "";
    }
    return String(value);
  }

  function safeJsonStringify(value) {
    try {
      return JSON.stringify(value);
    } catch (_ignoreStringify) {
      return "";
    }
  }

  function isPlainObject(value) {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      return false;
    }
    var tag = Object.prototype.toString.call(value);
    return tag === "[object Object]";
  }

  function unwrapValue(value) {
    if (value && typeof value.unwrap === "function") {
      try {
        value = value.unwrap();
      } catch (_ignoreUnwrap) {}
    }
    if (value != null && typeof value !== "string") {
      try {
        if (value.getClass && String(value.getClass().getName()) === "java.lang.String") {
          return String(value);
        }
      } catch (_ignoreJavaString) {}
    }
    return value;
  }

  function toArrayValue(value) {
    var current = unwrapValue(value);
    if (current == null) {
      return null;
    }
    if (Array.isArray(current)) {
      return current;
    }
    if (
      typeof current !== "string" &&
      typeof current.length === "number" &&
      !(typeof current.charAt === "function" && typeof current.substring === "function")
    ) {
      var outByLength = [];
      for (var i = 0; i < current.length; i++) {
        outByLength.push(unwrapValue(current[i]));
      }
      return outByLength;
    }
    if (typeof current.size === "function" && typeof current.get === "function") {
      var outBySize = [];
      var size = 0;
      try {
        size = current.size();
      } catch (_ignoreSize) {
        size = 0;
      }
      for (var j = 0; j < size; j++) {
        outBySize.push(unwrapValue(current.get(j)));
      }
      return outBySize;
    }
    return null;
  }

  function parseJsonMaybe(value, label, errors, expectedType) {
    var raw = unwrapValue(value);
    if (raw === null || raw === undefined) {
      return null;
    }
    if (expectedType === "array") {
      var arrayValue = toArrayValue(raw);
      if (arrayValue != null) {
        return arrayValue;
      }
    }
    if (expectedType === "object" && isPlainObject(raw)) {
      return raw;
    }
    if (typeof raw === "string") {
      var text = asTrimmed(raw);
      if (!text.length) {
        return null;
      }
      var parsed = C8O.util.tryParseJson ? C8O.util.tryParseJson(text, errors, label) : null;
      if (parsed && typeof parsed === "string") {
        parsed = C8O.util.tryParseJson ? C8O.util.tryParseJson(parsed, errors, label) : null;
      }
      if (expectedType === "array" && !Array.isArray(parsed)) {
        if (errors && errors.push) {
          errors.push({ name: label, message: "Expected a JSON array." });
        }
        return null;
      }
      if (expectedType === "object" && !isPlainObject(parsed)) {
        if (errors && errors.push) {
          errors.push({ name: label, message: "Expected a JSON object." });
        }
        return null;
      }
      return parsed;
    }
    var fallbackText = asTrimmed(String(raw));
    if (fallbackText.length && fallbackText !== "[object Object]") {
      return parseJsonMaybe(fallbackText, label, errors, expectedType);
    }
    return null;
  }

  function parseOperationsInput(rawOperations, errors) {
    var input = unwrapValue(rawOperations);
    if (input == null) {
      return [];
    }
    var asArray = toArrayValue(input);
    if (asArray != null) {
      return asArray;
    }
    if (isPlainObject(input)) {
      return [input];
    }
    var parsedArray = parseJsonMaybe(input, "operations", errors, "array");
    if (parsedArray) {
      return parsedArray;
    }
    if (errors && errors.push) {
      errors.push({ name: "operations", message: "operations must be a JSON array of operation objects." });
    }
    return [];
  }

  function parseChildrenInput(rawChildren, label, errors) {
    var input = unwrapValue(rawChildren);
    if (input === null || input === undefined) {
      return [];
    }
    var asArray = toArrayValue(input);
    if (asArray != null) {
      return asArray;
    }
    var parsed = parseJsonMaybe(input, label, errors, "array");
    if (Array.isArray(parsed)) {
      return parsed;
    }
    if (errors && errors.push) {
      errors.push({ name: label, message: "Expected a JSON array of child nodes." });
    }
    return [];
  }

  function parsePropertiesMap(rawValue, errors, label) {
    var input = unwrapValue(rawValue);
    if (input === null || input === undefined) {
      return {};
    }
    var text = "";
    if (typeof input === "string") {
      text = input;
    } else if (isPlainObject(input) || Array.isArray(input)) {
      // an array of {name, value} entries is a documented form: parsed as JSON text, it read "[object Object]" and
      // answered "SyntaxError: Unexpected token: o" (measured run, 17/11)
      text = safeJsonStringify(input);
    } else {
      var parsed = parseJsonMaybe(input, label, errors, "object");
      if (parsed) {
        text = safeJsonStringify(parsed);
      } else {
        text = safeJsonStringify(input);
      }
    }
    if (!text.length) {
      var fallback = asTrimmed(String(input));
      if (fallback.length && fallback !== "[object Object]") {
        text = fallback;
      }
    }
    if (!text.length) {
      if (errors && errors.push) {
        errors.push({ name: label, message: "Invalid properties payload." });
      }
      return {};
    }
    return C8O.dbo.parsePropertyUpdates(text, errors) || {};
  }

  function parseObjectInput(rawValue, label, errors) {
    var input = unwrapValue(rawValue);
    if (input === null || input === undefined) {
      return null;
    }
    if (isPlainObject(input)) {
      return input;
    }
    if (typeof input === "string" && !asTrimmed(input).length) {
      return null;
    }
    var beforeCount = errors && typeof errors.length === "number" ? errors.length : -1;
    var parsed = parseJsonMaybe(input, label, errors, "object");
    if (isPlainObject(parsed)) {
      return parsed;
    }
    if (errors && errors.push) {
      if (beforeCount >= 0 && errors.length > beforeCount) {
        return null;
      }
      errors.push({ name: label, message: "Expected a JSON object." });
    }
    return null;
  }

  function firstProvidedInput(candidates) {
    if (!Array.isArray(candidates)) {
      return { name: "", value: null };
    }
    for (var i = 0; i < candidates.length; i++) {
      var candidate = candidates[i];
      if (!candidate || !candidate.name) {
        continue;
      }
      var value = unwrapValue(candidate.value);
      if (value === null || value === undefined) {
        continue;
      }
      if (typeof value === "string" && !asTrimmed(value).length) {
        continue;
      }
      return { name: String(candidate.name), value: value };
    }
    return { name: "", value: null };
  }

  C8O.dbo.batchAsTrimmed = asTrimmed;
  C8O.dbo.batchAsBoolean = asBoolean;
  C8O.dbo.batchSafeJsonStringify = safeJsonStringify;
  C8O.dbo.batchIsPlainObject = isPlainObject;
  C8O.dbo.batchUnwrapValue = unwrapValue;
  C8O.dbo.batchParseObjectInput = parseObjectInput;
  C8O.dbo.batchFirstProvidedInput = firstProvidedInput;
  // Warnings tree-apply gives on one written node (tests and callers that check a tree).
  C8O.dbo.batchNodeWarnings = function (dbo, node) {
    var report = { warnings: [] };
    warnNode(dbo, node, report);
    return report.warnings;
  };
  // Warnings a write of these properties gives on one object (tests).
  C8O.dbo.batchHttpPathWarnings = function (dbo, names) {
    var report = { warnings: [] };
    warnHttpPath(dbo, names, report);
    return report.warnings;
  };

  function normalizeOnError(rawOnError, strict) {
    if (strict === true) {
      return "stop";
    }
    var text = asTrimmed(rawOnError).toLowerCase();
    if (text === "continue") {
      return "continue";
    }
    return "stop";
  }

  function normalizeStrategy(rawStrategy, fallback) {
    var base = fallback || {};
    var strategy = {
      replaceOnClassMismatch: asBoolean(base.replaceOnClassMismatch, true),
      pruneMissing: asBoolean(base.pruneMissing, false),
      reorder: asBoolean(base.reorder, true)
    };
    if (!rawStrategy) {
      return strategy;
    }
    if (typeof rawStrategy === "string") {
      var strategyMode = asTrimmed(rawStrategy).toLowerCase();
      if (strategyMode === "replace") {
        strategy.pruneMissing = true;
        return strategy;
      }
      if (strategyMode === "merge") {
        strategy.pruneMissing = false;
        return strategy;
      }
      var parsed = parseJsonMaybe(rawStrategy, "strategy", null, "object");
      if (parsed) {
        rawStrategy = parsed;
      } else {
        return strategy;
      }
    }
    if (!isPlainObject(rawStrategy)) {
      return strategy;
    }
    if (rawStrategy.replaceOnClassMismatch !== undefined) {
      strategy.replaceOnClassMismatch = asBoolean(rawStrategy.replaceOnClassMismatch, strategy.replaceOnClassMismatch);
    }
    if (rawStrategy.pruneMissing !== undefined) {
      strategy.pruneMissing = asBoolean(rawStrategy.pruneMissing, strategy.pruneMissing);
    }
    if (rawStrategy.reorder !== undefined) {
      strategy.reorder = asBoolean(rawStrategy.reorder, strategy.reorder);
    }
    return strategy;
  }

  function shortClassName(className) {
    if (!className) {
      return "";
    }
    return C8O.util.fromFqcn ? C8O.util.fromFqcn(String(className)) : String(className);
  }

  // A desired class with an NGX kind ("ngx.components.UIDynamicElement#Header") matches an object of that Java class and
  // that kind. The Java class of the object never carries the kind: compared as text, every NGX element a tree listed
  // with its kind was taken for a class change, deleted and created again with only the children the tree listed (a
  // merge on a copied page lost its menu button, its footer and the classes of its zones, measured run 17/11).
  function classNamesMatch(runtimeClassName, desiredClassName, runtimeDbo) {
    var runtimeText = asTrimmed(runtimeClassName);
    var desiredText = asTrimmed(desiredClassName);
    if (!desiredText.length) {
      return true;
    }
    var desiredFqcn = C8O.util.toFqcn ? C8O.util.toFqcn(desiredText) : desiredText;
    if (runtimeText === desiredText || runtimeText === desiredFqcn) {
      return true;
    }
    var runtimeShort = shortClassName(runtimeText);
    var desiredShort = shortClassName(desiredFqcn);
    if (runtimeShort === desiredText || runtimeShort === desiredShort) {
      return true;
    }
    var hash = desiredShort.indexOf("#");
    if (hash < 0 || runtimeShort.indexOf("#") >= 0 || runtimeShort !== desiredShort.substring(0, hash)) {
      return false;
    }
    var desiredKind = desiredShort.substring(hash + 1).toLowerCase();
    var logical = "";
    try {
      logical = runtimeDbo && C8O.dbo && typeof C8O.dbo.logicalClassNameForDbo === "function" ? asTrimmed(C8O.dbo.logicalClassNameForDbo(runtimeDbo)) : "";
    } catch (_noLogicalClass) {
      logical = "";
    }
    var logicalHash = logical.indexOf("#");
    // the same Java class, and the same kind when the object's kind is known
    return logicalHash < 0 || logical.substring(logicalHash + 1).toLowerCase() === desiredKind;
  }

  function makeOpError(code, message, phase, detail, qname) {
    var out = {
      code: code || "unknown_error",
      message: safeString(message || ""),
      phase: phase || "",
      qname: qname || ""
    };
    if (detail != null && safeString(detail).length) {
      out.detail = safeString(detail);
    }
    return out;
  }

  function safeQName(dbo) {
    if (!dbo) {
      return "";
    }
    try {
      return String(dbo.getFullQName ? dbo.getFullQName() : dbo.getQName());
    } catch (_ignoreQName) {
      return "";
    }
  }

  function getProjectRef(dbo) {
    if (!dbo) {
      return null;
    }
    try {
      return dbo.getProject ? dbo.getProject() : null;
    } catch (_ignoreProjectRef) {
      return null;
    }
  }

  function addTouchedQName(ctx, qname) {
    var text = asTrimmed(qname);
    if (!text.length) {
      return;
    }
    if (ctx.touchedQNameSet[text]) {
      return;
    }
    ctx.touchedQNameSet[text] = true;
    ctx.touchedQNames.push(text);
  }

  function markProjectTouched(ctx, project, anchorDbo) {
    if (!project || !project.getName) {
      return;
    }
    var name = String(project.getName());
    if (!name.length) {
      return;
    }
    ctx.projectMap[name] = project;
    if (anchorDbo && !ctx.projectAnchorMap[name]) {
      ctx.projectAnchorMap[name] = anchorDbo;
    }
    if (anchorDbo) {
      ctx.projectDboMap = ctx.projectDboMap || {};
      (ctx.projectDboMap[name] = ctx.projectDboMap[name] || []).push(anchorDbo);
    }
  }

  function markDirty(ctx, dbo) {
    if (!dbo) {
      return;
    }
    try {
      dbo.hasChanged = true;
    } catch (_ignoreDboDirty) {}

    var project = getProjectRef(dbo);
    if (project != null) {
      try {
        project.hasChanged = true;
      } catch (_ignoreProjectDirty) {}
      markProjectTouched(ctx, project, dbo);
    }
    addTouchedQName(ctx, safeQName(dbo));
  }

  function markParentDirty(ctx, dbo) {
    if (!dbo || !dbo.getParent) {
      return;
    }
    var parent = null;
    try {
      parent = dbo.getParent();
    } catch (_ignoreParent) {
      parent = null;
    }
    if (parent) {
      markDirty(ctx, parent);
    }
  }

  function incrementMutation(ctx, kind) {
    ctx.summary[kind] = (ctx.summary[kind] || 0) + 1;
  }

  // Notes report expected outcomes (an upsert in place): unlike warnings they do not make the call partial.
  function pushReportNote(report, message) {
    var text = asTrimmed(message);
    if (!text.length) {
      return;
    }
    report.notes = Array.isArray(report.notes) ? report.notes : [];
    if (report.notes.indexOf(text) < 0) {
      report.notes.push(text);
    }
  }

  // "vr:profile" is how a QName shows a variable, not its name: the engine would store vr_profile
  // and callers would send a variable nobody declares. Keep the name after the type prefix.
  function stripQNamePrefix(name, report) {
    var match = /^([a-z]{2,3}):([A-Za-z_][\w-]*)$/.exec(String(name || ""));
    if (!match) {
      return name;
    }
    pushReportWarning(report, "name " + name + " carries the QName prefix \"" + match[1] + ":\"; the object is named " + match[2] +
      " (object names never include the prefix shown in QNames).");
    return match[2];
  }

  function pushReportWarning(report, message) {
    var text = asTrimmed(message);
    if (!text.length) {
      return;
    }
    report.warnings = Array.isArray(report.warnings) ? report.warnings : [];
    if (report.warnings.indexOf(text) < 0) {
      report.warnings.push(text);
    }
  }

  function registerRef(ctx, refId, dbo) {
    var id = asTrimmed(refId);
    if (!id.length || !dbo) {
      return;
    }
    var qname = safeQName(dbo);
    var name = "";
    var priority = "";
    try {
      name = String(dbo.getName());
    } catch (_ignoreName) {
      name = "";
    }
    try {
      priority = String(dbo.priority);
    } catch (_ignorePriority) {
      priority = "";
    }
    var entry = { qname: qname, name: name, priority: priority };
    ctx.refs[id] = entry;
  }

  function resolveRefToken(ctx, token) {
    var text = asTrimmed(token);
    if (!text.length) {
      throw new Error("Empty $ref token.");
    }
    var dot = text.indexOf(".");
    var refId = dot >= 0 ? text.substring(0, dot) : text;
    var field = dot >= 0 ? text.substring(dot + 1) : "qname";
    var entry = ctx.refs[refId];
    if (!entry) {
      throw new Error("Unknown $ref id: " + refId);
    }
    if (entry[field] === undefined || entry[field] === null || String(entry[field]).length === 0) {
      throw new Error("Unknown $ref field: " + text);
    }
    return entry[field];
  }

  function ensureSupportedRefStringSyntax(value) {
    if (typeof value !== "string") {
      return;
    }
    var text = String(value);
    var trimmed = text.trim();
    if (/^\$\{\{[^}]+\}\}$/.test(trimmed)) {
      throw new Error("Unsupported reference syntax '${{...}}'. Use object form {\"$ref\":\"<opId>.<path>\"}.");
    }
  }

  function resolveRefsInValue(ctx, value) {
    if (value === null || value === undefined) {
      return value;
    }
    ensureSupportedRefStringSyntax(value);
    if (Array.isArray(value)) {
      var arrayOut = [];
      for (var i = 0; i < value.length; i++) {
        arrayOut.push(resolveRefsInValue(ctx, value[i]));
      }
      return arrayOut;
    }
    if (isPlainObject(value)) {
      if (value.$ref !== undefined) {
        return resolveRefToken(ctx, value.$ref);
      }
      var objectOut = {};
      var keys = Object.keys(value);
      for (var k = 0; k < keys.length; k++) {
        var key = keys[k];
        objectOut[key] = resolveRefsInValue(ctx, value[key]);
      }
      return objectOut;
    }
    return value;
  }

  function getDirectChildren(parentDbo) {
    var result = [];
    if (!parentDbo || !parentDbo.getDatabaseObjectChildren) {
      return result;
    }
    var list = null;
    try {
      list = parentDbo.getDatabaseObjectChildren();
    } catch (_ignoreChildrenList) {
      list = null;
    }
    if (!list) {
      return result;
    }
    for (var i = 0; i < list.size(); i++) {
      var child = list.get(i);
      if (!child) {
        continue;
      }
      try {
        if (child.getParent() !== parentDbo) {
          continue;
        }
      } catch (_ignoreParentCheck) {}
      result.push(child);
    }
    return result;
  }

  function getChildMapByName(parentDbo, warnings, parentQName, ctx) {
    var map = {};
    var duplicates = {};
    var children = getDirectChildren(parentDbo);
    for (var i = 0; i < children.length; i++) {
      var child = children[i];
      var name = "";
      try {
        name = String(child.getName());
      } catch (_ignoreChildName) {
        name = "";
      }
      if (!name.length) {
        continue;
      }
      if (map[name]) {
        duplicates[name] = true;
        continue;
      }
      map[name] = child;
    }
    var duplicateKeys = Object.keys(duplicates);
    if (duplicateKeys.length && warnings && warnings.push) {
      warnings.push((parentQName || "<unknown>") + ": duplicate child names detected (" + duplicateKeys.join(", ") + ").");
    }
    return map;
  }

  function resolveCreateContext(relatedDbo, modeText) {
    var mode = asTrimmed(modeText).toLowerCase();
    if (!mode.length) {
      mode = "inside";
    }
    if (mode !== "inside" && mode !== "before" && mode !== "after") {
      mode = "inside";
    }
    var parent = null;
    var sibling = null;
    var afterValue = null;
    if (mode === "inside") {
      parent = relatedDbo;
    } else {
      sibling = relatedDbo;
      parent = sibling.getParent();
    }
    if (parent == null) {
      throw new Error("Unable to resolve parent for mode " + mode);
    }
    if (mode === "after" && sibling != null) {
      afterValue = java.lang.Long.valueOf(sibling.priority);
    } else if (mode === "before" && sibling != null) {
      var previous = sibling.getPreviousSiblingInFolder ? sibling.getPreviousSiblingInFolder() : null;
      afterValue = previous != null ? java.lang.Long.valueOf(previous.priority) : java.lang.Long.valueOf(0);
    }
    return {
      mode: mode,
      parent: parent,
      sibling: sibling,
      afterValue: afterValue
    };
  }

  function beanClassExists(className) {
    var text = String(className || "");
    if (text.indexOf("#") !== -1) {
      text = text.substring(0, text.indexOf("#"));
    }
    try {
      Packages.java.lang.Class.forName(text);
      return true;
    } catch (_missing) {
      return false;
    }
  }

  function flushClassNameNotes(ctx, report) {
    var notes = ctx.classNameNotes || [];
    ctx.classNameNotes = [];
    for (var i = 0; i < notes.length; i++) {
      pushReportWarning(report, notes[i]);
    }
  }

  function createObject(ctx, parent, className, name, createContext, updatesForInstantiation) {
    if (!parent) {
      throw new Error("Parent is required");
    }
    var normalizedClassName = className;
    if (normalizedClassName) {
      try {
        normalizedClassName = C8O.util && C8O.util.toFqcn ? C8O.util.toFqcn(normalizedClassName) : normalizedClassName;
      } catch (_ignoreFqcn) {}
    }
    var updateHints = updatesForInstantiation && typeof updatesForInstantiation === "object" ? updatesForInstantiation : {};
    var dbo = null;
    try {
      dbo = C8O.dbo.instantiateForCreate(normalizedClassName, parent, updateHints);
    } catch (instantiateError) {
      var parentQName = "";
      var parentClass = "";
      try {
        parentQName = safeQName(parent);
      } catch (_ignoreParentQName) {}
      try {
        parentClass = parent && parent.getClass ? shortClassName(parent.getClass().getName()) : "";
      } catch (_ignoreParentClass) {}
      throw new Error(
        String(instantiateError) +
        " (child=" + String(name || "") +
        ", class=" + String(normalizedClassName || "") +
        ", parent=" + String(parentQName || "") +
        (parentClass ? ", parentClass=" + String(parentClass) : "") +
        ")"
      );
    }
    var sameName = !dbo && C8O.dbo.suggestBeanClasses ? C8O.dbo.suggestBeanClasses(normalizedClassName) : [];
    // A class named with another package (connectors.SqlTransaction, sequences.RequestableVariable, steps.StepVariable)
    // failed, and the agent sent the same call again before reading the answer: 6 of 12 failures of a usage run (30/10).
    // When no class has that name and one bean class has its simple name, that one is created, and the answer says so.
    if (!dbo && sameName.length === 1 && !beanClassExists(normalizedClassName)) {
      try {
        dbo = C8O.dbo.instantiateForCreate(C8O.util.toFqcn(sameName[0]), parent, updateHints);
      } catch (_ignoreSameName) {
        dbo = null;
      }
      if (dbo) {
        ctx.classNameNotes = (ctx.classNameNotes || []).concat(["className " + className + " was read as " + sameName[0] + "."]);
      }
    }
    if (!dbo) {
      throw new Error(
        "Unable to instantiate class " + normalizedClassName +
        " (child=" + String(name || "") +
        ", parent=" + String(safeQName(parent) || "") + ")" +
        (sameName.length ? ": this class cannot be created (missing or abstract), use className " + sameName.join(" or ") : "")
      );
    }
    dbo.bNew = true;
    dbo.hasChanged = true;
    if (name && name.length) {
      dbo.setName(name);
    }
    var afterValue = createContext && createContext.afterValue !== undefined ? createContext.afterValue : null;
    // A child of a tree goes where the tree puts it (placeFor of upsertChildren): known once the object exists, since
    // only siblings of its folder count (steps, not the variables of the same sequence).
    var placement = null;
    if (createContext && typeof createContext.placeFor === "function") {
      try {
        placement = createContext.placeFor(dbo);
      } catch (_ignorePlacement) {
        placement = null;
      }
      if (placement && placement.afterValue != null) {
        afterValue = placement.afterValue;
      }
    }
    var insertedByPriority = false;
    if (afterValue != null) {
      try {
        parent.add(dbo, afterValue);
        insertedByPriority = true;
      } catch (_ignoreAddWithPriority) {
        insertedByPriority = false;
      }
    }
    if (!insertedByPriority) {
      try {
        parent.add(dbo);
      } catch (addError) {
        // "You cannot add to a project a ... TransactionStep": at before/after places the new object
        // next to the target, under the target's parent.
        var placeMode = createContext && createContext.mode ? String(createContext.mode) : "inside";
        var sibling = createContext && createContext.sibling ? safeQName(createContext.sibling) : "";
        throw new Error(shortClassName(dbo.getClass().getName()) + " cannot go under " + safeQName(parent) +
          " (" + shortClassName(parent.getClass().getName()) + ")" +
          placementHint(String(dbo.getClass().getName()), String(parent.getClass().getName()), safeQName(parent), placeMode, sibling) +
          " Engine: " + String(addError && addError.message ? addError.message : addError).replace(/^.*EngineException: /, ""));
      }
      if (createContext && createContext.mode && createContext.mode !== "inside" && createContext.sibling) {
        var moveResult = C8O.dbo.moveObject({
          qname: safeQName(dbo),
          target: safeQName(createContext.sibling),
          position: String(createContext.mode)
        });
        if (!moveResult || moveResult.done !== true) {
          var reason = moveResult && moveResult.errors && moveResult.errors.length
            ? moveResult.errors[0].message
            : "create fallback move failed";
          throw new Error(reason);
        }
      }
    }
    if (placement && (placement.after || placement.before)) {
      ensurePlacement(ctx, parent, dbo, placement);
    }
    markDirty(ctx, parent);
    markDirty(ctx, dbo);
    return dbo;
  }

  // In a sequence, a step's place is its meaning: a step that reads a variable runs after the step that sets it. A child a
  // tree adds to an ordered parent (steps, page components, variables) goes after its previous sibling in the tree, or
  // before the next sibling that already exists, never at the end by default. A merge used to append it: a SimpleStep sent
  // between the step counting rows and the IfStep reading its variable was saved last, and the sequence failed on every
  // run with "ReferenceError: <variable> is not defined" (measured run, 17/11).
  function isOrderedContainer(dbo) {
    if (!dbo) {
      return false;
    }
    try {
      return dbo instanceof Packages.com.twinsoft.convertigo.beans.core.IContainerOrdered;
    } catch (_noEngineClass) {
      return typeof dbo.increasePriority === "function" && typeof dbo.add === "function";
    }
  }

  function folderKeyOf(dbo) {
    try {
      return String(dbo.getFolderType());
    } catch (_noFolderType) {
      return "";
    }
  }

  function sameDbo(a, b) {
    if (!a || !b) {
      return false;
    }
    if (a === b) {
      return true;
    }
    try {
      return typeof a.equals === "function" && a.equals(b) === true;
    } catch (_ignoreEquals) {
      return false;
    }
  }

  function isDirectChildOf(parent, dbo) {
    try {
      return sameDbo(dbo.getParent(), parent);
    } catch (_ignoreParentOf) {
      return false;
    }
  }

  function priorityLong(value) {
    return java.lang.Long.valueOf(String(value));
  }

  function placedAsAsked(dbo, placement) {
    try {
      if (placement.after) {
        return sameDbo(dbo.getPreviousSiblingInFolder(), placement.after);
      }
      if (placement.before) {
        return sameDbo(placement.before.getPreviousSiblingInFolder(), dbo);
      }
    } catch (_ignorePlacedCheck) {
      return false;
    }
    return true;
  }

  // The new object is checked where the tree put it; out of place, it is moved there once, and an object that cannot be
  // placed is removed: the call fails with what to do, instead of saving a sequence that runs its steps in another order.
  function ensurePlacement(ctx, parent, dbo, placement) {
    if (placedAsAsked(dbo, placement)) {
      return;
    }
    var anchor = placement.after || placement.before;
    var position = placement.after ? "after" : "before";
    try {
      var moved = C8O.dbo.moveObject({ qname: safeQName(dbo), target: safeQName(anchor), position: position });
      if (moved && moved.done === true && placedAsAsked(dbo, placement)) {
        return;
      }
    } catch (_ignorePlacementMove) {}
    // Some parents keep their own order whatever the priority (test cases and mapping responses by name, the variables
    // of an HTTP transaction at the end): there the object stays where the engine put it, with a warning. Steps and
    // page components run or show in their order: refused.
    var placedClass = String(dbo.getClass().getName());
    if (!/\.beans\.(steps|ngx\.components|mobile\.components)\./.test(placedClass)) {
      ctx.classNameNotes = (ctx.classNameNotes || []).concat([String(dbo.getName()) + " stays where " + safeQName(parent) +
        " orders its children, not " + position + " " + String(anchor.getName()) + " as the tree lists it."]);
      return;
    }
    var placedQName = safeQName(dbo);
    try {
      deleteObject(ctx, placedQName);
    } catch (_ignorePlacementCleanup) {}
    throw new Error(String(dbo.getName()) + " could not be placed " + position + " " + String(anchor.getName()) + " in " +
      safeQName(parent) + ", where the tree puts it, so it was not created (the order of " + safeQName(parent) +
      " is the order it runs or shows). Send the tree again, or create it with at:\"" + position + "\" and target " +
      safeQName(anchor) + ".");
  }

  // Why the engine refused an object under a parent, with the way to write it, for the refusal of a create.
  function placementHint(className, parentClassName, parentQName, placeMode, sibling) {
    if (placeMode !== "inside" && sibling.length) {
      return ": at:\"" + placeMode + "\" places it next to " + sibling + ", under that object's parent. To add it inside " + sibling +
        ", use at:\"inside\"; to place it before or after a child, target that child.";
    }
    if (/(Transaction|Sequence)Step$/.test(parentClassName)) {
      return ": a call step only holds its variables. A step that reads its output (JsonSourceStep, SimpleStep, IfStep...) goes after " +
        "it, under the same parent: target " + parentQName + " with at:\"after\", or the parent with at:\"inside\".";
    }
    if (!/StepVariable$/.test(className)) {
      return ".";
    }
    // An agent declared the input of a SQL transaction as a StepVariable (usage tests 30/10).
    return /\.(transactions|sequences)\.\w+$/.test(parentClassName)
      ? ": a transaction or a sequence takes its inputs as RequestableVariable (className variables.RequestableVariable). A StepVariable " +
        "only goes inside a TransactionStep or SequenceStep, to pass a value to the requestable that step calls."
      : ": a StepVariable passes a value to the requestable a TransactionStep or SequenceStep calls, so it only goes inside one of " +
        "them. To declare or set a JavaScript variable, assign it in a SimpleStep (var x = ...;).";
  }

  function deleteObject(ctx, qname) {
    var removeInfo = C8O.dbo.removeObject({ qname: qname });
    if (!removeInfo || removeInfo.removed !== true) {
      var reason = removeInfo && removeInfo.errors && removeInfo.errors.length
        ? removeInfo.errors[0].message
        : "delete operation failed";
      throw new Error(reason);
    }
    return removeInfo;
  }

  // Step sources a delete, a move or a replace left orphan, kept with the report of their operation: the batch warns
  // about those still orphan once every operation ran (a later one may point them at the new step).
  function noteOrphanSources(ctx, report, info, replacement) {
    var orphans = info && Array.isArray(info.orphanedSources) ? info.orphanedSources : [];
    for (var oi = 0; oi < orphans.length; oi++) {
      ctx.orphanSources.push({ report: report, orphan: orphans[oi], replacement: replacement || null });
    }
  }

  function warnOrphanSources(ctx) {
    if (!ctx.orphanSources.length || !C8O.stepSources) {
      return;
    }
    var still = [];
    try {
      still = C8O.stepSources.stillOrphan(ctx.orphanSources.map(function (entry) { return entry.orphan; }));
    } catch (_noRecheck) {
      return;
    }
    var byReport = [];
    for (var ci = 0; ci < ctx.orphanSources.length; ci++) {
      var entry = ctx.orphanSources[ci];
      if (still.indexOf(entry.orphan) < 0) {
        continue;
      }
      var group = null;
      for (var gi = 0; gi < byReport.length; gi++) {
        if (byReport[gi].report === entry.report) {
          group = byReport[gi];
        }
      }
      if (!group) {
        group = { report: entry.report, orphans: [], replacements: {} };
        byReport.push(group);
      }
      group.orphans.push(entry.orphan);
      if (entry.replacement) {
        group.replacements[entry.orphan.gone] = entry.replacement;
      }
    }
    for (var ri = 0; ri < byReport.length; ri++) {
      var texts = C8O.stepSources.warnings(byReport[ri].orphans, byReport[ri].replacements);
      for (var ti = 0; ti < texts.length; ti++) {
        pushReportWarning(byReport[ri].report, texts[ti]);
      }
    }
  }

  function moveObject(ctx, qname, target, position) {
    var moveInfo = C8O.dbo.moveObject({
      qname: qname,
      target: target,
      position: position
    });
    if (!moveInfo || moveInfo.done !== true) {
      var reason = moveInfo && moveInfo.errors && moveInfo.errors.length
        ? moveInfo.errors[0].message
        : "move operation failed";
      throw new Error(reason);
    }
    return moveInfo;
  }

  // importVariables:true on a TransactionStep or SequenceStep creates the step variables of the
  // called requestable (Studio's "import variables"), instead of listing each StepVariable.
  function importStepVariables(ctx, dbo, node, report) {
    if (!node || node.importVariables !== true || !dbo) {
      return;
    }
    if (typeof dbo.importVariableDefinition !== "function") {
      pushReportWarning(report, safeQName(dbo) + ": importVariables only applies to TransactionStep and SequenceStep.");
      return;
    }
    var before = dbo.numberOfVariables ? dbo.numberOfVariables() : 0;
    dbo.importVariableDefinition();
    var after = dbo.numberOfVariables ? dbo.numberOfVariables() : before;
    markDirty(ctx, dbo);
    report.applied.push({ action: "importVariables", qname: safeQName(dbo), added: after - before });
  }

  // A transaction's JavaScript handlers (onTransactionStarted, ...) are a plain field, not a bean
  // property: tree-get shows them as the node key handlers and this writes it ("" removes them).
  function applyTransactionHandlers(ctx, dbo, node, report) {
    if (!dbo || !node || node.handlers === undefined || node.handlers === null) {
      return;
    }
    if (dbo.handlers === undefined || typeof dbo.setExpression !== "function") {
      pushReportWarning(report, safeQName(dbo) + ": handlers only applies to transactions.");
      return;
    }
    var text = String(node.handlers);
    if (String(dbo.getExpression() || "") === text) {
      return;
    }
    dbo.setExpression(text);
    markDirty(ctx, dbo);
    report.applied.push({ action: "setHandlers", qname: safeQName(dbo), length: text.length });
  }

  function applyNodeExtras(ctx, dbo, node, report) {
    applyTransactionHandlers(ctx, dbo, node, report);
    declareSqlVariables(ctx, dbo, node, report);
    warnNode(dbo, node, report);
  }

  function warnNode(dbo, node, report) {
    warnQuotedSqlVariables(dbo, node, report);
    warnAdjacentTexts(dbo, node, report);
    warnNonBooleanCondition(dbo, node, report);
    warnControlEventName(dbo, node, report);
    warnMenuItem(dbo, node, report);
    warnSmtpStep(dbo, node, report);
    warnTemplatePageReference(dbo, node, report);
    warnI18nKeyText(dbo, node, report);
    warnCallVariableNameValue(dbo, node, report);
  }

  // A StepVariable whose value is the name of a variable of the calling sequence sends that name as text
  // (js/call_variable_values.js). The value written now, the source it already has, the calling sequence's variables.
  function warnCallVariableNameValue(dbo, node, report) {
    var props = node && node.properties && typeof node.properties === "object" && !Array.isArray(node.properties) ? node.properties : null;
    if (!props || typeof props.value !== "string") {
      return;
    }
    try {
      if (!/\.Step(?:MultiValued)?Variable$/.test(String(dbo.getClass().getName()))) {
        return;
      }
      if (typeof C8O.callVariableValues === "undefined" && typeof include === "function") {
        include("js/call_variable_values.js");
      }
      if (typeof C8O.callVariableValues === "undefined") {
        return;
      }
      var hasSource = props.sourceDefinition !== undefined ? (Array.isArray(props.sourceDefinition) && props.sourceDefinition.length > 0) :
        (typeof dbo.getSourceDefinition === "function" && dbo.getSourceDefinition() != null && dbo.getSourceDefinition().size() > 0);
      var sequence = dbo.getParent();
      for (var up = 0; up < 40 && sequence && !/\.sequences\./.test(String(sequence.getClass().getName())); up++) {
        sequence = sequence.getParent();
      }
      if (!sequence || typeof sequence.getVariablesList !== "function") {
        return;
      }
      var names = [];
      var variables = sequence.getVariablesList();
      for (var v = 0; v < variables.size(); v++) {
        names.push(String(variables.get(v).getName()));
      }
      var found = C8O.callVariableValues.finding({ qname: safeQName(dbo), variable: String(dbo.getName()), value: props.value,
        hasSource: hasSource, callerVariables: names });
      if (found) {
        pushReportWarning(report, found.message + " " + found.fix);
      }
    } catch (_ignoreCallVariable) {}
  }

  // A UIText whose i18n flag is on renders its textValue as a translation key: without a
  // translation the page shows the key with underscores (run 5 toolbar title).
  function warnI18nKeyText(dbo, node, report) {
    var props = node && node.properties && typeof node.properties === "object" && !Array.isArray(node.properties) ? node.properties : null;
    if (!props || props.textValue === undefined || props.i18n !== undefined) {
      return;
    }
    var i18nOn = false;
    try {
      i18nOn = typeof dbo.isI18n === "function" && dbo.isI18n() === true;
    } catch (_ignoreI18n) {}
    if (i18nOn) {
      pushReportWarning(report, safeQName(dbo) + ": i18n is on, so textValue is a translation key; with no translation the page shows it with underscores. " +
        "Send i18n:false with the text, or add the translation.");
    }
  }

  // c8oPage is the page object inside action scripts; Angular templates (If/ForEach directives)
  // see the page members directly, so c8oPage.local?.x there is undefined: write local?.x.
  function warnTemplatePageReference(dbo, node, report) {
    var props = node && node.properties && typeof node.properties === "object" && !Array.isArray(node.properties) ? node.properties : null;
    if (!props) {
      return;
    }
    // Template-side values: directive expressions, text interpolations and attribute values.
    var templateKeys = ["directiveExpression", "textValue", "attrValue", "directiveSource"];
    for (var tk = 0; tk < templateKeys.length; tk++) {
      var expr = props[templateKeys[tk]];
      if (expr && typeof expr === "object") {
        expr = expr.expression !== undefined ? expr.expression : expr.value;
      }
      if (typeof expr === "string" && /\bc8oPage\./.test(expr)) {
        pushReportWarning(report, safeQName(dbo) + ": " + templateKeys[tk] + " uses c8oPage, which the page template does not have " +
          "(the page fails at run time on c8oPage.local); write local?.x instead of c8oPage.local?.x. c8oPage exists only in action scripts.");
        return;
      }
    }
    // The properties of an element (Disabled, Checked, Value...) are written in the template too; an action's run in the
    // page class, where c8oPage exists. A Disabled with c8oPage.navParams failed the build (run 13b F-10).
    if (!isTemplateElement(dbo)) {
      return;
    }
    for (var key in props) {
      var value = props[key];
      var mode = value && typeof value === "object" ? String(value.mode || "").toUpperCase() : "";
      var code = value && typeof value === "object" ? (value.value !== undefined ? value.value : value.expression) : null;
      if ((mode === "SCRIPT" || mode === "JS") && typeof code === "string" && /\bc8oPage\./.test(code)) {
        pushReportWarning(report, safeQName(dbo) + ": " + key + " uses c8oPage, which the page template does not have, so the build fails " +
          "(TS2339). Write local?.x instead of c8oPage.local?.x, and compute anything else (navParams...) into a local at page enter with a SetLocalAction.");
        return;
      }
    }
  }

  function isTemplateElement(dbo) {
    try {
      var ngx = Packages.com.twinsoft.convertigo.beans.ngx.components;
      return dbo instanceof ngx.UIDynamicElement && !(dbo instanceof ngx.IAction);
    } catch (_notNgx) {
      return false;
    }
  }

  // Two UIText siblings render on one line with no separator ("Active orders7"): each piece of
  // information needs its own element (Label and Note, h3 and p, two classed spans).
  function warnAdjacentTexts(dbo, node, report) {
    var children = node && Array.isArray(node.children) ? node.children : [];
    var previousText = "";
    var previousPiece = null;
    for (var ci = 0; ci < children.length; ci++) {
      var child = children[ci] || {};
      var className = String(child.className || "");
      if (/UIAttribute|UIControlEvent|UIStyle|UIControlVariable|UIDynamicAction|UIDynamicAttr|UICustomAction/.test(className)) {
        continue;
      }
      if (/UIText/.test(className)) {
        var rawValue = child.properties && typeof child.properties === "object" ? child.properties.textValue : undefined;
        var piece = { plain: true, text: "" };
        if (rawValue && typeof rawValue === "object") {
          piece.plain = String(rawValue.mode || "PLAIN").toUpperCase() === "PLAIN";
          piece.text = String(rawValue.value !== undefined ? rawValue.value : (rawValue.expression || ""));
        } else if (typeof rawValue === "string") {
          piece.plain = !/^(script|source):/.test(rawValue);
          piece.text = rawValue.replace(/^plain:/, "");
        }
        // A composed sentence ("Date : ", value, " (" ...) is fine; only a join with no separator glues.
        var endsOpen = previousPiece && previousPiece.plain && (previousPiece.text.length === 0 || /[\s:;,.!?\-\u2013\u2014(\[«]$/.test(previousPiece.text));
        var startsOpen = piece.plain && (piece.text.length === 0 || /^[\s:;,.!?\-\u2013\u2014)\]»]/.test(piece.text));
        var glued = previousText.length && !endsOpen && !startsOpen;
        previousPiece = piece;
        if (glued) {
          pushReportWarning(report, safeQName(dbo) + ": UIText " + previousText + " and " + String(child.name || "") +
            " are siblings, so they render glued on one line. Put each piece in its own element (Label and Note, " +
            "Heading3 and Paragraph, two SpanTag with classes) or merge them into one UIText; see \"Basic presentation\" in convertigo-frontend-ngx.");
          return;
        }
        previousText = String(child.name || "");
      } else {
        previousText = "";
        previousPiece = null;
      }
    }
  }

  // '{x}%' puts a bound parameter inside a SQL string literal: the driver then sees fewer parameters
  // than Convertigo binds and every call fails with "parameter index out of range".
  // The condition of an IfStep, IfThenElseStep or loop step must evaluate to true or false (BlockStep.evaluateStep):
  // anything else stops the sequence with "Invalid step condition". A JS && / || chain returns one of its operands,
  // so "resp && resp.journal" gives an object. Flag a chain whose last operand is a bare value.
  function splitTopLevel(text) {
    var parts = [];
    var depth = 0;
    var quote = "";
    var start = 0;
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (quote) {
        if (ch === "\\") {
          i++;
        } else if (ch === quote) {
          quote = "";
        }
        continue;
      }
      if (ch === "'" || ch === '"' || ch === "`") {
        quote = ch;
      } else if (ch === "(" || ch === "[" || ch === "{") {
        depth++;
      } else if (ch === ")" || ch === "]" || ch === "}") {
        depth--;
      } else if (depth === 0 && (text.substr(i, 2) === "&&" || text.substr(i, 2) === "||")) {
        parts.push(text.substring(start, i));
        start = i + 2;
        i++;
      } else if (depth === 0 && ch === "?") {
        return null; // a ternary decides its own value
      }
    }
    parts.push(text.substring(start));
    return parts;
  }

  // "(a && b)" -> "a && b", only when the first parenthesis closes at the very end.
  function stripOuterParens(text) {
    while (text.charAt(0) === "(" && text.charAt(text.length - 1) === ")") {
      var depth = 0;
      var closesAtEnd = true;
      for (var i = 0; i < text.length; i++) {
        var ch = text.charAt(i);
        depth += ch === "(" ? 1 : (ch === ")" ? -1 : 0);
        if (depth === 0 && i < text.length - 1) {
          closesAtEnd = false;
          break;
        }
      }
      if (!closesAtEnd) {
        break;
      }
      text = text.substring(1, text.length - 1).trim();
    }
    return text;
  }

  function warnNonBooleanCondition(dbo, node, report) {
    var props = node && node.properties && typeof node.properties === "object" && !Array.isArray(node.properties) ? node.properties : null;
    var condition = props ? props.condition : undefined;
    if (typeof condition !== "string") {
      return;
    }
    try {
      var Steps = Packages.com.twinsoft.convertigo.beans.steps;
      if (!(dbo instanceof Steps.IfStep) && !(dbo instanceof Steps.LoopStep)) {
        return;
      }
    } catch (_noClass) {
      return;
    }
    var text = condition.trim();
    text = stripOuterParens(text);
    var parts = splitTopLevel(text);
    if (!parts || parts.length < 2) {
      return;
    }
    var last = stripOuterParens(parts[parts.length - 1].trim());
    if (/^[A-Za-z_$][\w$]*(\s*\.\s*[A-Za-z_$][\w$]*|\[[^\]]+\])*$/.test(last) && !/^(true|false)$/.test(last)) {
      pushReportWarning(report, safeQName(dbo) + ": condition \"" + condition + "\" evaluates to the value of " + last +
        " (a && / || chain returns one of its operands), not to true or false; unless " + last + " is always a boolean, the step stops the sequence with " +
        "\"Invalid step condition\". End with a comparison (" + last + " != null) or wrap it: !!(" + text + ").");
    }
  }

  // A control event fires on the names of its list (onClick, onChange, ionInput...): eventName "click" was accepted and the
  // button did nothing, with no error (run 9a).
  function warnControlEventName(dbo, node, report) {
    var props = node && node.properties && typeof node.properties === "object" && !Array.isArray(node.properties) ? node.properties : null;
    var eventName = props ? props.eventName : undefined;
    if (typeof eventName !== "string" || /^(on|ion)[A-Z]\w*$/.test(eventName.trim())) {
      return;
    }
    var className = "";
    try {
      className = String(dbo.getClass().getName());
    } catch (_noClass) {}
    if (!/\.UIControlEvent$/.test(className)) {
      return;
    }
    // On a shared component instance the event is one of the component's own UICompEvent names (ItemSelected...),
    // generated as (ItemSelected)="...": those names need no on/ion prefix.
    var parentClass = "";
    try {
      parentClass = String(dbo.getParent().getClass().getName());
    } catch (_noParent) {}
    if (/\.UIUseShared$/.test(parentClass)) {
      return;
    }
    var guess = eventName.trim().replace(/^\(|\)$/g, "");
    guess = "on" + guess.charAt(0).toUpperCase() + guess.substring(1);
    pushReportWarning(report, safeQName(dbo) + ": eventName \"" + eventName + "\" is not one of the control events (onClick, onChange, onInput, " +
      "onSubmit, ionChange...): the control gets no handler and does nothing. Write " + guess + ".");
  }

  // Three silent dead ends of a menu item (run 9a, and checked on a test app): its attributes never reach the generated
  // menu, itempage takes the page name (a QName gives routerLink ''), and itemtitle is an expression ({{Text}} breaks the build).
  function warnMenuItem(dbo, node, report) {
    var className = "";
    try {
      className = String(dbo.getClass().getName());
    } catch (_noClass) {}
    if (!/\.UIDynamicMenuItem$/.test(className) || !node || typeof node !== "object") {
      return;
    }
    var qn = safeQName(dbo);
    var children = Array.isArray(node.children) ? node.children : [];
    var hasAttribute = (node.attributes && typeof node.attributes === "object") || children.some(function (child) {
      return child && /UIAttribute|UIDynamicAttr/.test(String(child.className || ""));
    });
    if (hasAttribute) {
      pushReportWarning(report, qn + ": a menu item's attributes are not rendered in the generated menu. To show the item only in some cases, " +
        "wrap it in a UIControlDirective (directiveName If, directiveExpression ...).");
    }
    var props = node.properties && typeof node.properties === "object" && !Array.isArray(node.properties) ? node.properties : {};
    var page = props.itempage;
    if (typeof page === "string" && /[.:]/.test(page)) {
      pushReportWarning(report, qn + ": itempage takes the page name (" + page.replace(/^.*[.:]/, "") + "), not a QName: this one gives an empty link.");
    }
    var title = props.itemtitle && typeof props.itemtitle === "object" ? props.itemtitle.value : props.itemtitle;
    if (typeof title === "string" && title.trim().length && !/^\s*['"`]/.test(title) && !/[()?.+\[]/.test(title)) {
      pushReportWarning(report, qn + ": itemtitle is an expression: write '" + title.replace(/'/g, "\\'") + "' with quotes, " +
        "or the page shows {{" + title + "}} and the build fails.");
    }
  }

  // A failed send only logs an error: the sequence answers success (checked on 8.4.7, run 9a and 9b).
  function warnSmtpStep(dbo, node, report) {
    if (!node || typeof node !== "object" || !node.className) {
      return;
    }
    var className = "";
    try {
      className = String(dbo.getClass().getName());
    } catch (_noClass) {}
    if (/\.SmtpStep$/.test(className)) {
      pushReportWarning(report, safeQName(dbo) + ": SmtpStep never fails the sequence: a failed send only logs an ERROR (log-view q:\"SmtpStep\"). " +
        "When the sequence must know whether the mail left, send it from a SimpleStep with javax.mail and catch the error (convertigo://guides/backend).");
    }
  }

  // The URL of an HTTP transaction joins the root path of its connector and its sub path (js/http_path.js): a written
  // subDir, or a written baseDir, that gives // is a warning (over HTTPS the request goes to another path). Any write
  // of these properties: create, upsert or setProperties.
  function warnHttpPath(dbo, names, report) {
    var classOf = function (bean) {
      try {
        return bean ? String(bean.getClass().getName()).replace(/^com\.twinsoft\.convertigo\.beans\./, "") : "";
      } catch (_noClass) {
        return "";
      }
    };
    var isConnector = function (bean) { return C8O.httpPath.CONNECTOR.test(classOf(bean)); };
    var isTransaction = function (bean) { return C8O.httpPath.TRANSACTION.test(classOf(bean)); };
    var pairs = [];
    if (names.indexOf("subDir") !== -1 && isTransaction(dbo)) {
      pairs.push([dbo.getParent(), dbo]);
    } else if (names.indexOf("baseDir") !== -1 && isConnector(dbo)) {
      var transactions = dbo.getTransactionsList();
      for (var t = 0; t < transactions.size(); t++) {
        pairs.push([dbo, transactions.get(t)]);
      }
    }
    for (var p = 0; p < pairs.length; p++) {
      var connector = pairs[p][0];
      var transaction = pairs[p][1];
      if (isConnector(connector) && isTransaction(transaction)) {
        var message = C8O.httpPath.doubleSlash(safeQName(connector), connector.getBaseDir(), transaction.getSubDir());
        if (message !== null) {
          pushReportWarning(report, safeQName(transaction) + ": " + message);
        }
      }
    }
  }

  function warnQuotedSqlVariables(dbo, node, report) {
    var props = node && node.properties && typeof node.properties === "object" && !Array.isArray(node.properties) ? node.properties : null;
    var query = props ? (props.sqlQuery !== undefined ? props.sqlQuery : props.SqlQuery) : undefined;
    if (typeof query !== "string") {
      return;
    }
    // Walk the SQL string literals ('...', '' being an escaped quote) and look for {variable} inside one.
    var quoted = null;
    var inLiteral = false;
    var literal = "";
    for (var qi = 0; qi < query.length && !quoted; qi++) {
      var ch = query.charAt(qi);
      if (!inLiteral) {
        if (ch === "'") {
          inLiteral = true;
          literal = "";
        }
        continue;
      }
      if (ch === "'") {
        if (query.charAt(qi + 1) === "'") {
          literal += "''";
          qi++;
          continue;
        }
        inLiteral = false;
        // '{x}' alone is a parameter for the engine (it drops the quotes): only other text around a variable breaks.
        if (/\{[A-Za-z_][\w]*\}/.test(literal) && !/^\{[A-Za-z_][\w]*\}$/.test(literal)) {
          quoted = ["'" + literal + "'"];
        }
        continue;
      }
      literal += ch;
    }
    var openQuote = C8O.sqlDialect.unbalancedQuote(query);
    if (openQuote !== null) {
      pushReportWarning(report, safeQName(dbo) + ": sqlQuery has a string literal that is never closed near \"" + openQuote +
        "\"; the transaction fails with \"unexpected token\". Double an apostrophe inside a text: 'd''année'.");
    }
    if (quoted) {
      pushReportWarning(report, safeQName(dbo) + ": sqlQuery has a {variable} inside quotes (" + quoted[0] +
        "); it is bound as a parameter and the call fails with parameter index out of range. Concatenate instead: " + C8O.sqlDialect.likePrefix(C8O.sqlDialect.of(dbo), "x") + ".");
    }
    // A bare number added to a date: refused or misread depending on the database (js/sql_dialect.js).
    var dialect = C8O.sqlDialect.of(dbo);
    var dateMath = C8O.sqlDialect.dateMath(dialect, query);
    if (dateMath) {
      pushReportWarning(report, safeQName(dbo) + ": sqlQuery adds a bare number to a date (" + dateMath.expression + "); " +
        dateMath.message + ". Write " + dateMath.fix + ".");
    }
    // Functions and clauses of another database: FORMATDATETIME, RETURNING, INTERVAL '30 minutes' on HSQLDB (feedback 28/10).
    C8O.sqlDialect.foreignSyntax(dialect, query).forEach(function (found) {
      pushReportWarning(report, safeQName(dbo) + ": sqlQuery has " + C8O.sqlDialect.foreignSyntaxText(found));
    });
    // A variable is always bound as one value: a multivalued one in IN ({x}) is never expanded to a list.
    var inMatch = /\bIN\s*\(\s*\{([A-Za-z_][\w]*)\}\s*\)/i.exec(query);
    if (inMatch && isMultiValuedVariable(dbo, node, inMatch[1])) {
      pushReportWarning(report, safeQName(dbo) + ": sqlQuery uses IN ({" + inMatch[1] + "}) with a multivalued variable; " +
        "the engine binds it as one value (\"[a, b]\"), never as a list, so the filter matches nothing or fails on a cast. " +
        "Pass the list as one comma-separated string and test " + C8O.sqlDialect.inList(dialect, "col", "{" + inMatch[1] + "}") +
        " (see convertigo_integration_sql).");
    }
  }

  function isMultiValuedVariable(dbo, node, name) {
    var children = node && Array.isArray(node.children) ? node.children : [];
    for (var ci = 0; ci < children.length; ci++) {
      if (children[ci] && children[ci].name === name && /MultiValued/.test(String(children[ci].className || ""))) {
        return true;
      }
    }
    try {
      var variable = dbo && dbo.getVariable ? dbo.getVariable(name) : null;
      return variable != null && /MultiValued/.test(String(variable.getClass().getName()));
    } catch (_ignoreVariable) {
      return false;
    }
  }

  // A SqlTransaction declares its {variable} parameters only when its queries are parsed, which
  // otherwise happens at the first execution: parse them as soon as sqlQuery is written, so
  // importVariables on a TransactionStep can see them.
  function declareSqlVariables(ctx, dbo, node, report) {
    if (!dbo || !node || !node.properties) {
      return;
    }
    var className = "";
    try {
      className = String(dbo.getClass().getName());
    } catch (_ignoreClass) {}
    if (!/\.SqlTransaction$/.test(className) || typeof dbo.initializeQueries !== "function") {
      return;
    }
    var props = node.properties;
    var touched = false;
    var names = Array.isArray(props)
      ? props.map(function (entry) { return entry ? (entry.name || entry.key || entry.property || "") : ""; })
      : Object.keys(props);
    for (var i = 0; i < names.length; i++) {
      if (String(names[i]).toLowerCase() === "sqlquery") {
        touched = true;
      }
    }
    if (!touched) {
      return;
    }
    var before = dbo.numberOfVariables ? dbo.numberOfVariables() : 0;
    dbo.initializeQueries(true);
    var after = dbo.numberOfVariables ? dbo.numberOfVariables() : before;
    if (after > before) {
      markDirty(ctx, dbo);
      report.applied.push({ action: "declareSqlVariables", qname: safeQName(dbo), added: after - before });
    }
  }

  // Whether a requestable existed before this conversation: not in the objects its write journal lists as created
  // (js/write_journal.js). Unknown (no conversation, no journal) answers false: nothing is refused then. A test may set
  // C8O.dbo.existedBeforeConversation.
  function requestableExistedBefore(dbo) {
    try {
      if (C8O.dbo && typeof C8O.dbo.existedBeforeConversation === "function") {
        return C8O.dbo.existedBeforeConversation(dbo) === true;
      }
      if (typeof context === "undefined" || !context || !context.server) {
        return false;
      }
      if (typeof C8O.writeJournal === "undefined" || typeof C8O.writeJournal.createdQNames !== "function") {
        include("js/write_journal.js");
      }
      return C8O.writeJournal.createdQNames(context).indexOf(String(safeQName(dbo))) < 0;
    } catch (_unknownJournal) {
      return false;
    }
  }

  function findDirectChildByName(parent, name) {
    var children = getDirectChildren(parent);
    for (var i = 0; i < children.length; i++) {
      if (String(children[i].getName()) === name) {
        return children[i];
      }
    }
    return null;
  }

  // A property the call gave and the object did not take: the operation is partial, never a success.
  function noteUnwritten(report, scopeName, propertyName) {
    report.unwritten = report.unwritten || [];
    report.unwritten.push(scopeName + "." + String(propertyName || "?"));
  }

  function applyProperties(ctx, dbo, rawProperties, scopeName, report) {
    var localErrors = [];
    var propertiesInput = rawProperties;
    try {
      propertiesInput = resolveRefsInValue(ctx, rawProperties);
    } catch (resolveError) {
      report.errors.push(
        makeOpError(
          "reference_error",
          String(resolveError),
          "resolve_properties",
          "",
          safeQName(dbo)
        )
      );
      return { changed: false, names: [], updated: 0 };
    }
    var updates = parsePropertiesMap(propertiesInput, localErrors, scopeName + ".properties");
    for (var e = 0; e < localErrors.length; e++) {
      report.errors.push(makeOpError("set_properties_error", localErrors[e].message || localErrors[e], "parse_properties", "", safeQName(dbo)));
    }

    var propertyNames = Object.keys(updates || {});
    if (!propertyNames.length) {
      return { changed: false, names: [], updated: 0 };
    }

    var reservedKeys = {
      name: true,
      qname: true,
      priority: true,
      classname: true
    };
    var filteredUpdates = {};
    for (var p = 0; p < propertyNames.length; p++) {
      var rawName = propertyNames[p];
      var normalized = C8O.dbo._normalizePropertyLookupKey ? C8O.dbo._normalizePropertyLookupKey(rawName) : String(rawName).toLowerCase();
      // "Name" on an NGX dynamic element is an Ionic property (the kind of an ion-spinner), not the object name.
      var ionName = rawName === "Name" && /\.UIDynamicElement$/.test(String(dbo && dbo.getClass ? dbo.getClass().getName() : ""));
      if (reservedKeys[normalized] && !ionName) {
        if (normalized === "name") {
          if (String(updates[rawName]) === String(dbo.getName())) {
            continue;
          }
          report.warnings.push(scopeName + ": property '" + rawName + "' ignored. Use databaseobject-rename.");
        } else {
          report.warnings.push(scopeName + ": reserved property '" + rawName + "' ignored.");
        }
        noteUnwritten(report, scopeName, rawName);
        continue;
      }
      // A value tree-get cut in the middle is not the property's value: writing it back would lose the cut part.
      var updateText = "";
      try {
        updateText = JSON.stringify(updates[rawName]) || "";
      } catch (_ignoreStringify) {}
      if (updateText.indexOf("characters cut by databaseobject-tree-get") !== -1) {
        report.errors.push(makeOpError("set_properties_error",
          scopeName + ": property '" + rawName + "' holds a value that databaseobject-tree-get cut in the middle. Read the node with maxValueLength=0 and write the whole value.",
          "parse_properties", "", safeQName(dbo)));
        continue;
      }
      filteredUpdates[rawName] = updates[rawName];
    }

    updates = filteredUpdates;
    propertyNames = Object.keys(updates || {});
    if (!propertyNames.length) {
      return { changed: false, names: [], updated: 0 };
    }

    var applyResult = C8O.dbo.applyPropertyUpdates(dbo, updates);
    var applied = applyResult && applyResult.applied ? applyResult.applied : [];
    var skipped = applyResult && applyResult.skipped ? applyResult.skipped : [];
    var applyErrors = applyResult && applyResult.errors ? applyResult.errors : [];

    if (skipped.length) {
      var skippedNames = [];
      for (var sk = 0; sk < skipped.length; sk++) {
        var skippedEntry = skipped[sk];
        skippedNames.push(skippedEntry && typeof skippedEntry === "object"
          ? String(skippedEntry.name || skippedEntry.property || "?") + (skippedEntry.reason ? " (" + skippedEntry.reason + ")" : "")
          : String(skippedEntry));
        noteUnwritten(report, scopeName, skippedEntry && skippedEntry.name);
      }
      report.warnings.push(scopeName + ": " + skipped.length + " property(ies) skipped: " + skippedNames.join(", ") + ".");
    }
    for (var i = 0; i < applyErrors.length; i++) {
      var err = applyErrors[i];
      var errText = err && err.message ? String(err.message) : String(err);
      var errName = err && err.name ? String(err.name) : "";
      if (errName.length && errText.indexOf(errName) !== 0) {
        errText = errName + ": " + errText;
      }
      if (/argument type mismatch/i.test(errText)) {
        errText += /sourceDefinition/i.test(errName)
          ? " (sourceDefinition expects [\"<source step priority>\", \"<xpath>\"] or {\"step\":\"<step name>\",\"xpath\":\"<xpath>\"}, as databaseobject-tree-get shows it)"
          : " (use the value shape that databaseobject-tree-get shows for this property)";
      }
      report.errors.push(
        makeOpError(
          "set_properties_error",
          errText,
          "apply_properties",
          err && err.detail ? err.detail : "",
          safeQName(dbo)
        )
      );
    }

    var changedNames = [];
    for (var a = 0; a < applied.length; a++) {
      if (applied[a] && applied[a].name) {
        changedNames.push(String(applied[a].name));
        var propertyWarnings = applied[a].warnings || [];
        for (var pw = 0; pw < propertyWarnings.length; pw++) {
          report.warnings.push(scopeName + ": " + applied[a].name + ": " + propertyWarnings[pw].code + ": " + propertyWarnings[pw].message);
        }
      }
    }

    if (applied.length) {
      markDirty(ctx, dbo);
      ctx.summary.updatedProperties += applied.length;
      report.applied.push({
        action: "setProperties",
        qname: safeQName(dbo),
        updated: applied.length,
        names: changedNames
      });
    }
    warnHttpPath(dbo, changedNames, report);

    return { changed: applied.length > 0, names: changedNames, updated: applied.length };
  }

  // A merge never moves the children that exist: when the tree lists two of them in the other order than the one they
  // run or show in, the answer says so (one warning) with the move to make.
  function warnOrderDiffers(parentDbo, parentQName, placed, report) {
    var runtime = getDirectChildren(parentDbo);
    var runtimeIndex = function (dbo) {
      for (var r = 0; r < runtime.length; r++) {
        if (sameDbo(runtime[r], dbo)) {
          return r;
        }
      }
      return -1;
    };
    var lastByFolder = {};
    for (var i = 0; i < placed.length; i++) {
      var dbo = placed[i];
      var at = dbo ? runtimeIndex(dbo) : -1;
      if (at < 0) {
        continue;
      }
      var folder = folderKeyOf(dbo);
      var last = lastByFolder[folder];
      if (last && at < last.at) {
        pushReportWarning(report, parentQName + ": the tree lists " + String(dbo.getName()) + " after " + String(last.dbo.getName()) +
          ", but " + String(dbo.getName()) + " comes first in " + parentQName + " (a merge does not move existing children). " +
          "To follow the tree: databaseobject-move {qname:\"" + safeQName(dbo) + "\", target:\"" + safeQName(last.dbo) + "\", position:\"after\"}.");
        return;
      }
      lastByFolder[folder] = { dbo: dbo, at: at };
    }
  }

  // The own attributes and styles of a UI element (folders Attributes and Styles: UIAttribute and its kinds,
  // UIDynamicAttr, UIStyle, UITheme...): they make the element (its class, its id, its SCSS), they are not its content.
  // Answers { attrName } for one ("" for a style or an attribute without a name), null for any other child.
  function ownAttributeOrStyle(dbo) {
    var folder = folderKeyOf(dbo);
    if (folder !== "ATTRIBUTE" && folder !== "STYLE") {
      return null;
    }
    var attrName = "";
    try {
      attrName = typeof dbo.getAttrName === "function" ? asTrimmed(dbo.getAttrName()) : "";
    } catch (_noAttrName) {
      attrName = "";
    }
    return { attrName: attrName };
  }

  // The attrName a child of the tree sets (properties as a map or as [{name, value}], value plain or {value}).
  function patchAttrName(childPatch) {
    var props = isPlainObject(childPatch) ? unwrapValue(childPatch.properties) : null;
    if (typeof props === "string") {
      props = parseJsonMaybe(props, "properties", null, "");
    }
    var value;
    if (Array.isArray(props)) {
      for (var pi = 0; pi < props.length; pi++) {
        var entry = props[pi] || {};
        if (asTrimmed(entry.name || entry.key || entry.property) === "attrName") {
          value = entry.value !== undefined ? entry.value : entry.newValue;
        }
      }
    } else if (isPlainObject(props)) {
      value = props.attrName;
    }
    value = unwrapValue(value);
    if (isPlainObject(value)) {
      value = value.value !== undefined ? value.value : value.text;
    }
    return value === undefined || value === null ? "" : asTrimmed(value);
  }

  // Answer of a replace that kept own attributes and styles (pruneMissing in upsertChildren): one warning per operation,
  // bounded, naming each element and what it kept.
  function warnKeptOwnChildren(kept, report) {
    if (!kept.length) {
      return;
    }
    var shown = kept.slice(0, 6).map(function (entry) {
      var names = entry.names.slice(0, 6).join(", ") + (entry.names.length > 6 ? " (+" + (entry.names.length - 6) + ")" : "");
      return kept.length === 1 ? entry.qname + " the tree did not list: " + names : entry.qname + ": " + names;
    });
    pushReportWarning(report, "Kept the attribute(s)/style(s) of " + (kept.length === 1 ? shown[0] :
      "these elements the tree did not list: " + shown.join("; ") + (kept.length > 6 ? " (+" + (kept.length - 6) + " elements)" : "")) +
      ". mode replace removes the content a tree leaves out, not the element's own attributes and styles (an attribute is " +
      "replaced when the tree lists one with the same attrName). To remove one, use databaseobject-delete.");
  }

  function upsertChildren(ctx, parentDbo, parentQName, childrenPatch, strategy, report) {
    if (!Array.isArray(childrenPatch)) {
      return;
    }

    var runtimeChildMap = getChildMapByName(parentDbo, report.warnings, parentQName, ctx);
    var desiredNames = [];
    var desiredNameSet = {};
    // The order of the tree, for the children of an ordered parent: placed[i] is the object of children[i] once written
    // (existing or created), patchNames[i] its name, read once without the notes stripQNamePrefix gives.
    var ordered = isOrderedContainer(parentDbo);
    var placed = [];
    var patchNames = [];
    for (var pn = 0; pn < childrenPatch.length; pn++) {
      var rawPatchName = isPlainObject(childrenPatch[pn]) ? asTrimmed(childrenPatch[pn].name) : "";
      var prefixed = /^[a-z]{2,3}:([A-Za-z_][\w-]*)$/.exec(rawPatchName);
      patchNames.push(prefixed ? prefixed[1] : rawPatchName);
    }
    var placeAt = function (index) {
      if (!ordered) {
        return null;
      }
      return {
        placeFor: function (dbo) {
          var folder = folderKeyOf(dbo);
          for (var p = index - 1; p >= 0; p--) {
            var previous = placed[p];
            if (previous && isDirectChildOf(parentDbo, previous) && folderKeyOf(previous) === folder) {
              return { after: previous, afterValue: priorityLong(previous.priority) };
            }
          }
          for (var n = index + 1; n < patchNames.length; n++) {
            var next = patchNames[n].length ? runtimeChildMap[patchNames[n]] : null;
            if (next && isDirectChildOf(parentDbo, next) && folderKeyOf(next) === folder) {
              var beforeNext = next.getPreviousSiblingInFolder ? next.getPreviousSiblingInFolder() : null;
              return { before: next, afterValue: priorityLong(beforeNext ? beforeNext.priority : 0) };
            }
          }
          return null;
        }
      };
    };

    for (var i = 0; i < childrenPatch.length; i++) {
      var childPatchRaw = childrenPatch[i];
      if (!isPlainObject(childPatchRaw)) {
        report.errors.push(makeOpError("upsert_error", parentQName + ": child patch must be an object.", "upsert_validate", "", parentQName));
        continue;
      }

      var childPatch = childPatchRaw;
      try {
        childPatch = resolveRefsInValue(ctx, childPatchRaw);
      } catch (resolveError) {
        report.errors.push(
          makeOpError(
            "reference_error",
            parentQName + ": unable to resolve child references - " + String(resolveError),
            "upsert_ref",
            "",
            parentQName
          )
        );
        continue;
      }

      var childName = stripQNamePrefix(asTrimmed(childPatch.name), report);
      if (!childName.length) {
        report.errors.push(makeOpError("upsert_error", parentQName + ": child patch requires name.", "upsert_validate", "", parentQName));
        continue;
      }

      desiredNames.push(childName);
      desiredNameSet[childName] = true;

      var childClass = asTrimmed(childPatch.className);
      var childQName = parentQName + "." + childName;
      var nestedChildren = parseChildrenInput(childPatch.children, childQName + ".children", []);
      var runtimeChild = runtimeChildMap[childName] || null;

      if (!runtimeChild) {
        if (!childClass.length) {
          report.errors.push(makeOpError("upsert_error", parentQName + ": className required to create child " + childName, "upsert_create", "", parentQName));
          continue;
        }
        var childUpdates = parsePropertiesMap(childPatch.properties, [], childQName + ".properties");
        var createdChild = createObject(ctx, parentDbo, childClass, childName, placeAt(i), childUpdates);
        flushClassNameNotes(ctx, report);
        placed[i] = createdChild;
        report.applied.push({
          action: "create",
          parentQName: parentQName,
          qname: safeQName(createdChild),
          name: String(createdChild.getName()),
          className: shortClassName(createdChild.getClass().getName())
        });
        incrementMutation(ctx, "created");
        if (childPatch.id !== undefined) {
          registerRef(ctx, childPatch.id, createdChild);
        }

        applyProperties(ctx, createdChild, childPatch.properties, safeQName(createdChild), report);
        importStepVariables(ctx, createdChild, childPatch, report);
        applyNodeExtras(ctx, createdChild, childPatch, report);
        upsertChildren(ctx, createdChild, safeQName(createdChild), nestedChildren, strategy, report);
        continue;
      }

      var runtimeClass = runtimeChild.getClass ? String(runtimeChild.getClass().getName()) : "";
      if (childClass.length && !classNamesMatch(runtimeClass, childClass, runtimeChild)) {
        if (!strategy.replaceOnClassMismatch) {
          report.errors.push(
            makeOpError(
              "upsert_error",
              parentQName + ": class mismatch for child " + childName + " (runtime=" + shortClassName(runtimeClass) + ", desired=" + childClass + ")",
              "upsert_class_mismatch",
              "",
              safeQName(runtimeChild)
            )
          );
          continue;
        }

        var deleted = deleteObject(ctx, safeQName(runtimeChild));
        report.applied.push({ action: "delete", qname: deleted.qname });
        incrementMutation(ctx, "deleted");

        var recreateUpdates = parsePropertiesMap(childPatch.properties, [], childQName + ".properties");
        var recreated = createObject(ctx, parentDbo, childClass, childName, placeAt(i), recreateUpdates);
        flushClassNameNotes(ctx, report);
        noteOrphanSources(ctx, report, deleted, { qname: safeQName(recreated), priority: C8O.stepSources ? C8O.stepSources.priorityOf(recreated) : "" });
        placed[i] = recreated;
        report.applied.push({
          action: "create",
          parentQName: parentQName,
          qname: safeQName(recreated),
          name: String(recreated.getName()),
          className: shortClassName(recreated.getClass().getName())
        });
        incrementMutation(ctx, "created");
        ctx.summary.replaced += 1;
        if (childPatch.id !== undefined) {
          registerRef(ctx, childPatch.id, recreated);
        }

        applyProperties(ctx, recreated, childPatch.properties, safeQName(recreated), report);
        importStepVariables(ctx, recreated, childPatch, report);
        applyNodeExtras(ctx, recreated, childPatch, report);
        upsertChildren(ctx, recreated, safeQName(recreated), nestedChildren, strategy, report);
        continue;
      }

      placed[i] = runtimeChild;
      if (childPatch.id !== undefined) {
        registerRef(ctx, childPatch.id, runtimeChild);
      }
      applyProperties(ctx, runtimeChild, childPatch.properties, safeQName(runtimeChild), report);
      importStepVariables(ctx, runtimeChild, childPatch, report);
      applyNodeExtras(ctx, runtimeChild, childPatch, report);
      upsertChildren(ctx, runtimeChild, safeQName(runtimeChild), nestedChildren, strategy, report);
    }

    if (ordered) {
      warnOrderDiffers(parentDbo, parentQName, placed, report);
    }

    if (strategy.pruneMissing) {
      // A replace rewrites what a node contains, not the node: its own attributes and styles the tree leaves out are
      // kept, at every level of the tree, unless the tree lists another attribute with the same attrName (it replaces
      // it). An agent filling the content zone of a copied page sent the zone with its new content only, and the zone
      // lost its class and its look (measured run, 17/11). databaseobject-delete removes one.
      var listedAttrNames = {};
      for (var la = 0; la < childrenPatch.length; la++) {
        var listedAttrName = patchAttrName(childrenPatch[la]);
        if (listedAttrName.length) {
          listedAttrNames[listedAttrName] = true;
        }
      }
      var keptOwn = [];
      var runtimeChildren = getDirectChildren(parentDbo);
      for (var r = 0; r < runtimeChildren.length; r++) {
        var runtime = runtimeChildren[r];
        var runtimeName = String(runtime.getName());
        if (desiredNameSet[runtimeName]) {
          continue;
        }
        var own = ownAttributeOrStyle(runtime);
        if (own && !(own.attrName.length && listedAttrNames[own.attrName])) {
          keptOwn.push(runtimeName + (own.attrName.length ? " (" + own.attrName + ")" : ""));
          continue;
        }
        var runtimeQName = safeQName(runtime);
        var pruneDeleted = deleteObject(ctx, runtimeQName);
        noteOrphanSources(ctx, report, pruneDeleted);
        report.applied.push({ action: "delete", qname: pruneDeleted.qname });
        incrementMutation(ctx, "deleted");
      }
      if (keptOwn.length) {
        ctx.keptOwnChildren = Array.isArray(ctx.keptOwnChildren) ? ctx.keptOwnChildren : [];
        ctx.keptOwnChildren.push({ qname: parentQName, names: keptOwn });
      }
    }
  }

  function runCreateOperation(ctx, op, report) {
    var relatedQName = asTrimmed(resolveRefsInValue(ctx, op.related || ctx.targetQName));
    if (!relatedQName.length) {
      throw makeOpError("validation_error", "create operation requires related (or global target)", "validate", "");
    }
    var relatedDbo = C8O.dbo.resolve(relatedQName, { messagePrefix: "related" });
    var mode = asTrimmed(op.mode || "inside").toLowerCase();
    var className = asTrimmed(resolveRefsInValue(ctx, op.className));
    var name = stripQNamePrefix(asTrimmed(resolveRefsInValue(ctx, op.name)), report);
    var children = parseChildrenInput(op.children, "create.children", []);
    var createCtx = resolveCreateContext(relatedDbo, mode);

    if (!className.length) {
      throw makeOpError("validation_error", "create operation requires className", "validate", "", relatedQName);
    }
    if (!name.length) {
      throw makeOpError("validation_error", "create operation requires name", "validate", "", relatedQName);
    }

    // The engine renames a duplicate child to name1 without notice: update the existing child
    // of the same class instead, and refuse a different class.
    var existing = findDirectChildByName(createCtx.parent, name);
    if (existing) {
      var parentQNameForExisting = safeQName(createCtx.parent);
      var existingClass = shortClassName(existing.getClass().getName());
      var requestedClass = className.split("#")[0];
      if (requestedClass.toLowerCase() !== existingClass.toLowerCase() &&
          requestedClass.toLowerCase() !== String(existing.getClass().getName()).toLowerCase()) {
        throw makeOpError("validation_error", parentQNameForExisting + " already has a child named " + name +
          " of class " + existingClass + "; delete it or choose another name.", "validate", "", parentQNameForExisting);
      }
      var existingQName = safeQName(existing);
      // A tree-apply create named like a sequence or a transaction that this conversation did not create merged into it:
      // an agent that missed the existing one sent its own design, the merge changed 4 objects of an output the app
      // reads, and the hint led it to replace the rest (measured run, 17/11).
      if (op.keepExistingRequestable === true && /(Sequence|Transaction)$/.test(existingClass) && requestableExistedBefore(existing)) {
        throw makeOpError("existing_requestable", existingQName + " already exists and this conversation did not create it: a " +
          "create with its name would merge into it and change an output that pages or sequences read. Use it as it is " +
          "(databaseobject-tree-get " + existingQName + "), or give the new object another name; change it only if the user " +
          "asked for it, with at:\"self\" on " + existingQName + ".", "validate", "", existingQName);
      }
      pushReportNote(report, name + " already exists under " + parentQNameForExisting +
        ": updated in place (at:" + mode + " does not create " + name + "1).");
      report.applied.push({ action: "updateExisting", qname: existingQName, name: name, className: existingClass });
      if (op.opId !== undefined) {
        registerRef(ctx, op.opId, existing);
      }
      applyProperties(ctx, existing, op.properties, existingQName, report);
      importStepVariables(ctx, existing, op, report);
      applyNodeExtras(ctx, existing, op, report);
      if (children.length) {
        upsertChildren(ctx, existing, existingQName, children,
          { replaceOnClassMismatch: true, pruneMissing: false, reorder: false }, report);
        // A tree meant to rebuild the object merges into it: say which old children stay.
        var sentNames = {};
        for (var sn = 0; sn < children.length; sn++) {
          sentNames[String((children[sn] || {}).name || "")] = true;
        }
        var kept = [];
        var existingChildren = getDirectChildren(existing);
        for (var ec = 0; ec < existingChildren.length; ec++) {
          var keptName = String(existingChildren[ec].getName());
          if (!sentNames[keptName]) {
            kept.push(keptName);
          }
        }
        if (kept.length) {
          pushReportWarning(report, existingQName + " already existed and was merged, not rebuilt: its children " +
            kept.slice(0, 10).join(", ") + (kept.length > 10 ? " (+" + (kept.length - 10) + ")" : "") +
            " are not in the tree and were kept. If the user did not ask to change it, use it as it is; to rebuild it, delete it first (check with tree-get), or patch it with at:\"self\" and mode:\"replace\".");
        }
      }
      return;
    }

    var updates = parsePropertiesMap(op.properties, [], "create.properties");
    var created = createObject(ctx, createCtx.parent, className, name, createCtx, updates);
    flushClassNameNotes(ctx, report);
    var createdQName = safeQName(created);

    report.applied.push({
      action: "create",
      related: relatedQName,
      parentQName: safeQName(createCtx.parent),
      mode: createCtx.mode,
      qname: createdQName,
      name: String(created.getName()),
      className: shortClassName(created.getClass().getName())
    });
    incrementMutation(ctx, "created");
    if (op.opId !== undefined) {
      registerRef(ctx, op.opId, created);
    }

    // All or nothing: a tree that fails halfway is removed, so a retry never meets the debris
    // of the failed attempt (duplicated or misplaced steps).
    try {
      applyProperties(ctx, created, op.properties, createdQName, report);
      importStepVariables(ctx, created, op, report);
      applyNodeExtras(ctx, created, op, report);
      if (children.length) {
        upsertChildren(
          ctx,
          created,
          createdQName,
          children,
          { replaceOnClassMismatch: true, pruneMissing: false, reorder: false },
          report
        );
      }
    } catch (treeError) {
      var rolledBack = false;
      try {
        deleteObject(ctx, createdQName);
        rolledBack = true;
      } catch (_ignoreRollback) {}
      var rollbackNote = rolledBack
        ? " Nothing was kept: " + createdQName + " and the children created before the error were removed; fix the tree and send it again."
        : " " + createdQName + " was created before the error and could not be removed: delete it before sending the tree again.";
      if (treeError && typeof treeError === "object" && treeError.message !== undefined) {
        treeError.message = String(treeError.message) + rollbackNote;
        throw treeError;
      }
      throw new Error(String(treeError) + rollbackNote);
    }
  }

  function runDeleteOperation(ctx, op, report) {
    var qname = asTrimmed(resolveRefsInValue(ctx, op.qname || op.target));
    if (!qname.length) {
      throw makeOpError("validation_error", "delete operation requires qname", "validate", "", "");
    }
    var deleted = deleteObject(ctx, qname);
    noteOrphanSources(ctx, report, deleted);
    report.applied.push({ action: "delete", qname: deleted.qname, parentQName: deleted.parentQName });
    incrementMutation(ctx, "deleted");
  }

  function runMoveOperation(ctx, op, report) {
    var qname = asTrimmed(resolveRefsInValue(ctx, op.qname));
    var target = asTrimmed(resolveRefsInValue(ctx, op.target || op.related));
    var position = asTrimmed(op.position || op.mode || "inside").toLowerCase();
    if (!qname.length) {
      throw makeOpError("validation_error", "move operation requires qname", "validate", "", "");
    }
    if (!target.length) {
      throw makeOpError("validation_error", "move operation requires target", "validate", "", qname);
    }
    var moved = moveObject(ctx, qname, target, position);
    noteOrphanSources(ctx, report, moved);
    report.applied.push({
      action: "move",
      qname: moved.qname,
      fromParent: moved.fromParent,
      toParent: moved.toParent,
      position: moved.position
    });
    incrementMutation(ctx, "moved");
  }

  function runSetPropertiesOperation(ctx, op, report) {
    var resolvedQName = resolveRefsInValue(ctx, op.qname || ctx.targetQName);
    var qname = asTrimmed(resolvedQName);
    if (!qname.length) {
      throw makeOpError("validation_error", "setProperties operation requires qname (or global target)", "validate", "", "");
    }
    var dbo = C8O.dbo.resolve(qname, { messagePrefix: "qname" });
    applyProperties(ctx, dbo, op.properties, qname, report);
  }

  function runUpsertTreeOperation(ctx, op, report) {
    var resolvedQName = resolveRefsInValue(ctx, op.qname || ctx.targetQName);
    var qname = asTrimmed(resolvedQName);
    if (!qname.length) {
      throw makeOpError("validation_error", "upsertTree operation requires qname (or global target)", "validate", "", "");
    }

    var patch = op.patch;
    if (!patch) {
      patch = op.node || op.tree;
    }
    if (typeof patch === "string") {
      patch = parseJsonMaybe(patch, "upsertTree.patch", [], "object");
    }
    if (!isPlainObject(patch)) {
      throw makeOpError("validation_error", "upsertTree requires patch/node/tree JSON object", "validate", "", qname);
    }

    var strategy = normalizeStrategy(op.strategy, ctx.strategy);
    var root = C8O.dbo.resolve(qname, { messagePrefix: "qname" });

    if (patch.id !== undefined) {
      registerRef(ctx, patch.id, root);
    }

    if (patch.properties !== undefined) {
      applyProperties(ctx, root, patch.properties, qname, report);
    }
    importStepVariables(ctx, root, patch, report);
    applyNodeExtras(ctx, root, patch, report);

    var childrenPatch = parseChildrenInput(patch.children, qname + ".children", []);
    ctx.keptOwnChildren = [];
    try {
      upsertChildren(ctx, root, qname, childrenPatch, strategy, report);
    } finally {
      warnKeptOwnChildren(ctx.keptOwnChildren, report);
      ctx.keptOwnChildren = [];
    }
  }

  function saveTouchedProjects(ctx, globalErrors) {
    var names = Object.keys(ctx.projectMap || {});
    var saveResults = [];
    if (!ctx.autoSave || !names.length) {
      return saveResults;
    }
    for (var i = 0; i < names.length; i++) {
      var projectName = names[i];
      var project = ctx.projectMap[projectName];
      var saveResult = C8O.dbo.saveProject(project, globalErrors);
      saveResults.push({
        project: projectName,
        saved: saveResult && saveResult.saved === true,
        message: saveResult && saveResult.message ? String(saveResult.message) : ""
      });
    }
    return saveResults;
  }

  function triggerMobileBuilderByProject(ctx, globalErrors) {
    var names = Object.keys(ctx.projectAnchorMap || {});
    var refreshResults = [];
    for (var i = 0; i < names.length; i++) {
      var projectName = names[i];
      var anchor = ctx.projectAnchorMap[projectName];
      if (!anchor) {
        continue;
      }
      var refreshInfo = C8O.dbo.triggerMobileBuilderRefresh(anchor, globalErrors, (ctx.projectDboMap || {})[projectName] || []);
      refreshResults.push({
        project: projectName,
        requested: refreshInfo && refreshInfo.requested === true,
        triggered: refreshInfo && refreshInfo.triggered === true,
        message: refreshInfo && refreshInfo.message ? String(refreshInfo.message) : ""
      });
    }
    return refreshResults;
  }

  // One batch at a time, under the lock of the Studio tree reloads, deletes, renames and moves. An agent sent two
  // tree-apply calls in parallel under the same NGX directive (usage tests 30/10, r50): both created children, both were
  // rolled back, and the children list of the directive (a LinkedList) was left with a null. Every later write under it
  // and every build of the application sources of the project then failed with a NullPointerException.
  C8O.dbo.batchApply = function (args) {
    return C8O.dbo.withStudioLock(function () {
      return batchApplyUnlocked(args);
    }, "a batch of writes under " + asTrimmed((args || {}).target || "the project"));
  };

  function batchApplyUnlocked(args) {
    var params = args || {};
    var startedAt = nowMillis();

    var targetQName = asTrimmed(params.target);
    var strict = asBoolean(params.strict, false) === true;
    var onError = normalizeOnError(params.onError, strict);
    var autoSave = C8O.util.parseAutoSaveFlag ? C8O.util.parseAutoSaveFlag(params.autoSave, true) : asBoolean(params.autoSave, true);
    var triggerMobileBuilder = asBoolean(params.triggerMobileBuilder, true) === true;
    var dryRun = asBoolean(params.dryRun, false) === true;
    var resumeFrom = 0;
    if (params.resumeFrom !== undefined && params.resumeFrom !== null) {
      try {
        var parsedResume = parseInt(String(params.resumeFrom), 10);
        if (!isNaN(parsedResume) && parsedResume >= 0) {
          resumeFrom = parsedResume;
        }
      } catch (_ignoreResumeFrom) {}
    }

    var globalErrors = [];
    var operations = parseOperationsInput(params.operations, globalErrors);
    var strategy = normalizeStrategy(params.strategy, null);
    var executionId = asTrimmed(params.executionId);
    if (!executionId.length) {
      executionId = "exec-" + String(startedAt);
    }

    var ctx = {
      targetQName: targetQName,
      strict: strict,
      onError: onError,
      autoSave: autoSave,
      dryRun: dryRun,
      strategy: strategy,
      touchedQNames: [],
      touchedQNameSet: {},
      projectMap: {},
      projectAnchorMap: {},
      refs: {},
      orphanSources: [],
      summary: {
        planned: operations.length,
        applied: 0,
        created: 0,
        deleted: 0,
        moved: 0,
        updatedProperties: 0,
        replaced: 0,
        failedOps: 0,
        partialOps: 0,
        successfulOps: 0,
        skippedOps: 0,
        notRunOps: 0
      }
    };

    var opReports = [];
    var stop = null;
    var failedOpIds = [];
    var i = 0;

    for (i = 0; i < operations.length; i++) {
      var op = operations[i];
      var report = {
        index: i,
        opId: "",
        type: "",
        status: "pending",
        phase: "",
        qname: "",
        warnings: [],
        errors: [],
        applied: []
      };

      if (i < resumeFrom) {
        report.opId = "op_" + i;
        if (isPlainObject(op) && op.opId !== undefined) {
          report.opId = asTrimmed(op.opId) || report.opId;
        }
        report.type = isPlainObject(op) ? asTrimmed(op.type) : "";
        report.status = "skipped";
        report.phase = "resume_skip";
        opReports.push(report);
        ctx.summary.skippedOps += 1;
        continue;
      }

      if (!isPlainObject(op)) {
        report.opId = "op_" + i;
        report.status = "failed";
        report.phase = "validate";
        report.errors.push(makeOpError("validation_error", "Operation must be an object.", "validate", "", ""));
        opReports.push(report);
        ctx.summary.failedOps += 1;
        failedOpIds.push(report.opId);
        if (onError === "stop") {
          stop = {
            opIndex: i,
            opId: report.opId,
            type: "",
            phase: report.phase,
            qname: "",
            code: "validation_error",
            message: "Operation must be an object."
          };
          break;
        }
        continue;
      }

      var opType = asTrimmed(op.type).toLowerCase();
      report.type = opType;
      report.opId = asTrimmed(op.opId);
      if (!report.opId.length) {
        report.opId = "op_" + i;
      }

      try {
        if (!opType.length) {
          throw makeOpError("validation_error", "type is required", "validate", "", "");
        }
        if (dryRun) {
          report.status = "skipped";
          report.phase = "dry_run";
          report.warnings.push("dryRun=true: operation not executed");
          opReports.push(report);
          ctx.summary.skippedOps += 1;
          continue;
        }

        if (opType === "create") {
          report.phase = "create";
          runCreateOperation(ctx, op, report);
        } else if (opType === "delete") {
          report.phase = "delete";
          runDeleteOperation(ctx, resolveRefsInValue(ctx, op), report);
        } else if (opType === "move") {
          report.phase = "move";
          runMoveOperation(ctx, resolveRefsInValue(ctx, op), report);
        } else if (opType === "setproperties") {
          report.phase = "set_properties";
          runSetPropertiesOperation(ctx, resolveRefsInValue(ctx, op), report);
        } else if (opType === "upserttree") {
          report.phase = "upsert_tree";
          runUpsertTreeOperation(ctx, op, report);
        } else {
          throw makeOpError("validation_error", "Unsupported operation type: " + op.type, "validate", "", "");
        }

        if (report.errors.length > 0) {
          report.status = report.applied.length > 0 ? "partial" : "failed";
        } else {
          report.status = report.unwritten ? "partial" : "applied";
        }
      } catch (opError) {
        var normalizedError = null;
        if (isPlainObject(opError) && opError.code && opError.message) {
          normalizedError = opError;
        } else {
          var rawMessage = safeString(opError);
          var code = "operation_error";
          if (rawMessage.indexOf("$ref") >= 0) {
            code = "reference_error";
          }
          normalizedError = makeOpError(code, rawMessage, report.phase || "operation", "", report.qname || "");
        }
        report.status = "failed";
        report.errors.push(normalizedError);
      }

      if (report.status === "failed") {
        ctx.summary.failedOps += 1;
        failedOpIds.push(report.opId);
        if (!stop && onError === "stop") {
          var stopError = report.errors.length ? report.errors[0] : makeOpError("operation_error", "Operation failed", report.phase, "", report.qname);
          stop = {
            opIndex: i,
            opId: report.opId,
            type: report.type,
            phase: stopError.phase || report.phase || "",
            qname: stopError.qname || report.qname || "",
            code: stopError.code || "operation_error",
            message: stopError.message || "Operation failed"
          };
          opReports.push(report);
          break;
        }
      } else if (report.status === "partial") {
        ctx.summary.partialOps += 1;
        ctx.summary.applied += 1;
      } else {
        ctx.summary.successfulOps += 1;
        ctx.summary.applied += 1;
      }

      opReports.push(report);
    }

    if (stop) {
      for (var nr = i + 1; nr < operations.length; nr++) {
        var pendingOp = operations[nr];
        var pendingOpId = "op_" + nr;
        var pendingType = "";
        if (isPlainObject(pendingOp)) {
          pendingType = asTrimmed(pendingOp.type).toLowerCase();
          var pendingRawId = asTrimmed(pendingOp.opId);
          if (pendingRawId.length) {
            pendingOpId = pendingRawId;
          }
        }
        opReports.push({
          index: nr,
          opId: pendingOpId,
          type: pendingType,
          status: "not_run",
          phase: "not_run",
          qname: "",
          warnings: [],
          errors: [],
          applied: []
        });
        ctx.summary.notRunOps += 1;
      }
    }

    warnOrphanSources(ctx);

    var mobileBuilderResults = [];
    if (!dryRun && triggerMobileBuilder) {
      mobileBuilderResults = triggerMobileBuilderByProject(ctx, globalErrors);
    }
    var saveResults = [];
    if (!dryRun) {
      saveResults = saveTouchedProjects(ctx, globalErrors);
    }

    var globalNotes = [];
    for (var noteIndex = 0; noteIndex < opReports.length; noteIndex++) {
      var noteReport = opReports[noteIndex];
      if (noteReport && Array.isArray(noteReport.notes)) {
        for (var ni = 0; ni < noteReport.notes.length; ni++) {
          globalNotes.push((noteReport.opId ? String(noteReport.opId) + ": " : "") + String(noteReport.notes[ni]));
        }
      }
    }

    // An operation that applied part of its work keeps its errors in its own report: surface them, so
    // the result never says "completed with warnings" over an error.
    for (var pe = 0; pe < opReports.length; pe++) {
      var partialReport = opReports[pe];
      if (!partialReport || partialReport.status !== "partial" || !Array.isArray(partialReport.errors)) {
        continue;
      }
      for (var pei = 0; pei < partialReport.errors.length; pei++) {
        var partialError = partialReport.errors[pei] || {};
        globalErrors.push({
          code: partialError.code || "partial_error",
          message: (partialReport.opId ? String(partialReport.opId) + ": " : "") + String(partialError.message || partialError),
          qname: partialError.qname || ""
        });
      }
    }

    var globalWarnings = [];
    for (var w = 0; w < opReports.length; w++) {
      var warningReport = opReports[w];
      if (!warningReport || !Array.isArray(warningReport.warnings) || warningReport.warnings.length === 0) {
        continue;
      }
      var warningPrefix = warningReport.opId ? String(warningReport.opId) + ": " : "";
      for (var wi = 0; wi < warningReport.warnings.length; wi++) {
        globalWarnings.push(warningPrefix + String(warningReport.warnings[wi]));
      }
    }

    var status = "ok";
    if (stop) {
      status = "failed";
    } else if (ctx.summary.failedOps > 0 || ctx.summary.partialOps > 0 || globalErrors.length > 0 || globalWarnings.length > 0) {
      status = "partial";
    }

    // The cause on one line, without the values it may quote (js/requestable_failure.js): the feedback reads this line.
    var stopCause = function (value) {
      var line = String(value).replace(/\s*\n[\s\S]*$/, "").replace(/\.$/, "");
      try {
        if (typeof C8O.requestableFailure === "undefined" || typeof C8O.requestableFailure.withoutValues !== "function") {
          include("js/requestable_failure.js");
        }
        return C8O.requestableFailure.withoutValues(line);
      } catch (_noRedaction) {
        return line.replace(/ in statement \[[\s\S]*$/, "").replace(/(["'])[^"'\n]*\1/g, "$1…$1");
      }
    };
    var message = "Batch apply completed.";
    if (status === "failed") {
      // the operation and its cause in the first line: the agent and the feedback collector read that one
      message = "Batch apply stopped on error" + (stop && stop.message ? " at " + (stop.opId || "operation " + stop.opIndex) +
        (stop.type ? " (" + stop.type + (stop.qname ? " " + stop.qname : "") + ")" : "") + ": " +
        stopCause(stop.message) : "") + ".";
    } else if (status === "partial") {
      message = ctx.summary.failedOps > 0 || globalErrors.length > 0
        ? "Batch apply completed with errors."
        : "Batch apply completed with warnings.";
      var unwritten = [];
      for (var ur = 0; ur < opReports.length; ur++) {
        unwritten = unwritten.concat((opReports[ur] && opReports[ur].unwritten) || []);
      }
      if (unwritten.length) {
        message += " Not written: " + unwritten.slice(0, 5).join(", ") + (unwritten.length > 5 ? " and " + (unwritten.length - 5) + " more" : "") +
          (ctx.summary.failedOps > 0 || globalErrors.length > 0 ? ": correct these as their warnings say, and what errors lists."
            : ". The rest is applied: correct these as their warnings say and send them alone.");
      }
    }

    var savedFlag = false;
    if (!dryRun && autoSave) {
      if (saveResults.length > 0) {
        savedFlag = true;
        for (var sr = 0; sr < saveResults.length; sr++) {
          if (saveResults[sr].saved !== true) {
            savedFlag = false;
            break;
          }
        }
      }
    }

    var resumeFromIndex = operations.length;
    if (stop && stop.opIndex != null) {
      resumeFromIndex = stop.opIndex + 1;
    }
    var remaining = Math.max(0, operations.length - resumeFromIndex);

    var finishedAt = nowMillis();

    return {
      status: status,
      message: message,
      targetQName: targetQName,
      onError: onError,
      strict: strict,
      dryRun: dryRun,
      autoSave: autoSave,
      triggerMobileBuilder: triggerMobileBuilder,
      saved: savedFlag,
      summary: ctx.summary,
      touchedQNames: ctx.touchedQNames,
      refs: ctx.refs,
      operations: opReports,
      notes: globalNotes,
      warnings: globalWarnings,
      errors: globalErrors,
      stop: stop,
      resume: {
        executionId: executionId,
        fromOpIndex: resumeFromIndex,
        totalOperations: operations.length,
        remaining: remaining,
        canResume: remaining > 0,
        failedOpIds: failedOpIds
      },
      saveResults: saveResults,
      mobileBuilder: mobileBuilderResults,
      durationMs: finishedAt - startedAt,
      timestamp: finishedAt
    };
  }

  C8O.dbo.computeBatchRefreshQName = function (batchResult) {
    function normalizeQName(value) {
      if (value === null || value === undefined) {
        return "";
      }
      var text = String(value).trim();
      return text.length ? text : "";
    }

    function projectFromQName(value) {
      var q = normalizeQName(value);
      if (!q.length) {
        return "";
      }
      var dotPos = q.indexOf(".");
      if (dotPos < 0) {
        return q;
      }
      return q.substring(0, dotPos);
    }

    function commonAncestorQName(left, right) {
      var l = normalizeQName(left);
      var r = normalizeQName(right);
      if (!l.length || !r.length) {
        return "";
      }
      var lParts = l.split(".");
      var rParts = r.split(".");
      var min = Math.min(lParts.length, rParts.length);
      var out = [];
      for (var i = 0; i < min; i++) {
        if (lParts[i] !== rParts[i]) {
          break;
        }
        out.push(lParts[i]);
      }
      return out.length ? out.join(".") : "";
    }

    if (!batchResult) {
      return "";
    }
    if (batchResult.dryRun === true) {
      return "";
    }
    if (batchResult.status === "failed") {
      return "";
    }

    var qnames = [];
    var targetQName = normalizeQName(batchResult.targetQName);
    if (targetQName.length) {
      qnames.push(targetQName);
    }
    if (batchResult.touchedQNames && batchResult.touchedQNames.length > 0) {
      for (var qi = 0; qi < batchResult.touchedQNames.length; qi++) {
        var touchedQName = normalizeQName(batchResult.touchedQNames[qi]);
        if (touchedQName.length) {
          qnames.push(touchedQName);
        }
      }
    }
    if (!qnames.length) {
      return "";
    }

    var ancestor = qnames[0];
    for (var ai = 1; ai < qnames.length; ai++) {
      var nextAncestor = commonAncestorQName(ancestor, qnames[ai]);
      if (!nextAncestor.length) {
        ancestor = "";
        break;
      }
      ancestor = nextAncestor;
    }
    if (!ancestor.length) {
      ancestor = projectFromQName(qnames[0]);
    }
    return normalizeQName(ancestor);
  };
})();

// The Mobile Builder writes the files of a library's shared component (agGrid, apxBarChart...) into an app when the app
// project loads, not when a page starts using it: such a page failed to compile, "Could not resolve
// ../../components/<library>.<component>/...", until the app was reloaded (Studio 8.4, 31/10; an agent placing a chart
// by hand spent its last minutes on it). After a write that uses one whose folder the built app lacks, the app is saved
// and reloaded; an app never built gets them all at its first build. payload: what was written (a tree, an operation,
// batch calls), searched for sharedcomponent. Returns the sentence for the answer, or "".
C8O.dbo.reloadForLibraryComponents = function (projectName, payload) {
  var name = String(projectName || "").split(".")[0];
  var used = {};
  (function scan(value, depth) {
    if (value == null || typeof value !== "object" || depth > 60) {
      return;
    }
    Object.keys(value).forEach(function (key) {
      var item = value[key];
      if (key === "sharedcomponent" && (typeof item === "string" || (item && typeof item.value === "string"))) {
        used[String(typeof item === "string" ? item : item.value)] = true;
      } else {
        scan(item, depth + 1);
      }
    });
  })(payload, 0);
  var qnames = Object.keys(used);
  if (!name.length || !qnames.length) {
    return "";
  }
  var project = null;
  try {
    project = Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager.getOriginalProjectByName(name);
  } catch (_noProject) {
    project = null;
  }
  if (project == null) {
    return "";
  }
  var sources = new java.io.File(String(project.getDirPath()), "_private/ionic/src/app");
  if (!sources.isDirectory()) {
    return "";
  }
  var missing = [];
  qnames.forEach(function (qname) {
    var parts = qname.split(".");
    var component = parts[0] + "." + parts[parts.length - 1];
    if (parts.length > 1 && parts[0] !== name && missing.indexOf(component) < 0 &&
        !new java.io.File(sources, "components/" + component.toLowerCase()).isDirectory()) {
      missing.push(component);
    }
  });
  if (!missing.length) {
    return "";
  }
  var errors = [];
  C8O.dbo.saveProject(project, errors);
  var reload = C8O.dbo.reloadProject(name, errors);
  return reload.reloaded === true
    ? name + " was reloaded so that the Mobile Builder writes the library components its pages now use (" + missing.join(", ") + ")."
    : "Reload " + name + " with project-reload: the Mobile Builder writes the library components its pages now use (" + missing.join(", ") +
      ") only when the app loads, and the build fails until then. " + reload.message;
};
