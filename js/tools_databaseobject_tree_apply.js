if (typeof C8O === "undefined" || typeof C8O.dbo === "undefined") {
  include("js/databaseobject.js");
}
include("js/databaseobject_batch.js");
include("js/ui_reveal.js");
include("js/edit_profile.js");
include("js/ionic_roundtrip.js");

function _treeApplyRequireHelper(name) {
  if (!C8O.dbo || typeof C8O.dbo[name] !== "function") {
    throw new Error("Missing helper C8O.dbo." + name + " (include js/databaseobject_batch.js).");
  }
  return C8O.dbo[name];
}

treeApplyInputErrors = [];
treeApplyWarnings = [];

var asTrimmed = _treeApplyRequireHelper("batchAsTrimmed");
var asBoolean = _treeApplyRequireHelper("batchAsBoolean");
var parseObjectInput = _treeApplyRequireHelper("batchParseObjectInput");

function normalizeAt(rawValue) {
  var text = asTrimmed(rawValue || "self").toLowerCase();
  if (text === "self" || text === "inside" || text === "before" || text === "after") {
    return text;
  }
  return "self";
}

function normalizeMode(rawValue) {
  var text = asTrimmed(rawValue || "merge").toLowerCase();
  if (text === "merge" || text === "replace") {
    return text;
  }
  return "merge";
}

var strictInput = (typeof strict !== "undefined") ? strict : false;
var autoSaveInput = (typeof autoSave !== "undefined") ? autoSave : null;
var onErrorInput = (typeof onError !== "undefined") ? onError : "stop";
var resumeFromInput = (typeof resumeFrom !== "undefined") ? resumeFrom : null;
var executionIdInput = (typeof executionId !== "undefined") ? executionId : null;
var dryRunInput = (typeof dryRun !== "undefined") ? dryRun : false;
var refreshInput = (typeof refresh !== "undefined") ? refresh : true;
var triggerMobileBuilderInput = (typeof triggerMobileBuilder !== "undefined") ? triggerMobileBuilder : true;
var revealInput = (typeof reveal !== "undefined") ? reveal : false;

var targetInput = asTrimmed(target);
if (!targetInput.length) {
  throw new Error("target is required.");
}

var atInput = normalizeAt((typeof at !== "undefined") ? at : "self");
var modeInput = normalizeMode((typeof mode !== "undefined") ? mode : "merge");
var treeObject = parseObjectInput((typeof tree !== "undefined") ? tree : null, "tree", treeApplyInputErrors);
if (!treeObject) {
  throw new Error("tree is required and must be a JSON object.");
}

// Node shortcuts expanded into ordinary children before the apply, so an app build does not
// spell one object per HTML attribute or per local:
//   attributes: {"class": "card", "[hidden]": {...SmartType}}  -> UIAttribute children
//   setLocals:  {"loading": "false", "items": "[]"}            -> SetLocalAction children (SCRIPT values)
// An explicit child with the same name wins. importVariables:true is handled by the batch engine.
function treeApplyShortcutName(prefix, key) {
  var cleaned = String(key).replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  if (!cleaned.length) {
    cleaned = "value";
  }
  return prefix + cleaned.charAt(0).toUpperCase() + cleaned.substring(1);
}

function treeApplyShortcutScript(value) {
  if (value && typeof value === "object" && !Array.isArray(value) && value.mode !== undefined) {
    return value;
  }
  return { mode: "SCRIPT", value: typeof value === "string" ? value : JSON.stringify(value) };
}

function treeApplyExpandShortcuts(node, path) {
  if (!node || typeof node !== "object" || Array.isArray(node)) {
    return;
  }
  var children = Array.isArray(node.children) ? node.children : [];
  var existing = {};
  for (var ci = 0; ci < children.length; ci++) {
    if (children[ci] && children[ci].name !== undefined) {
      existing[String(children[ci].name)] = true;
    }
  }
  // Any other node key is a property written at the wrong level (tree:{scriptContent:...}): it used
  // to be dropped without a word. Move it under properties, where it applies or is reported unknown.
  var nodeKeys = { className: 1, name: 1, properties: 1, children: 1, attributes: 1, setLocals: 1,
    importVariables: 1, handlers: 1, id: 1, qname: 1, priority: 1, depth: 1, hasChildren: 1,
    directChildrenCount: 1, subtreeCount: 1, partial: 1, mode: 1 };
  var strayKeys = Object.keys(node).filter(function (key) { return !nodeKeys[key]; });
  if (strayKeys.length) {
    if (!node.properties || typeof node.properties !== "object" || Array.isArray(node.properties)) {
      node.properties = node.properties && typeof node.properties === "object" && !Array.isArray(node.properties) ? node.properties : {};
    }
    for (var sk = 0; sk < strayKeys.length; sk++) {
      if (node.properties[strayKeys[sk]] === undefined) {
        node.properties[strayKeys[sk]] = node[strayKeys[sk]];
      }
      delete node[strayKeys[sk]];
    }
    treeApplyWarnings.push((path || "tree") + ": " + strayKeys.join(", ") + " moved under properties (properties go in tree.properties).");
  }
  // A page that loads its data from scriptContent (this.c8o.callJson...) bypasses NGX events and
  // actions: its view does not refresh by itself and the frontend guide calls it non-compliant.
  var pageScript = node.properties && typeof node.properties === "object" && !Array.isArray(node.properties)
    ? node.properties.scriptContent : undefined;
  if (pageScript && /c8o\.callJson(?:Object)?\s*\(/.test(typeof pageScript === "string" ? pageScript : JSON.stringify(pageScript))) {
    treeApplyWarnings.push((path || "tree") + ": scriptContent calls the backend directly (c8o.callJson). Load data with a page or button event and a CallSequenceAction instead, bound to the page through locals: a direct call runs outside Angular change detection and the view does not refresh. Read convertigo://guides/ngx/palette and convertigo://guides/ngx/events.");
  }
  // handlers (a transaction's JavaScript handlers) is a node key too: it is not a bean property.
  if (node.properties && typeof node.properties === "object" && !Array.isArray(node.properties) &&
      node.properties.handlers !== undefined) {
    if (node.handlers === undefined) {
      node.handlers = node.properties.handlers;
    }
    delete node.properties.handlers;
  }
  // importVariables is a node key; accept it inside properties too, where agents tend to put it.
  if (node.properties && typeof node.properties === "object" && !Array.isArray(node.properties) &&
      node.properties.importVariables !== undefined) {
    if (node.importVariables === undefined) {
      node.importVariables = node.properties.importVariables === true || String(node.properties.importVariables) === "true";
    }
    delete node.properties.importVariables;
  }
  var added = [];
  var shortcuts = [
    { key: "attributes", build: function (attr, value) {
      return { className: "ngx.components.UIAttribute#UIAttribute", name: treeApplyShortcutName("", attr),
        properties: { attrName: String(attr), attrValue: value } };
    } },
    { key: "setLocals", build: function (prop, value) {
      return { className: "ngx.components.UIDynamicAction#SetLocalAction", name: treeApplyShortcutName("Set", prop),
        properties: { Property: String(prop), Value: treeApplyShortcutScript(value) } };
    } }
  ];
  for (var si = 0; si < shortcuts.length; si++) {
    var map = node[shortcuts[si].key];
    if (map === undefined) {
      continue;
    }
    if (!map || typeof map !== "object" || Array.isArray(map)) {
      throw new Error(path + "." + shortcuts[si].key + " must be an object map.");
    }
    var keys = Object.keys(map);
    for (var ki = 0; ki < keys.length; ki++) {
      var built = shortcuts[si].build(keys[ki], map[keys[ki]]);
      if (!existing[built.name]) {
        existing[built.name] = true;
        added.push(built);
      }
    }
    delete node[shortcuts[si].key];
  }
  if (added.length) {
    node.children = added.concat(children);
    children = node.children;
  }
  for (var ri = 0; ri < children.length; ri++) {
    treeApplyExpandShortcuts(children[ri], path + ".children[" + ri + "]");
  }
}
treeApplyExpandShortcuts(treeObject, "tree");

function treeApplyPropertyValue(properties, propertyName) {
  if (!properties) {
    return null;
  }
  if (!Array.isArray(properties)) {
    return Object.prototype.hasOwnProperty.call(properties, propertyName) ? properties[propertyName] : null;
  }
  for (var propertyIndex = 0; propertyIndex < properties.length; propertyIndex++) {
    var propertyEntry = properties[propertyIndex] || {};
    var entryName = asTrimmed(propertyEntry.name || propertyEntry.key || propertyEntry.property);
    if (entryName === propertyName) {
      return propertyEntry.value !== undefined ? propertyEntry.value : propertyEntry.newValue;
    }
  }
  return null;
}

function treeApplyCodeText(value) {
  if (value === null || typeof value === "undefined") {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  try {
    return JSON.stringify(value);
  } catch (_ignoreCodeStringify) {
    return String(value);
  }
}

function treeApplyIsNgxCustomAction(node) {
  var className = asTrimmed(node && node.className).toLowerCase();
  return className === "uicustomaction" || /(?:^|[.#])uicustomaction$/.test(className);
}

function treeApplyIsNgxCallSequenceAction(node) {
  var className = asTrimmed(node && node.className).toLowerCase();
  return /(?:^|[.#])callsequence(?:action)?$/.test(className);
}

// A plain requestable written as the Studio QName of the sequence, "Bonjour.sq:Bonjour": {written, runtime:
// "Bonjour.Bonjour", name: "sq:Bonjour"}, or null for any other value (a script or source binding included).
function treeApplyCallQName(value) {
  var text;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    var mode = asTrimmed(value.mode).toLowerCase();
    if (mode.length && mode !== "plain") {
      return null;
    }
    text = asTrimmed(value.value);
  } else if (treeApplyIsText(value)) {
    text = asTrimmed(value).replace(/^plain:/i, "");
  } else {
    return null;
  }
  var qname = /^([A-Za-z_][\w-]*)\.((?:sq|cn):.*)$/.exec(text);
  return qname ? { written: text, runtime: text.replace(/(^|\.)(?:sq|cn|tr):/g, "$1"), name: qname[2] } : null;
}

function treeApplyIsNgxPageEvent(node) {
  var className = asTrimmed(node && node.className).toLowerCase();
  return className === "uipageevent" || /(?:^|[.#])uipageevent$/.test(className);
}

function treeApplyScalarText(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    if (value.value !== undefined) {
      return asTrimmed(value.value);
    }
    if (value.text !== undefined) {
      return asTrimmed(value.text);
    }
  }
  return asTrimmed(value);
}

// A text value as JavaScript or Java gives it; anything else (an object, an array) is not one.
function treeApplyIsText(value) {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return true;
  }
  try {
    return typeof java !== "undefined" && value instanceof java.lang.String;
  } catch (_noJavaString) {
    return false;
  }
}

// What an error shows of a received value: the text itself, or a short JSON excerpt of an object, never [object Object].
function treeApplyReceived(value) {
  var text;
  if (treeApplyIsText(value)) {
    text = String(value);
  } else {
    try {
      text = JSON.stringify(value);
    } catch (_unserializable) {
      text = null;
    }
    if (typeof text !== "string") {
      text = Object.prototype.toString.call(value);
    }
  }
  return text.length > 160 ? text.substring(0, 157) + "..." : text;
}

function validateTreeApplyIdentifiers(node, path) {
  if (!node || typeof node !== "object") {
    return;
  }
  var identifier = treeApplyPropertyValue(node.properties, "identifier");
  if (identifier !== null && identifier !== undefined && !treeApplyIsText(identifier)) {
    treeApplyInputErrors.push(path + ".properties.identifier must be a plain string holding a valid TypeScript identifier " +
      "(for example \"clockDisplay\"), not a SmartType or another object. Got: " + treeApplyReceived(identifier));
  } else {
    var identifierText = asTrimmed(identifier);
    if (identifierText.length && !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(identifierText)) {
      treeApplyInputErrors.push(path + ".properties.identifier must be a valid TypeScript identifier (for example clockDisplay, never clock-display). Got: " + treeApplyReceived(identifierText));
    }
  }
  if (treeApplyIsNgxCustomAction(node)) {
    var actionValue = treeApplyPropertyValue(node.properties, "actionValue");
    var actionCode = treeApplyCodeText(actionValue);
    if (actionCode.length && !/(^|[^.$A-Za-z0-9_])(?:resolve|reject)\s*\(/.test(actionCode)) {
      treeApplyInputErrors.push(path + ".properties.actionValue must call resolve(...) or reject(...) on every completion path. NGX UICustomAction wraps this code in a Promise; leaving it unsettled blocks the action chain.");
    }
    if (/\bthis\.c8o\.page\.detectChanges\s*\(/.test(actionCode)) {
      treeApplyInputErrors.push(path + ".properties.actionValue must use page.ref.detectChanges(), not this.c8o.page.detectChanges(). The latter is not a supported NGX custom-action page context.");
    }
  }
  if (treeApplyIsNgxCallSequenceAction(node)) {
    // passage A-legacy, 04/12: a button whose call never answered, written "Bonjour.sq:Bonjour"
    var callQName = treeApplyCallQName(treeApplyPropertyValue(node.properties, "requestable"));
    if (callQName) {
      treeApplyInputErrors.push(path + ".properties.requestable must name the sequence as the app calls it, <project>.<sequence>: write " +
        callQName.runtime + ", not its Studio QName " + callQName.written + " (the app would ask for a sequence named " + callQName.name +
        ", which does not exist).");
    }
  }
  if (treeApplyIsNgxPageEvent(node)) {
    var rawViewEvent = treeApplyPropertyValue(node.properties, "viewEvent");
    var viewEvent = treeApplyScalarText(rawViewEvent);
    var allowedViewEvents = {
      onWillLoad: true,
      onDidLoad: true,
      onWillEnter: true,
      onDidEnter: true,
      onWillLeave: true,
      onDidLeave: true,
      onWillUnload: true
    };
    if (viewEvent.length && allowedViewEvents[viewEvent] !== true) {
      treeApplyInputErrors.push(path + ".properties.viewEvent must be one of onWillLoad, onDidLoad, onWillEnter, onDidEnter, onWillLeave, onDidLeave, or onWillUnload. Got: " +
        treeApplyReceived(treeApplyIsText(rawViewEvent) ? viewEvent : rawViewEvent));
    }
  }
  if (Array.isArray(node.children)) {
    for (var childIndex = 0; childIndex < node.children.length; childIndex++) {
      validateTreeApplyIdentifiers(node.children[childIndex], path + ".children[" + childIndex + "]");
    }
  }
}

validateTreeApplyIdentifiers(treeObject, "tree");
if (treeApplyInputErrors.length > 0) {
  throw new Error(treeApplyInputErrors.join(" "));
}

var treeQName = asTrimmed(treeObject.qname);
if (treeQName.length) {
  var normalizedTargetQName = "";
  var normalizedTreeQName = "";
  try {
    normalizedTargetQName = C8O.dbo.safeQName(C8O.dbo.resolve(targetInput, { optional: true })) || "";
  } catch (_ignoreResolveTarget) {
    normalizedTargetQName = "";
  }
  try {
    normalizedTreeQName = C8O.dbo.safeQName(C8O.dbo.resolve(treeQName, { optional: true })) || "";
  } catch (_ignoreResolveTree) {
    normalizedTreeQName = "";
  }
  if (normalizedTargetQName.length && normalizedTreeQName.length) {
    if (normalizedTargetQName !== normalizedTreeQName) {
      treeApplyWarnings.push("tree.qname differs from target; target is used as the apply root.");
    }
  } else if (treeQName !== targetInput) {
    treeApplyWarnings.push("tree.qname differs from target; target is used as the apply root.");
  }
}

// The html edit profile: a tree change writes the files of its page or shared component again, so edits of these files
// not imported yet would be lost (js/ionic_roundtrip.js).
if (C8O.editProfile.current() === "html" && !(dryRunInput === true || String(dryRunInput) === "true")) {
  C8O.ionicRoundTrip.assertNoPendingEdits(C8O.dbo.resolve(targetInput, { optional: true }), "This tree change");
}

// at:"self" whose tree names the target otherwise, same class: the target is renamed first, with the references to it in
// its project updated (databaseobject-rename update_local), then patched under its new name. A dry run renames nothing.
treeApplyRenamed = null;
function treeApplyRenameTarget(selfTarget, oldName, newName) {
  var parent = null;
  try {
    parent = selfTarget.getParent();
  } catch (_noRenameParent) {
    parent = null;
  }
  if (!parent) {
    throw new Error("at:\"self\" with tree.name " + newName + " renames " + oldName + ", which has no parent: use databaseobject-rename.");
  }
  var folderOf = function (dbo) {
    try {
      return String(dbo.getFolderType());
    } catch (_noFolder) {
      return "";
    }
  };
  var siblings = parent.getDatabaseObjectChildren();
  for (var si = 0; siblings && si < siblings.size(); si++) {
    var sibling = siblings.get(si);
    if (sibling && !sibling.equals(selfTarget) && String(sibling.getName()) === newName && folderOf(sibling) === folderOf(selfTarget)) {
      throw new Error("at:\"self\" with tree.name " + newName + " renames " + oldName + ", but " + C8O.dbo.safeQName(parent) +
        " already has " + newName + ". Nothing was changed. To patch " + newName + ", target it; to rename " + oldName +
        ", choose a free name.");
    }
  }
  if (dryRunInput === true || String(dryRunInput) === "true") {
    treeApplyWarnings.push("dryRun: " + oldName + " would be renamed " + newName + " before the patch.");
    return;
  }
  var renameResult = C8O.dbo.withStudioLock(function () {
    return C8O.dbo.renameObject({ qname: C8O.dbo.safeQName(selfTarget), name: newName, update: "update_local" });
  }, "a rename of " + C8O.dbo.safeQName(selfTarget));
  if (!renameResult || renameResult.renamed !== true) {
    var renameErrors = renameResult && renameResult.errors && renameResult.errors.length ? renameResult.errors[0].message : "the engine refused the name";
    throw new Error("at:\"self\" with tree.name " + newName + " renames " + oldName + ", and the rename failed: " + renameErrors +
      ". Nothing was changed.");
  }
  treeApplyRenamed = {
    from: String(renameResult.qname),
    to: String(renameResult.newQName),
    oldName: oldName,
    newName: String(renameResult.newName),
    references: Array.isArray(renameResult.updatedIds) ? renameResult.updatedIds.length : 0,
    project: renameResult.project || null
  };
  targetInput = treeApplyRenamed.to;
}

// A write inside a requestable that existed before this conversation is refused, before anything changes, until
// changeExisting names it (js/requestable_contract.js). A dry run changes nothing and is let through.
var changeExistingInput = (typeof changeExisting !== "undefined") ? changeExisting : null;
if (!(dryRunInput === true || String(dryRunInput) === "true")) {
  if (typeof C8O.requestableContract === "undefined" || typeof C8O.requestableContract.gateExisting !== "function") {
    include("js/requestable_contract.js");
  }
  var gateTargetQName = "";
  try {
    gateTargetQName = String(C8O.dbo.safeFullQName(C8O.dbo.resolve(targetInput, { optional: true })) || "");
  } catch (_ignoreGateTarget) {
    gateTargetQName = "";
  }
  var existingGate = gateTargetQName.length && gateTargetQName !== "null" && C8O.requestableContract &&
      typeof C8O.requestableContract.gateExisting === "function"
    ? C8O.requestableContract.gateExisting(typeof context !== "undefined" ? context : null, gateTargetQName, atInput, modeInput,
      treeObject, changeExistingInput)
    : null;
  if (existingGate && existingGate.refusal) {
    throw new Error(existingGate.refusal);
  }
  if (existingGate && existingGate.note) {
    treeApplyWarnings.push(existingGate.note);
  }
}

// How the class a tree gives names the class of the target ("exact", "same" or ""), in every form an agent reads or
// writes it: with or without the com.twinsoft.convertigo.beans. prefix or the package, an NGX element as
// <base>#<logical id>, its logical id alone (CallSequenceAction, as palette-list names it), or a label ("Use Variable"
// for UIUseVariable, "Call Sequence" for CallSequenceAction). "same": the base class of an NGX element of a kind of its
// own, or a label; "exact": the target's own class. selfClass is the logical class of the target (logicalClassNameForDbo).
function treeClassMatch(treeClassName, selfClass) {
  var strip = function (value) {
    return asTrimmed(value).replace(/^com\.twinsoft\.convertigo\.beans\./, "");
  };
  var compact = function (value) {
    return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  };
  var last = function (value) {
    return String(value || "").split(".").pop();
  };
  var tree = strip(treeClassName);
  var self = strip(selfClass);
  if (!tree.length) {
    return "exact";
  }
  var treeHash = tree.indexOf("#");
  var selfHash = self.indexOf("#");
  var treeBase = treeHash < 0 ? tree : tree.substring(0, treeHash);
  var treeId = treeHash < 0 ? "" : tree.substring(treeHash + 1);
  var selfBase = selfHash < 0 ? self : self.substring(0, selfHash);
  var selfId = selfHash < 0 ? "" : self.substring(selfHash + 1);
  var selfSimple = last(selfBase);
  // an NGX element whose logical id is its own class name (UIUseVariable#UIUseVariable) is named whole by its class
  var kindOfItsOwn = selfId.length > 0 && compact(selfId) !== compact(selfSimple);
  var baseMatches = treeBase.length > 0 && (compact(treeBase) === compact(selfBase) || compact(last(treeBase)) === compact(selfSimple));
  if (treeId.length) {
    var idMatches = compact(treeId) === compact(selfId.length ? selfId : selfSimple);
    return idMatches && (baseMatches || !treeBase.length) ? "exact" : "";
  }
  if (baseMatches) {
    return kindOfItsOwn ? "same" : "exact";
  }
  var treeLast = compact(last(treeBase));
  if (kindOfItsOwn && treeLast === compact(selfId)) {
    return "exact";
  }
  var labels = [compact(selfSimple).replace(/^ui(?=[a-z])/, "")];
  if (selfId.length) {
    labels.push(compact(selfId).replace(/action$/, ""));
  }
  return labels.indexOf(treeLast) >= 0 ? "same" : "";
}

var op = null;
if (atInput === "self") {
  // at:"self" (the default) patches the target itself. A tree that names another object is almost
  // always a create/update of a child sent without at:"inside": refuse it instead of patching the
  // parent with properties it does not have.
  var selfTarget = null;
  try {
    selfTarget = C8O.dbo.resolve(targetInput, { optional: true });
  } catch (_ignoreSelfTarget) {
    selfTarget = null;
  }
  if (selfTarget && typeof C8O.dbo.safeName === "function" && typeof C8O.dbo.logicalClassNameForDbo === "function") {
    var selfName = String(C8O.dbo.safeName(selfTarget));
    var selfClass = String(C8O.dbo.logicalClassNameForDbo(selfTarget));
    var treeName = asTrimmed(treeObject.name);
    var fullTreeClass = asTrimmed(treeObject.className);
    var classMatch = treeClassMatch(fullTreeClass, selfClass);
    var treeHasChildren = Array.isArray(treeObject.children) && treeObject.children.length > 0;
    var namesSelf = !treeName.length || treeName === selfName;
    if (!classMatch.length) {
      // Refused 11 times in a minute on NGX objects (feedback groups 66733d80, a9fee5f9, e6d779c0, 93c1b39b...): the tree
      // gave another form of the class, a label or no name, and the answer said to use the target's QName, which the
      // agent already did. A tree that names no other object and has no children can only mean the target: its
      // properties patch it, and the class it gave is ignored with a warning.
      if (namesSelf && !treeHasChildren) {
        treeApplyWarnings.push("tree.className \"" + fullTreeClass + "\" is not the class of " + selfName + " (" + selfClass +
          "): it was ignored, and the tree patched " + selfName + " itself. An at:\"self\" patch needs no className; to create a " +
          fullTreeClass + " under " + selfName + ", send it with at:\"inside\".");
        treeObject = JSON.parse(JSON.stringify(treeObject));
        delete treeObject.className;
      } else {
        throw new Error("at:\"self\" (the default) patches the target itself, " + selfName + " (" + selfClass + "), but tree " +
          (treeName.length ? "names " + treeName : "has no name") + " (" + fullTreeClass + ")" +
          (treeHasChildren ? ", with children" : "") + ". To patch " + selfName + ", remove tree.className" +
          (treeName.length && !namesSelf ? " and tree.name" : "") + " (or set " + (treeName.length && !namesSelf ? "them to " + selfName +
          " and " : "it to ") + selfClass + ") and keep target. To create or update a " + fullTreeClass + " child, add at:\"inside\"." +
          " To rename the target, use databaseobject-rename.");
      }
    }
    // Another name on the target itself renames it: an agent sent {name:"total", properties:{...}} on a step named TOTAL
    // four times, was refused each time, then deleted and recreated it (measured run, 17/11). Only when the tree can only
    // mean the target: its exact class (an NGX element with its #kind), or no class and no children (a patch of the
    // target's properties). Anything else that names another object is still refused: a child sent without at:"inside".
    if (treeName.length && treeName !== selfName) {
      var sameFullClass = fullTreeClass.length > 0 && classMatch === "exact";
      var propertiesOnly = !fullTreeClass.length && !treeHasChildren;
      if (!sameFullClass && !propertiesOnly) {
        throw new Error("at:\"self\" (the default) patches the target itself, " + selfName + " (" + selfClass + "), but tree names " +
          treeName + (fullTreeClass ? " (" + fullTreeClass + ")" : "") + ". To create or update that child, add at:\"inside\"; " +
          "to rename " + selfName + " and patch it, send its own className (" + selfClass + ") or only properties; or use databaseobject-rename.");
      }
      treeApplyRenameTarget(selfTarget, selfName, treeName);
    }
  }
  op = {
    type: "upsertTree",
    opId: "tree_apply_root",
    qname: targetInput,
    patch: treeObject,
    strategy: modeInput
  };
} else {
  var classNameInput = asTrimmed(treeObject.className);
  var nameInput = asTrimmed(treeObject.name);
  if (!classNameInput.length) {
    var wrapsChildren = !nameInput.length && Array.isArray(treeObject.children) && treeObject.children.length > 0;
    throw new Error("tree.className is required when at is inside/before/after: tree is the one node to create." +
      (wrapsChildren ? " To add these children under the target, either send at:\"self\" with tree {children:[...]}, " +
        "or send each child as the tree with at:\"inside\" (one batch-call entry per child)." : ""));
  }
  if (!nameInput.length) {
    throw new Error("tree.name is required when at is inside/before/after.");
  }

  var createOpId = asTrimmed(treeObject.id);
  if (!createOpId.length) {
    createOpId = "tree_apply_root_create";
  }
  op = {
    type: "create",
    opId: createOpId,
    related: targetInput,
    mode: atInput,
    className: classNameInput,
    name: nameInput,
    // a create named like a requestable this conversation did not create is refused (js/databaseobject_batch.js)
    keepExistingRequestable: true
  };

  if (treeObject.properties !== undefined) {
    op.properties = treeObject.properties;
  }
  if (Array.isArray(treeObject.children) && treeObject.children.length > 0) {
    op.children = treeObject.children;
  }
  if (treeObject.importVariables === true) {
    op.importVariables = true;
  }
  if (treeObject.handlers !== undefined) {
    op.handlers = treeObject.handlers;
  }
}

treeApplyResult = C8O.dbo.batchApply({
  target: targetInput,
  operations: [op],
  onError: onErrorInput,
  strict: strictInput,
  autoSave: autoSaveInput,
  triggerMobileBuilder: triggerMobileBuilderInput,
  resumeFrom: resumeFromInput,
  executionId: executionIdInput,
  dryRun: dryRunInput
});

// A rename made before a patch that failed is undone: the call changes nothing it did not report.
if (treeApplyRenamed && treeApplyResult && treeApplyResult.status === "failed") {
  var undoRename = null;
  try {
    undoRename = C8O.dbo.withStudioLock(function () {
      return C8O.dbo.renameObject({ qname: treeApplyRenamed.to, name: treeApplyRenamed.oldName, update: "update_local" });
    }, "the undo of a rename of " + treeApplyRenamed.to);
  } catch (_ignoreUndoRename) {
    undoRename = null;
  }
  treeApplyWarnings.push(undoRename && undoRename.renamed === true
    ? "The patch failed, so the rename of " + treeApplyRenamed.oldName + " to " + treeApplyRenamed.newName + " was undone."
    : "The patch failed after " + treeApplyRenamed.oldName + " was renamed " + treeApplyRenamed.newName + ", and the rename could not be undone: rename it back with databaseobject-rename.");
  if (undoRename && undoRename.renamed === true) {
    targetInput = treeApplyRenamed.from;
    treeApplyRenamed = null;
  }
}

// The rename made before the patch: in the first operation's applied entries and notes, among the touched objects, and
// saved even when the patch changed no property.
if (treeApplyRenamed && treeApplyResult) {
  var renameOp = Array.isArray(treeApplyResult.operations) && treeApplyResult.operations.length ? treeApplyResult.operations[0] : null;
  if (renameOp) {
    renameOp.applied = Array.isArray(renameOp.applied) ? renameOp.applied : [];
    renameOp.applied.unshift({ action: "rename", qname: treeApplyRenamed.to, previous: treeApplyRenamed.from, name: treeApplyRenamed.newName });
    renameOp.notes = Array.isArray(renameOp.notes) ? renameOp.notes : [];
    renameOp.notes.push("Renamed " + treeApplyRenamed.oldName + " to " + treeApplyRenamed.newName + " (" + treeApplyRenamed.from + " is now " +
      treeApplyRenamed.to + "; " + treeApplyRenamed.references + " reference(s) in the project updated).");
  }
  treeApplyResult.touchedQNames = Array.isArray(treeApplyResult.touchedQNames) ? treeApplyResult.touchedQNames : [];
  if (treeApplyResult.touchedQNames.indexOf(treeApplyRenamed.to) < 0) {
    treeApplyResult.touchedQNames.push(treeApplyRenamed.to);
  }
  var renameSaved = Array.isArray(treeApplyResult.saveResults) && treeApplyResult.saveResults.length > 0;
  if (!renameSaved && treeApplyRenamed.project && typeof C8O.dbo.saveProjectIfNeeded === "function") {
    var renameSaveErrors = [];
    var renameSave = C8O.dbo.saveProjectIfNeeded(treeApplyRenamed.project, C8O.util.parseAutoSaveFlag(autoSaveInput, true), renameSaveErrors);
    treeApplyResult.saveResults = Array.isArray(treeApplyResult.saveResults) ? treeApplyResult.saveResults : [];
    treeApplyResult.saveResults.push({ project: String(treeApplyRenamed.project.getName()), saved: renameSave && renameSave.saved === true,
      message: renameSave && renameSave.message ? String(renameSave.message) : "" });
    treeApplyResult.saved = treeApplyResult.saved === true || (renameSave && renameSave.saved === true);
  }
  treeApplyRenamed.project = null;
}

if (treeApplyInputErrors.length > 0) {
  if (!treeApplyResult.errors) {
    treeApplyResult.errors = [];
  }
  for (var ei = 0; ei < treeApplyInputErrors.length; ei++) {
    treeApplyResult.errors.push(treeApplyInputErrors[ei]);
  }
}
if (treeApplyResult && treeApplyResult.dryRun !== true && treeApplyResult.status !== "failed" && typeof C8O.dbo.reloadForLibraryComponents === "function") {
  var treeApplyLibraryReload = C8O.dbo.reloadForLibraryComponents(targetInput, op);
  if (treeApplyLibraryReload.length) {
    treeApplyWarnings.push(treeApplyLibraryReload);
  }
}
if (treeApplyWarnings.length > 0) {
  if (!treeApplyResult.warnings) {
    treeApplyResult.warnings = [];
  }
  for (var wi = 0; wi < treeApplyWarnings.length; wi++) {
    treeApplyResult.warnings.push(treeApplyWarnings[wi]);
  }
}

var treeApplySerializationWarnings = [];
if (C8O.util && typeof C8O.util.toJsonSafe === "function") {
  treeApplyResult = C8O.util.toJsonSafe(treeApplyResult, {
    path: "treeApplyResult",
    maxDepth: 16,
    warnings: treeApplySerializationWarnings
  });
}
if (treeApplySerializationWarnings.length > 0) {
  if (!treeApplyResult.warnings) {
    treeApplyResult.warnings = [];
  }
  for (var swi = 0; swi < treeApplySerializationWarnings.length; swi++) {
    treeApplyResult.warnings.push("serialization: " + treeApplySerializationWarnings[swi]);
  }
}

treeApplyRefreshRequested = asBoolean(refreshInput, true) === true;
treeApplyRefreshQName = "";
treeApplyStudioRefresh = null;
if (treeApplyRefreshRequested) {
  treeApplyRefreshQName = C8O.dbo.computeBatchRefreshQName(treeApplyResult);
}
if (treeApplyRefreshRequested && treeApplyRefreshQName.length > 0 && treeApplyResult && treeApplyResult.dryRun !== true) {
  treeApplyStudioRefresh = C8O.dbo.refreshStudioTreeByQName(treeApplyRefreshQName, treeApplyResult.errors);
}

function treeApplyRevealQName(result, fallbackQName) {
  if (result && result.touchedQNames && result.touchedQNames.length > 0) {
    for (var rqi = result.touchedQNames.length - 1; rqi >= 0; rqi--) {
      var touched = asTrimmed(result.touchedQNames[rqi]);
      if (touched.length) {
        return touched;
      }
    }
  }
  if (result && result.operations && result.operations.length > 0) {
    for (var roi = result.operations.length - 1; roi >= 0; roi--) {
      var opReport = result.operations[roi] || {};
      var candidates = [
        opReport.qname,
        opReport.targetQName,
        opReport.createdQName
      ];
      for (var ci = 0; ci < candidates.length; ci++) {
        var candidate = asTrimmed(candidates[ci]);
        if (candidate.length) {
          return candidate;
        }
      }
      if (opReport.applied && opReport.applied.length > 0) {
        for (var ai = opReport.applied.length - 1; ai >= 0; ai--) {
          var applied = opReport.applied[ai] || {};
          var appliedQName = asTrimmed(applied.qname || applied.targetQName || applied.createdQName);
          if (appliedQName.length) {
            return appliedQName;
          }
        }
      }
    }
  }
  return asTrimmed(fallbackQName || targetInput);
}

// For the activity of the web Studio: created when the revealed object is one this call created, else changed; the
// other touched objects light up with it.
function treeApplyRevealDetails(result, qname) {
  var created = false;
  var operations = result && result.operations ? result.operations : [];
  for (var oi = 0; oi < operations.length && !created; oi++) {
    var op = operations[oi] || {};
    created = asTrimmed(op.createdQName) === qname;
    var applied = op.applied || [];
    for (var ai = 0; ai < applied.length && !created; ai++) {
      created = asTrimmed(applied[ai] && applied[ai].createdQName) === qname;
    }
  }
  var touched = result && result.touchedQNames ? result.touchedQNames : [];
  var name = String(qname).split(".").pop().replace(/^[a-z]+:/, "");
  return {
    change: created ? "created" : "changed",
    tool: "databaseobject-tree-apply",
    summary: (created ? "Created " : "Changed ") + name + (touched.length > 1 ? " (" + touched.length + " objects)" : ""),
    touched: touched
  };
}

if (treeApplyResult && C8O.uiReveal && C8O.uiReveal.enabled(revealInput, false) === true && treeApplyResult.dryRun !== true) {
  var treeApplyRevealTarget = treeApplyRevealQName(treeApplyResult, treeApplyRefreshQName);
  treeApplyResult.reveal = C8O.uiReveal.databaseObject(treeApplyRevealTarget, {
    reveal: true,
    errors: treeApplyResult.errors,
    details: treeApplyRevealDetails(treeApplyResult, treeApplyRevealTarget)
  });
}

// Compact by default: a 200-object subtree used to return every applied entry (~100 KB).
// batch-call asks for "full" because its deferred finalize reads touchedQNames and applied.
function treeApplyRootQNames(qnames) {
  var sorted = [];
  for (var i = 0; i < qnames.length; i++) {
    var text = asTrimmed(qnames[i]);
    if (text.length) {
      sorted.push(text);
    }
  }
  sorted.sort();
  var roots = [];
  for (var j = 0; j < sorted.length; j++) {
    var last = roots.length ? roots[roots.length - 1] : null;
    if (last !== null && (sorted[j] === last || sorted[j].indexOf(last + ".") === 0)) {
      continue;
    }
    roots.push(sorted[j]);
  }
  return roots;
}

function treeApplyCompactResult(result) {
  var operations = Array.isArray(result.operations) ? result.operations : [];
  var compactOperations = [];
  for (var oi = 0; oi < operations.length; oi++) {
    var opReport = operations[oi] || {};
    var compactOp = {};
    var keys = Object.keys(opReport);
    for (var ki = 0; ki < keys.length; ki++) {
      if (keys[ki] !== "applied") {
        compactOp[keys[ki]] = opReport[keys[ki]];
      }
    }
    if (Array.isArray(opReport.applied)) {
      var byAction = {};
      for (var ai = 0; ai < opReport.applied.length; ai++) {
        var action = asTrimmed((opReport.applied[ai] || {}).action) || "other";
        byAction[action] = (byAction[action] || 0) + 1;
      }
      compactOp.appliedCount = opReport.applied.length;
      compactOp.appliedByAction = byAction;
    }
    compactOperations.push(compactOp);
  }
  result.operations = compactOperations;
  if (Array.isArray(result.touchedQNames)) {
    result.touchedQNames = treeApplyRootQNames(result.touchedQNames);
  }
  return result;
}

// A TransactionStep or SequenceStep that passes none of the variables its target declares sends empty
// values without any error (the target runs with ""): say so while the tree is being written.
function treeApplyStepVariableWarnings(result) {
  var touched = result && Array.isArray(result.touchedQNames) ? result.touchedQNames : [];
  var seen = {};
  for (var ti = 0; ti < touched.length; ti++) {
    var qn = String(touched[ti]);
    if (seen[qn] || !/(\.st:|\.)[^.]+$/.test(qn)) {
      continue;
    }
    seen[qn] = true;
    var step = null;
    try {
      step = C8O.dbo.resolve(qn, { optional: true });
    } catch (_ignoreStep) {
      step = null;
    }
    // A variable of a call step changed alone: check its step.
    if (step && typeof step.numberOfVariables !== "function" && /Variable$/.test(String(step.getClass().getSimpleName()))) {
      try {
        step = step.getParent();
        qn = String(step.getFullQName());
      } catch (_ignoreParentStep) {
        step = null;
      }
      if (!step || seen[qn]) {
        continue;
      }
      seen[qn] = true;
    }
    if (!step || typeof step.numberOfVariables !== "function") {
      continue;
    }
    var target = null;
    try {
      target = typeof step.getTargetTransaction === "function" ? step.getTargetTransaction()
        : (typeof step.getTargetSequence === "function" ? step.getTargetSequence() : null);
    } catch (_ignoreTarget) {
      target = null;
    }
    if (!target || typeof target.numberOfVariables !== "function") {
      continue;
    }
    var expected = target.numberOfVariables();
    if (expected > 0 && step.numberOfVariables() === 0) {
      var names = [];
      try {
        var it = target.getVariablesList().iterator();
        while (it.hasNext() && names.length < 8) {
          names.push(String(it.next().getName()));
        }
      } catch (_ignoreNames) {}
      result.warnings = Array.isArray(result.warnings) ? result.warnings : [];
      result.warnings.push(qn + " passes no variable to " + String(target.getName()) + ", which declares " + expected +
        (names.length ? " (" + names.join(", ") + ")" : "") + ": they will arrive empty. Add importVariables:true on the step " +
        "(the step variables then take the JavaScript variables of the same name) or explicit StepVariables.");
    } else if (step.numberOfVariables() > 0) {
      try {
        if (typeof C8O.stepSources === "undefined" || typeof C8O.stepSources.emptyCallVariables !== "function") {
          include("js/step_sources.js");
        }
        var emptyNames = C8O.stepSources.emptyCallVariables(step);
        if (emptyNames.length) {
          result.warnings = Array.isArray(result.warnings) ? result.warnings : [];
          result.warnings.push(C8O.stepSources.emptyCallVariablesWarning(qn, emptyNames));
        }
        var missingNames = C8O.stepSources.missingCallVariables(step, target);
        if (missingNames.length) {
          result.warnings = Array.isArray(result.warnings) ? result.warnings : [];
          result.warnings.push(C8O.stepSources.missingCallVariablesWarning(qn, String(target.getName()), missingNames));
        }
      } catch (_ignoreEmptyVariables) {}
    }
  }
}
if (treeApplyResult && treeApplyResult.dryRun !== true) {
  try {
    treeApplyStepVariableWarnings(treeApplyResult);
  } catch (_ignoreStepVariableCheck) {}
}

// The contracts of the requestables this call changed (js/requestable_contract.js): the output of one that existed before
// this conversation, the access of a new one that writes. Read from the applied entries, before the answer is compact.
if (treeApplyResult && treeApplyResult.dryRun !== true && treeApplyResult.status !== "failed") {
  try {
    if (typeof C8O.requestableContract === "undefined" || typeof C8O.requestableContract.warningsFor !== "function") {
      include("js/requestable_contract.js");
    }
    var treeApplyContractWarnings = C8O.requestableContract.warningsFor(treeApplyResult, typeof context !== "undefined" ? context : null);
    if (treeApplyContractWarnings.length) {
      treeApplyResult.warnings = Array.isArray(treeApplyResult.warnings) ? treeApplyResult.warnings : [];
      for (var cwi = 0; cwi < treeApplyContractWarnings.length; cwi++) {
        treeApplyResult.warnings.push(treeApplyContractWarnings[cwi]);
      }
    }
  } catch (_ignoreContractCheck) {}
}

// A page this call created after the fallback route page (segment **) never opens: it goes before it.
if (treeApplyResult && treeApplyResult.dryRun !== true && treeApplyResult.status !== "failed" && C8O.dbo.keepPageBeforeFallback) {
  try {
    (Array.isArray(treeApplyResult.operations) ? treeApplyResult.operations : []).forEach(function (operation) {
      (operation && Array.isArray(operation.applied) ? operation.applied : []).forEach(function (entry) {
        if (entry && entry.action === "create" && /PageComponent/.test(String(entry.className || "")) && entry.qname) {
          var createdPage = C8O.dbo.resolve(String(entry.qname), { optional: true });
          var placed = createdPage ? C8O.dbo.keepPageBeforeFallback(createdPage) : null;
          if (placed) {
            treeApplyResult.warnings = Array.isArray(treeApplyResult.warnings) ? treeApplyResult.warnings : [];
            treeApplyResult.warnings.push(String(entry.qname) + " was placed before " + placed.fallback + ", the page of the route ** " +
              "(any unknown URL): a page after it never opens.");
          }
        }
      });
    });
  } catch (_ignoreFallbackOrder) {}
}

// A guard placed after a write in a sequence this call changed refuses once the write is done (js/sequence_guards.js).
if (treeApplyResult && treeApplyResult.dryRun !== true && treeApplyResult.status !== "failed") {
  try {
    if (typeof C8O.sequenceGuards === "undefined") {
      include("js/sequence_guards.js");
    }
    if (typeof C8O.requestableContract === "undefined" || typeof C8O.requestableContract.writesOf !== "function") {
      include("js/requestable_contract.js");
    }
    var guardSequences = {};
    (Array.isArray(treeApplyResult.touchedQNames) ? treeApplyResult.touchedQNames : []).forEach(function (qn) {
      var m = /^([^.]+\.sq:[^.]+)/.exec(String(qn));
      if (m) {
        guardSequences[m[1]] = true;
      }
    });
    Object.keys(guardSequences).slice(0, 5).forEach(function (sq) {
      var sequenceDbo = C8O.dbo.resolve(sq, { optional: true });
      if (!sequenceDbo) {
        return;
      }
      C8O.sequenceGuards.guardsAfterWrite(sequenceDbo, C8O.sequenceGuards.engineHooks()).forEach(function (finding) {
        treeApplyResult.warnings = Array.isArray(treeApplyResult.warnings) ? treeApplyResult.warnings : [];
        treeApplyResult.warnings.push(C8O.sequenceGuards.message(sq, finding) + " " + C8O.sequenceGuards.fix(finding));
      });
      C8O.sequenceGuards.sourcelessChecks(sequenceDbo, C8O.sequenceGuards.engineHooks()).slice(0, 6).forEach(function (finding) {
        treeApplyResult.warnings = Array.isArray(treeApplyResult.warnings) ? treeApplyResult.warnings : [];
        treeApplyResult.warnings.push(C8O.sequenceGuards.sourcelessMessage(sq, finding) + " " + C8O.sequenceGuards.sourcelessFix(finding));
      });
    });
  } catch (_ignoreGuardWarning) {}
}

// A warning the conversation already got for the same object, with status ok each time, was ignored 8 times in a measured
// run (17/11): from its second time it says it is still open and how many times it came.
if (treeApplyResult && Array.isArray(treeApplyResult.warnings) && treeApplyResult.warnings.length && typeof context !== "undefined") {
  try {
    if (typeof C8O.writeJournal === "undefined" || typeof C8O.writeJournal.keyOf !== "function") {
      include("js/write_journal.js");
    }
    if (typeof C8O.treeApplyRepeatNote !== "function") {
      include("js/step_sources.js");
    }
    var repeatKey = C8O.writeJournal.keyOf(context, "").key;
    var repeatStore = context.server;
    var repeats = repeatStore.get("lib_ConvertigoMCP.treeApplyWarningRepeats");
    if (repeats == null) {
      repeatStore.set("lib_ConvertigoMCP.treeApplyWarningRepeats", new java.util.concurrent.ConcurrentHashMap());
      repeats = repeatStore.get("lib_ConvertigoMCP.treeApplyWarningRepeats");
    }
    if (repeats.size() > 5000) {
      repeats.clear();
    }
    treeApplyResult.warnings = treeApplyResult.warnings.map(function (warning) {
      var text = String(warning);
      // counts change from one call to the next ("changed 4 object(s)", then 5): the same warning all the same
      var key = repeatKey + "|" + text.substring(0, 300).replace(/\d+/g, "#");
      var seen = Number(repeats.getOrDefault(key, 0)) + 1;
      repeats.put(key, java.lang.Integer.valueOf(seen));
      return C8O.treeApplyRepeatNote ? C8O.treeApplyRepeatNote(text, seen) : text;
    });
  } catch (_ignoreRepeats) {}
}

var responseDetailInput = (typeof responseDetail !== "undefined" && asTrimmed(responseDetail).toLowerCase() === "full") ? "full" : "compact";
if (treeApplyResult && responseDetailInput !== "full") {
  treeApplyResult = treeApplyCompactResult(treeApplyResult);
}

treeApplyStop = treeApplyResult && treeApplyResult.stop ? treeApplyResult.stop : null;
treeApplyResume = treeApplyResult && treeApplyResult.resume ? treeApplyResult.resume : {
  executionId: "",
  fromOpIndex: 0,
  totalOperations: 0,
  remaining: 0,
  canResume: false,
  failedOpIds: []
};
