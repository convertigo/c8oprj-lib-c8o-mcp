if (typeof C8O === "undefined") {
  var C8O = {};
}

C8O.nocodeForms = C8O.nocodeForms || {};

(function () {
  var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
  var File = Packages.java.io.File;
  var FileUtils = Packages.org.apache.commons.io.FileUtils;
  var HashMap = Packages.java.util.HashMap;
  var Base64 = Packages.java.util.Base64;
  var InternalHttpServletRequest = Packages.com.twinsoft.convertigo.engine.requesters.InternalHttpServletRequest;
  var InternalRequester = Packages.com.twinsoft.convertigo.engine.requesters.InternalRequester;
  var XMLUtils = Packages.com.twinsoft.convertigo.engine.util.XMLUtils;
  var JsonOutput = Packages.com.twinsoft.convertigo.engine.enums.JsonOutput;

  function trimmed(value) {
    return value == null ? "" : String(value).trim();
  }

  // The HTTP request the calls go through: the internal request of an edit running in a thread of its own
  // (js/nocode_form_edit_job.js), which outlives the call, else the request of the call.
  function callRequest() {
    if (C8O.detachedRequest) {
      return C8O.detachedRequest;
    }
    return typeof context !== "undefined" && context && context.httpServletRequest ? context.httpServletRequest : null;
  }

  function requestBearerToken() {
    try {
      var bearerRequest = callRequest();
      if (bearerRequest) {
        var authorization = bearerRequest.getHeader("Authorization");
        var match = /^Bearer\s+(.+)$/i.exec(String(authorization || ""));
        if (match && match[1] != null) {
          return trimmed(match[1]);
        }
      }
    } catch (_ignoreAuthorizationHeader) {}
    return "";
  }

  function clone(value, fallback) {
    try {
      return JSON.parse(JSON.stringify(value));
    } catch (_ignoreClone) {
      return fallback;
    }
  }

  // The Rhino JSON parser tolerates unbalanced or trailing input and silently
  // returns a truncated value; a malformed reduced form then compiled into an
  // empty "Untitled form" without any diagnostic. Refuse such text explicitly.
  function assertStrictJsonText(text, label) {
    var name = label || "value";
    var stack = [], inString = false, escaped = false, started = false, endedAt = -1;
    function fail(reason, pos) {
      var from = Math.max(0, pos - 40), to = Math.min(text.length, pos + 40);
      throw new Error(name + " is not valid JSON (" + text.length + " characters were received in full, this is not a transport truncation): " + reason + " at position " + pos + ": ..." + text.substring(from, to) + "...");
    }
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (inString) {
        if (escaped) { escaped = false; }
        else if (ch === "\\") { escaped = true; }
        else if (ch === "\"") { inString = false; if (!stack.length && endedAt < 0) { endedAt = i; } }
        continue;
      }
      if (endedAt >= 0 && !/\s/.test(ch)) { fail("unexpected content after the end of the JSON value", i); }
      if (ch === "\"") { inString = true; started = true; }
      else if (ch === "{" || ch === "[") { stack.push({ ch: ch, pos: i }); started = true; }
      else if (ch === "}" || ch === "]") {
        if (!stack.length) { fail("unexpected '" + ch + "' with nothing left to close", i); }
        var open = stack.pop();
        var expected = open.ch === "{" ? "}" : "]";
        if (ch !== expected) { fail("unexpected '" + ch + "': the " + (open.ch === "{" ? "object" : "array") + " opened at position " + open.pos + " must be closed with '" + expected + "' first", i); }
        if (!stack.length && endedAt < 0) { endedAt = i; }
      }
    }
    if (inString) { fail("unterminated string", text.length); }
    if (stack.length) {
      var last = stack[stack.length - 1];
      fail(stack.length + " bracket(s) left open; the " + (last.ch === "{" ? "object" : "array") + " opened here is never closed", last.pos);
    }
    if (!started) { fail("no JSON value", 0); }
    return true;
  }


  // The first syntax error of a JSON text, { pos, reason }, or null when the text is exactly one JSON value: a strict
  // reader of the whole grammar (keys in double quotes, commas, colons), where the Rhino parser accepts some broken text.
  function jsonSyntaxError(text) {
    var i = 0, n = text.length;
    function fail(reason) { throw { jsonPos: i, reason: reason }; }
    function ws() {
      while (i < n) {
        var code = text.charCodeAt(i);
        if (code !== 32 && code !== 9 && code !== 10 && code !== 13) { return; }
        i++;
      }
    }
    function str() {
      i++;
      while (i < n) {
        var ch = text.charAt(i);
        if (ch === "\\") { i += 2; continue; }
        if (ch === "\"") { i++; return; }
        i++;
      }
      fail("unterminated string");
    }
    function num() {
      var start = i;
      if (text.charAt(i) === "-") { i++; }
      while (i < n && /[0-9.eE+\-]/.test(text.charAt(i))) { i++; }
      if (!/^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+\-]?[0-9]+)?$/.test(text.substring(start, i))) { i = start; fail("invalid number"); }
    }
    function value() {
      ws();
      var ch = text.charAt(i);
      if (ch === "{") { obj(); }
      else if (ch === "[") { arr(); }
      else if (ch === "\"") { str(); }
      else if (ch === "-" || (ch >= "0" && ch <= "9")) { num(); }
      else if (text.substr(i, 4) === "true" || text.substr(i, 4) === "null") { i += 4; }
      else if (text.substr(i, 5) === "false") { i += 5; }
      else { fail(i >= n ? "the text ends where a value was expected" : "a value was expected"); }
    }
    function obj() {
      i++;
      ws();
      if (text.charAt(i) === "}") { i++; return; }
      for (;;) {
        ws();
        if (text.charAt(i) !== "\"") { fail("a property name in double quotes was expected"); }
        str();
        ws();
        if (text.charAt(i) !== ":") { fail("':' was expected after a property name"); }
        i++;
        value();
        ws();
        var ch = text.charAt(i);
        if (ch === ",") { i++; continue; }
        if (ch === "}") { i++; return; }
        fail(i >= n ? "the text ends inside an object" : "',' or '}' was expected");
      }
    }
    function arr() {
      i++;
      ws();
      if (text.charAt(i) === "]") { i++; return; }
      for (;;) {
        value();
        ws();
        var ch = text.charAt(i);
        if (ch === ",") { i++; continue; }
        if (ch === "]") { i++; return; }
        fail(i >= n ? "the text ends inside an array" : "',' or ']' was expected");
      }
    }
    try {
      value();
      ws();
      if (i < n) { fail("unexpected content after the end of the JSON value"); }
      return null;
    } catch (e) {
      if (e && typeof e.jsonPos === "number") { return { pos: e.jsonPos, reason: e.reason }; }
      throw e;
    }
  }

  // The text a model wrote with the slips of long JSON repaired: a code fence around it, comments, a comma before a
  // closing bracket, and one or two closing braces or brackets too many, missing or misplaced (the counts of opening and
  // closing brackets say which). Each reading the edits give near the place where the text breaks is weighed by the
  // closing brackets next to the edit: a model loses count in a run such as }}]}}, so the reading that edits the longest
  // run wins, and a tie between two readings is refused. A string is never changed. Measured on 19/11 on 12 malformed
  // answers: the 6 brace slips were all read as the model meant (5 in a run of 2 to 5 closing brackets), the 3 others
  // were comments; the 3 refused ones were not JSON slips. { text, repairs: [text] } or null.
  function repairJsonText(text) {
    var repairs = [];
    var current = text;
    var fence = /^```[a-zA-Z]*\s*\n([\s\S]*?)\n?```\s*$/.exec(current);
    if (fence) { current = fence[1]; repairs.push("the ``` code fence around the JSON removed"); }
    // outside strings: comments removed, a comma before a closing bracket removed, brackets counted
    function scan(source) {
      var out = [], inString = false, comments = 0, commas = 0, counts = { "{": 0, "}": 0, "[": 0, "]": 0 };
      for (var i = 0; i < source.length; i++) {
        var ch = source.charAt(i);
        if (inString) {
          out.push(ch);
          if (ch === "\\" && i + 1 < source.length) { out.push(source.charAt(++i)); }
          else if (ch === "\"") { inString = false; }
          continue;
        }
        if (ch === "/" && source.charAt(i + 1) === "/") {
          while (i < source.length && source.charAt(i) !== "\n") { i++; }
          comments++;
          out.push("\n");
          continue;
        }
        if (ch === "/" && source.charAt(i + 1) === "*") {
          var end = source.indexOf("*/", i + 2);
          if (end < 0) { return null; }
          i = end + 1;
          comments++;
          continue;
        }
        if (ch === ",") {
          var j = i + 1;
          while (j < source.length && /\s/.test(source.charAt(j))) { j++; }
          if (source.charAt(j) === "}" || source.charAt(j) === "]") { commas++; continue; }
        }
        if (ch === "\"") { inString = true; }
        if (hasOwn(counts, ch)) { counts[ch]++; }
        out.push(ch);
      }
      return { text: out.join(""), comments: comments, commas: commas, counts: counts };
    }
    var scanned = scan(current);
    if (!scanned) { return null; }
    if (scanned.comments) { repairs.push(scanned.comments + " comment(s) removed"); }
    if (scanned.commas) { repairs.push(scanned.commas + " comma(s) before a closing bracket removed"); }
    current = scanned.text;
    var broken = jsonSyntaxError(current);
    if (!broken) { return repairs.length ? { text: current, repairs: repairs } : null; }
    var need = { "}": scanned.counts["{"] - scanned.counts["}"], "]": scanned.counts["["] - scanned.counts["]"] };
    var units = Math.abs(need["}"]) + Math.abs(need["]"]);
    if (units > 2) { return null; }
    var WINDOW = 400, budget = 2500, exhausted = false;
    function reads(source) {
      if (--budget < 0) { exhausted = true; return { pos: -1 }; }
      return jsonSyntaxError(source);
    }
    // the closing brackets next to a place, whitespace between them ignored
    function closersAround(source, at) {
      var n = 0, k;
      for (k = at - 1; k >= 0 && /[\s}\]]/.test(source.charAt(k)); k--) { if (source.charAt(k) !== " " && !/\s/.test(source.charAt(k))) { n++; } }
      for (k = at; k < source.length && /[\s}\]]/.test(source.charAt(k)); k++) { if (!/\s/.test(source.charAt(k))) { n++; } }
      return n;
    }
    // In the window before pos, outside strings, the edits a need asks for: a closing bracket of a kind in excess removed,
    // or one missing added where a value ends (after a string or a closing bracket, before a comma, at pos).
    function editsOf(source, pos, wanted) {
      var edits = [], seen = {}, inString = false, start = pos - WINDOW;
      function add(at, close, removed) {
        var key = at + close + removed;
        if (seen[key]) { return; }
        seen[key] = true;
        edits.push({ at: at, close: close, removed: removed, score: closersAround(source, at),
          text: removed ? source.substring(0, at) + source.substring(at + 1) : source.substring(0, at) + close + source.substring(at) });
      }
      for (var k = 0; k <= Math.min(pos, source.length - 1); k++) {
        var c = source.charAt(k);
        if (inString) {
          if (c === "\\") { k++; }
          else if (c === "\"") {
            inString = false;
            if (k + 1 >= start) { ["}", "]"].forEach(function (close) { if (wanted[close] > 0) { add(k + 1, close, false); } }); }
          }
          continue;
        }
        if (c === "\"") { inString = true; continue; }
        if (k < start) { continue; }
        ["}", "]"].forEach(function (close) {
          if (wanted[close] < 0 && c === close) { add(k, close, true); }
          if (wanted[close] > 0 && (c === "}" || c === "]")) { add(k + 1, close, false); }
          if (wanted[close] > 0 && c === ",") { add(k, close, false); }
        });
      }
      ["}", "]"].forEach(function (close) { if (wanted[close] > 0) { add(pos, close, false); } });
      return edits;
    }
    function minus(wanted, edit) {
      var out = { "}": wanted["}"], "]": wanted["]"] };
      out[edit.close] += edit.removed ? 1 : -1;
      return out;
    }
    // the distinct readings: the best weight of each (a lone edit always before two), then the latest edit
    var readings = {};
    function consider(source, score, steps) {
      var value;
      try { value = JSON.stringify(JSON.parse(source)); } catch (_notRead) { return; }
      var last = Math.max.apply(null, steps.map(function (step) { return step.at; }));
      var known = readings[value];
      if (!known || score > known.score || (score === known.score && last > known.last)) { readings[value] = { score: score, last: last, steps: steps, text: source }; }
    }
    // brackets that balance but break the text: one closing bracket misplaced, added where the text breaks and removed
    // where it then breaks
    var firstNeeds = units === 0 ? [{ "}": 1, "]": 0 }, { "}": 0, "]": 1 }] : [need];
    firstNeeds.forEach(function (wanted) {
      editsOf(current, broken.pos, wanted).forEach(function (first) {
        var after = reads(first.text);
        if (!after) { if (units === 1) { consider(first.text, first.score, [first]); } return; }
        if (units === 1 || after.pos <= broken.pos + 1) { return; }
        var rest = units === 0 ? { "}": first.close === "}" ? -1 : 0, "]": first.close === "]" ? -1 : 0 } : minus(wanted, first);
        editsOf(first.text, after.pos, rest).forEach(function (second) {
          if (!reads(second.text)) { consider(second.text, first.score + second.score - 100, [first, second]); }
        });
      });
    });
    if (exhausted) { return null; }
    var ranked = Object.keys(readings).map(function (key) { return readings[key]; }).sort(function (a, b) { return b.score - a.score || b.last - a.last; });
    if (!ranked.length || (ranked.length > 1 && ranked[1].score === ranked[0].score)) { return null; }
    var chosen = ranked[0];
    var base = current;
    chosen.steps.forEach(function (step, index) {
      var source = index === 0 ? base : chosen.steps[0].text;
      var from = Math.max(0, step.at - 30);
      var what = units === 0 ? (step.removed ? "the misplaced '" + step.close + "' removed" : "a '" + step.close + "' added where it was missing") :
        (step.removed ? "a '" + step.close + "' too many removed" : "a missing '" + step.close + "' added");
      repairs.push(what + " at position " + step.at + (!step.removed && step.at >= source.length ? ", at the end: check that nothing is missing" : "") +
        " (..." + source.substring(from, Math.min(source.length, step.at + 30)).replace(/\s+/g, " ") + "...)");
    });
    return { text: chosen.text, repairs: repairs };
  }

  // The repairs of a JSON text, kept on the value it reads as (not enumerable: never sent nor saved) for the answer.
  function keepTextRepairs(value, label, repairs) {
    if (!value || typeof value !== "object" || !repairs || !repairs.length) { return value; }
    var list = repairs.map(function (text) {
      return { code: "json_text_repaired", at: label || "value", message: text + ". The JSON text was read after this repair: send valid JSON next time." };
    });
    try { Object.defineProperty(value, "__textRepairs", { value: list, enumerable: false, configurable: true, writable: true }); } catch (_frozen) {}
    return value;
  }

  // answer.repairs: the repairs of the JSON text of input (the argument the answer was made from) first, then those of
  // the C8Oforms answer it was made from (from), then its own.
  function withRepairs(answer, input, from) {
    if (!answer || typeof answer !== "object") { return answer; }
    var list = [].concat(input && Array.isArray(input.__textRepairs) ? input.__textRepairs : [], from && from !== answer && Array.isArray(from.repairs) ? from.repairs : []);
    if (Array.isArray(answer.repairs)) { list = list.concat(answer.repairs.filter(function (item) { return list.indexOf(item) < 0; })); }
    if (list.length) { answer.repairs = list; }
    return answer;
  }

  // A JSON object or array text read strictly; with a slip repairJsonText repairs, read after the repair (listed on the
  // value); otherwise refused with the position of the first error.
  function readJsonText(text, label, isWanted) {
    var error = jsonSyntaxError(text);
    if (!error) {
      try { return JSON.parse(text); } catch (e) { throw new Error((label || "value") + " is not valid JSON: " + (e && e.message ? e.message : e)); }
    }
    var repaired = repairJsonText(text);
    if (repaired) {
      var value = JSON.parse(repaired.text);
      if (isWanted(value)) { return keepTextRepairs(value, label, repaired.repairs); }
    }
    assertStrictJsonText(text, label);
    var from = Math.max(0, error.pos - 40), to = Math.min(text.length, error.pos + 40);
    throw new Error((label || "value") + " is not valid JSON (" + text.length + " characters were received in full, this is not a transport truncation): " + error.reason + " at position " + error.pos + ": ..." + text.substring(from, to) + "...");
  }

  function isPlainObject(value) { return !!value && typeof value === "object" && !Array.isArray(value); }

  function parseObject(value, label, fallback) {
    if (value == null || trimmed(value).length === 0) {
      return fallback;
    }
    var text = trimmed(value);
    if (text.charAt(0) === "{" || text.indexOf("```") === 0) {
      var parsedText = readJsonText(text, label, isPlainObject);
      if (isPlainObject(parsedText)) {
        return parsedText;
      }
    }
    if (typeof value === "object" && !Array.isArray(value)) {
      return value;
    }
    try {
      var parsed = JSON.parse(String(value));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch (_ignoreParse) {}
    throw new Error((label || "value") + " must be a JSON object");
  }

  function parseArray(value, label, fallback) {
    if (value == null || trimmed(value).length === 0) {
      return fallback;
    }
    var text = trimmed(value);
    if (text.charAt(0) === "[") {
      var parsedText = readJsonText(text, label, Array.isArray);
      if (Array.isArray(parsedText)) {
        return parsedText;
      }
    }
    if (Array.isArray(value)) {
      return value;
    }
    try {
      var parsed = JSON.parse(String(value));
      if (Array.isArray(parsed)) {
        return parsed;
      }
    } catch (_ignoreParse) {}
    throw new Error((label || "value") + " must be a JSON array");
  }

  function parseOperations(value, label, fallback) {
    if (value == null || trimmed(value).length === 0) {
      return fallback || [];
    }
    if (Array.isArray(value)) {
      return value;
    }
    var text = trimmed(value);
    if (text.charAt(0) === "{" || text.charAt(0) === "[") {
      var read = null;
      try {
        read = readJsonText(text, label || "operations", function (item) { return item != null && typeof item === "object"; });
      } catch (_ignoreOperationTextParse) {}
      if (read != null) {
        var operations = parseOperations(read, label, fallback);
        return read.__textRepairs ? keepTextRepairs(operations, label || "operations", read.__textRepairs.map(function (item) { return item.message.replace(/\. The JSON text was read after this repair: send valid JSON next time\.$/, ""); })) : operations;
      }
    }
    if (typeof value === "object") {
      if (value.operations != null) {
        return parseOperations(value.operations, label, fallback);
      }
      if (value.operation != null) {
        return parseOperations(value.operation, label, fallback);
      }
      if (value.arguments && typeof value.arguments === "object" && value.arguments.operations != null) {
        return parseOperations(value.arguments.operations, label, fallback);
      }
      return [value];
    }
    try {
      var parsed = JSON.parse(text);
      return parseOperations(parsed, label, fallback);
    } catch (_ignoreOperationParse) {}
    throw new Error((label || "operations") + " must be a JSON array or operation object");
  }

  function ensureArray(value) {
    if (Array.isArray(value)) {
      return value;
    }
    if (value == null) {
      return [];
    }
    return [value];
  }
  function hasOwn(value, key) {
    return value != null && Object.prototype.hasOwnProperty.call(value, key);
  }

  // The No Code form contract belongs to the C8Oforms of the server: its sections, compiler, validator and edit operations
  // (C8Oforms js/nocode_form_contract.js), run through its private sequences NoCode_Contract and NoCode_Form. This file
  // keeps the agent guidance, the paging of the contract, the token check, the reads made with the rights of the user and
  // the saves (C8Oforms APIV2_updateFormulaireDocument).
  function formsProjectName(options) {
    return trimmed(options && (options.project || options.projectName)) || "C8Oforms";
  }

  function formsContractAvailable(projectName) {
    try {
      var project = Engine.theApp.databaseObjectsManager.getOriginalProjectByName(projectName);
      return project != null && project.getSequenceByName("NoCode_Form") != null;
    } catch (_noContract) {
      return false;
    }
  }

  function formsError(code, message, extra) {
    var error = new Error(message);
    if (code) { error.code = code; }
    if (extra && extra.flowsInUse) { error.flowsInUse = extra.flowsInUse; }
    return error;
  }

  // One operation of the C8Oforms contract: { result } or { needs }; an error of C8Oforms is thrown with its message.
  function callForms(operation, input, options) {
    var projectName = formsProjectName(options);
    if (!formsContractAvailable(projectName)) {
      throw formsError("c8oforms_contract_unavailable", "The C8Oforms of this server (" + projectName + ") does not carry the No Code form contract " +
        "(sequences NoCode_Contract and NoCode_Form, C8Oforms 2.3 and later): update C8Oforms to use the no-code form tools.");
    }
    var response = callC8oSequence(projectName, "NoCode_Form", { operation: operation, input: JSON.stringify(input || {}) });
    var envelope = response && (response.document || (response.doc && response.doc.document) || response);
    var text = envelope && envelope.res ? envelope.res.json : null;
    var answer = null;
    try { answer = JSON.parse(String(text)); } catch (_unreadable) { answer = null; }
    if (!answer || typeof answer !== "object") {
      var failure = apiError(response);
      throw formsError("c8oforms_contract_error", "C8Oforms NoCode_Form " + operation + " gave no answer" + (failure ? ": " + JSON.stringify(failure) : ""));
    }
    if (answer.error) {
      throw formsError(answer.error.code, explainUnwrittenComponentError(answer.error, input), answer.error);
    }
    return answer;
  }

  // A component C8Oforms refuses to write with an error rather than an issue (unwritten_component, or before C8Oforms 2.3
  // "Unsupported form component type: <type>. <reason>" from its compilation): its words stay first, then whom to ask,
  // where (the page and the name the call gave it), and no approximation.
  var UNSUPPORTED_COMPONENT_MESSAGE = /^Unsupported form component type: ([A-Za-z0-9_-]+)\./;
  function explainUnwrittenComponentError(error, input) {
    var message = String(error && error.message != null ? error.message : "");
    var match = UNSUPPORTED_COMPONENT_MESSAGE.exec(message);
    // the type C8Oforms names in the error, else in its words (contract v36 throws unwritten_component without a type)
    var type = (error && error.code === "unwritten_component" ? trimmed(error.type) : "") || (match ? match[1] : "");
    if (!type.length || message.indexOf(NO_APPROXIMATION) >= 0) { return message; }
    var place = null;
    function walk(node, page, depth) {
      if (place || node == null || typeof node !== "object" || depth > 12) { return; }
      if (Array.isArray(node)) { node.forEach(function (child) { walk(child, page, depth + 1); }); return; }
      if (String(node.type) === type && trimmed(node.name).length) { place = { name: trimmed(node.name), page: page }; return; }
      var here = Array.isArray(node.fields) && trimmed(node.name).length ? trimmed(node.name) : trimmed(node.pageName || node.pageTechName || node.page || "") || page;
      Object.keys(node).forEach(function (key) { walk(node[key], here, depth + 1); });
    }
    walk(input && (input.reduced || input.operations), "", 0);
    var reason = trimmed(error && error.reason);
    var why = reason.length && message.indexOf(reason) < 0 ? " Reason: " + reason + (/[.!?]$/.test(reason) ? "" : ".") : "";
    var where = place ? (place.page ? "on page \u00ab" + place.page + "\u00bb, " : "") + "as component \u00ab" + place.name + "\u00bb" : "where it belongs";
    return message.replace(/([^.!?])$/, "$1.") + why + askTheUser("add it", reason, message, where);
  }

  // The catalog of the user's no-code database, read with the user's account (nocode_baserow.js), [] when unreadable.
  function readTableIndex(options) {
    try {
      if ((typeof C8O.nocodeBaserow === "undefined" || !C8O.nocodeBaserow.tableIndex) && typeof include === "function") {
        include("js/nocode_baserow.js");
      }
      var index = typeof C8O.nocodeBaserow !== "undefined" && C8O.nocodeBaserow.tableIndex ? C8O.nocodeBaserow.tableIndex(options && options.token) : null;
      return Array.isArray(index) ? index : [];
    } catch (_ignoreCatalog) {
      return [];
    }
  }

  // The blocks published on the server (C8Oforms #user-blocks): NoCode_Form gives those reserved to a group only when
  // input.options.user names an account of that group, for the operation contract and for an input that names a
  // server_block (js/user_blocks_run.js contractCatalog). The user is the authenticated No Code account of the call, read
  // once per token for this run; without a token, or with one refused, no user: the blocks open to every author, as before.
  var blocksUsers = {};
  function blocksUser(options) {
    var token = trimmed(options && options.token) || requestBearerToken();
    if (!token.length) { return ""; }
    if (!hasOwn(blocksUsers, token)) {
      var authentication = null;
      try { authentication = validateToken(options); } catch (_unauthenticated) { authentication = null; }
      blocksUsers[token] = authentication && authentication.authenticated === true ? trimmed(authentication.user) : "";
    }
    return blocksUsers[token];
  }
  // what the agent writes (reduced of a compilation, operations of an edit): a form already saved holds no server_block,
  // its copies are plain components, so it is not serialized again here
  function readsPublishedBlocks(operation, input) {
    if (operation === "contract") { return true; }
    var written = [input && input.reduced, input && input.operations].filter(function (one) { return one != null; });
    if (!written.length) { return false; }
    try { return JSON.stringify(written).indexOf("server_block") >= 0; } catch (_unwritable) { return false; }
  }

  // An operation of the C8Oforms contract with the reads it asks for: the catalog of the user's no-code database and the
  // columns of tables (reads.fieldsOf, with the authenticated account), sent back in input.options until it answers.
  var FORMS_READ_ROUNDS = 4;
  function formsRun(operation, input, options, reads) {
    var call = input || {};
    call.options = call.options || {};
    if (!trimmed(call.options.user).length && readsPublishedBlocks(operation, call)) {
      var user = blocksUser(options);
      if (user.length) { call.options.user = user; }
    }
    for (var round = 0; round <= FORMS_READ_ROUNDS; round++) {
      var answer = callForms(operation, call, options);
      if (!answer.needs) {
        return answer.result;
      }
      if (answer.needs.tableIndex) {
        if (Array.isArray(call.options.tableIndex)) { break; }
        call.options.tableIndex = readTableIndex(options);
      }
      if (answer.needs.tableFields) {
        if (!reads || typeof reads.fieldsOf !== "function") { break; }
        var tableFields = call.options.tableFields && typeof call.options.tableFields === "object" ? call.options.tableFields : {};
        ensureArray(answer.needs.tableFields).forEach(function (tableId) {
          var fields = null;
          try { fields = reads.fieldsOf(tableId); } catch (_unreadableTable) { fields = null; }
          tableFields[String(tableId)] = fields == null ? null : fields;
        });
        call.options.tableFields = tableFields;
      }
    }
    throw formsError("c8oforms_contract_error", "C8Oforms NoCode_Form " + operation + " kept asking for " + JSON.stringify(answer.needs));
  }

  // What the checks of C8Oforms read from the options of a tool: never the token nor the thumbnail.
  function formsOptions(options, extra) {
    var opts = options || {};
    var out = {};
    ["generation", "strictBindingPaths", "keptReferenceTokens", "removedInputNames", "tableIndex", "baserowLinks"].forEach(function (key) {
      if (hasOwn(opts, key) && opts[key] != null) { out[key] = opts[key]; }
    });
    out.project = formsProjectName(opts);
    // the form as saved (C8Oforms 2.3, validate and prepareSave): with it, what a write brings or changes that the contract
    // does not write is refused (unwritten_*) and what No Code Studio wrote and the write leaves as it was is a warning
    // editor_*_kept; stored null is a creation (nothing saved yet); without the key, C8Oforms answers as to an older caller
    // (what contract v31 accepted is accepted, unwritten items already there are warnings)
    if (hasOwn(opts, "stored")) {
      out.stored = opts.stored && typeof opts.stored === "object" && !Array.isArray(opts.stored) ? opts.stored : null;
    } else if (opts.currentForm && typeof opts.currentForm === "object" && !Array.isArray(opts.currentForm)) {
      out.stored = opts.currentForm;
    }
    Object.keys(extra || {}).forEach(function (key) { out[key] = extra[key]; });
    return out;
  }
  // options with one more key, the others shared
  function withOption(options, key, value) {
    var out = {};
    Object.keys(options || {}).forEach(function (name) { out[name] = options[name]; });
    out[key] = value;
    return out;
  }

  function validateForm(form, options) {
    return withStructureWarnings(formsRun("validate", { form: form, options: formsOptions(options) }, options), form);
  }

  // ---- the shape of an application (usage feedback 26/11) ------------------------------------------------------------
  // An agent made a record and its sub-records editable in one save with 50 static copies of an 8-component card
  // (name_1 .. name_50), 50 near-identical « remove » flows and one flow revealing the next copy: 689 components, 463 on
  // one page, 5 to 10 s to open it in No Code Studio, a cap of 50 entries, and no warning. Repeated data belongs in a
  // linked table. A page whose root components hold at least REPEATED_BLOCK_MIN subtrees of the same shape (same types,
  // same arrangement) whose names differ only by a number at the end, or a form with REPEATED_BLOCK_MIN flows of that
  // kind, is told so with the count and the names; a page over HEAVY_PAGE_COMPONENTS components is told its weight.
  var REPEATED_BLOCK_MIN = 8;
  var HEAVY_PAGE_COMPONENTS = 150;
  var REPEATED_DATA_ADVICE = "Repeated data (lines, participants, findings, parts...) belongs in a linked table, not in static copies: " +
    "save the parent record first, then show its rows in a card list or a grid filtered on the parent, with an « Add » button that opens " +
    "the entry form of one row (a page, or a modal where the contract writes them), and one « remove » flow that takes the id of the " +
    "selected row (nocode-app-create builds such a list with its entry form). Static copies make the page heavy and cap the number of entries.";
  function numberedBase(name) {
    var text = trimmed(name);
    var match = /^(.*?)[\s_-]*\d+$/.exec(text);
    return match && match[1].length ? match[1] : null;
  }
  function namesSample(names) {
    return names.length > 4 ? names.slice(0, 3).join(", ") + " … " + names[names.length - 1] : names.join(", ");
  }
  // ---- a click in a description (usage feedback 11/12) ------------------------------------------------------------------
  // A flow with the trigger content_click runs when the respondent clicks an element of the HTML of that description
  // marked data-c8o-click="<value>" (optionally data-c8o-action="<name>"), written in its HTML or returned by a formula it
  // shows (api.clickable(value, "action")): the viewer of C8Oforms makes those marks buttons, and nothing else (checked on
  // a bench, C8Oforms 52fea93c0: a click on a description without a mark does nothing). The validation of C8Oforms checks
  // that the trigger names a description, not that the description can be clicked; its health check reports the reverse
  // (CONTENT_CLICK_NO_FLOW), which the tools do not answer. Both are told here, read as the health check of C8Oforms
  // reads them: content_click_unmarked when nothing in the description can raise the trigger (no mark, or only marks the
  // viewer removes, or no mark of the action the trigger listens to), content_click_unheard when its marks run no flow.
  // A description that shows a formula whose marks cannot be read (it calls other formulas, or names its action in a
  // variable) is not told.
  var CLICK_ACTION_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
  var CLICK_RECIPE = "Only an element marked data-c8o-click=\"<value>\" (data-c8o-action=\"<action>\" for a trigger with that action) in its HTML, or in the HTML of a formula it shows " +
    "(api.clickable(value, \"<action>\")), raises { on: \"content_click\", field: \"<description>\" } (clickableDrawing of nocode-form-contract-get)";
  function htmlAttributes(html, name) {
    var out = [];
    var pattern = new RegExp("\\s" + name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", "gi");
    var match;
    while ((match = pattern.exec(html)) !== null) { out.push(match[1] != null ? match[1] : match[2] != null ? match[2] : match[3]); }
    return out;
  }
  // { honored, removed, actions, unknown } of the marks of a description: the marks the viewer keeps, those it removes
  // (a value of more than 256 characters, an action that is no name), their actions, unknown when a formula it shows
  // cannot be read
  function clickMarks(item, formulas) {
    var config = item && isPlainObjectValue(item.config) ? item.config : {};
    var html = typeof config.html === "string" ? config.html : "";
    var found = { honored: 0, removed: 0, actions: [], bare: false, unknown: false };
    function action(name) { if (name && found.actions.indexOf(name) < 0) { found.actions.push(name); } }
    var tags = html.match(/<[a-zA-Z][^<>]*\sdata-c8o-click\s*=[^<>]*>/g) || [];
    tags.forEach(function (tag) {
      var value = htmlAttributes(tag, "data-c8o-click")[0];
      var named = htmlAttributes(tag, "data-c8o-action")[0];
      if (value == null || value.length > 256 || (named != null && !CLICK_ACTION_NAME.test(named))) { found.removed++; return; }
      found.honored++;
      if (named == null || named === "") { found.bare = true; } else { action(named); }
    });
    // the formulas the description shows: {{ name }} or {{ name(...) }}, {{ actions.<name> }} (#2201: the marks of a step of
    // computation shown that way were not read, and its trigger was told unmarked while the click worked), and the
    // $$START<id>...END<id>$$ of No Code Studio
    var shown = [];
    html.replace(/\{\{\s*([A-Za-z_$][\w$]*)/g, function (all, name) { if (name !== "actions" && formulas.byName[name]) { shown.push(formulas.byName[name]); } return all; });
    html.replace(/\{\{\s*actions\s*\.\s*([A-Za-z_$][\w$]*)/g, function (all, name) { if (formulas.byName[name]) { shown.push(formulas.byName[name]); } else { found.unknown = true; } return all; });
    html.replace(/\$\$START(\d+)/g, function (all, id) { if (formulas.byId[id]) { shown.push(formulas.byId[id]); } return all; });
    // a reference to a step that is no formula: what it shows is not known
    html.replace(/\$\$START(\d+)(\{[\s\S]*?\})END\1\$\$/g, function (all, id, meta) { if (!formulas.byId[id] && /"pathPrefix"\s*:\s*"actions"/.test(meta)) { found.unknown = true; } return all; });
    var seen = {};
    shown.forEach(function (formula) { formulaClickMarks(formula, formulas, found, action, seen); });
    return found;
  }
  // The texts of a step (its expression and every text of its sources), as the viewer runs them.
  function stepTexts(value, out) {
    if (typeof value === "string") { out.push(value); } else if (Array.isArray(value)) { value.forEach(function (item) { stepTexts(item, out); }); } else if (isPlainObjectValue(value)) { Object.keys(value).forEach(function (key) { stepTexts(value[key], out); }); }
    return out;
  }
  // The marks a formula writes (api.clickable), and those of the formulas it reads (actions.<name>, or the reference No Code
  // Studio and the tools save for a step, pathPrefix actions), followed from one to the next (#2201). Its marks cannot be
  // read (unknown) when it names an action in a variable, writes data-c8o-click itself, or reads a step that is no formula.
  function formulaClickMarks(formula, formulas, found, action, seen) {
    var key = String(formula.id != null ? formula.id : formula.name);
    if (seen[key]) { return; }
    seen[key] = true;
    var script = stepTexts([formula.sources, formula.expression], []).join("\n");
    var calls = script.match(/api\.clickable\s*\(/g) || [];
    var literal = [];
    script.replace(/api\.clickable\s*\(\s*[^,()]*,\s*\\?["'`]([A-Za-z][A-Za-z0-9_-]{0,39})\\?["'`]\s*\)/g, function (all, name) { literal.push(name); return all; });
    var single = (script.match(/api\.clickable\s*\(\s*[^,()]*\)/g) || []).length;
    if (literal.length + single < calls.length || /data-c8o-click/.test(script)) { found.unknown = true; }
    if (calls.length) { found.honored += calls.length; }
    if (single) { found.bare = true; }
    literal.forEach(action);
    var reads = [];
    var references = 0;
    script.replace(/\bactions\s*\.\s*([A-Za-z_$][\w$]*)/g, function (all, name) { if (formulas.byName[name]) { reads.push(formulas.byName[name]); } else { found.unknown = true; } return all; });
    script.replace(/\$\$START(\d+)(\{[\s\S]*?\})END\1\$\$/g, function (all, id, meta) {
      if (!/"pathPrefix"\s*:\s*"actions"/.test(meta)) { return all; }
      references++;
      if (formulas.byId[id]) { reads.push(formulas.byId[id]); } else { found.unknown = true; }
      return all;
    });
    // a reference saved otherwise than as a text (pathPrefix actions in an object of its sources): not followed
    if (!references && /pathPrefix\\*"\s*:\s*\\*"actions\\*"/.test(JSON.stringify(formula.sources || ""))) { found.unknown = true; }
    reads.forEach(function (read) { formulaClickMarks(read, formulas, found, action, seen); });
    return found;
  }
  function clickWarnings(form, byId, indexOf) {
    var warnings = [];
    var formulas = { byName: {}, byId: {} };
    ensureArray(form.flows).forEach(function (flow) {
      flowSteps(flow && flow.elements, [], 0).forEach(function (step) {
        if (step.type !== "business_logic") { return; }
        if (step.name != null) { formulas.byName[String(step.name)] = step; }
        formulas.byId[String(step.id)] = step;
      });
    });
    var heard = {};
    ensureArray(form.flows).forEach(function (flow, flowIndex) {
      ensureArray(flow && flow.triggers).forEach(function (trigger, triggerIndex) {
        if (!isPlainObjectValue(trigger) || trigger.type !== "content_click" || trigger.element == null) { return; }
        var item = byId[String(trigger.element)];
        if (!item || item.type !== "description") { return; }
        var listen = heard[String(item.id)] = heard[String(item.id)] || { any: false, actions: [] };
        var asked = trimmed(trigger.action);
        if (asked.length) { if (listen.actions.indexOf(asked) < 0) { listen.actions.push(asked); } } else { listen.any = true; }
        var marks = clickMarks(item, formulas);
        if (marks.unknown) { return; }
        var flowName = trimmed(flow.name) || String(flow.id);
        var problem = !marks.honored
          ? (marks.removed ? "its marks of a click are removed by the viewer (a data-c8o-click value of more than 256 characters, or a data-c8o-action that is no name: a letter, then letters, digits, _ or -)" :
            "its HTML has no mark of a click (data-c8o-click), and no formula it shows marks one (api.clickable)")
          : asked.length && marks.actions.indexOf(asked) < 0
            ? "the trigger listens to the action " + JSON.stringify(asked) + " and its marks name " + (marks.actions.length ? marks.actions.map(function (name) { return JSON.stringify(name); }).join(", ") +
              (marks.bare ? " or no action" : "") : "no action")
            : null;
        if (!problem) { return; }
        warnings.push({
          code: "content_click_unmarked",
          message: "The flow " + JSON.stringify(flowName) + " runs on a click in the description " + item.name + ", but " + problem + ": a click there does nothing. " + CLICK_RECIPE + ".",
          path: "/flows/" + flowIndex + "/triggers/" + triggerIndex
        });
      });
    });
    ensureArray(form.formulaire).forEach(function (item) {
      if (!item || item.type !== "description" || item.id == null) { return; }
      var marks = clickMarks(item, formulas);
      if (!marks.honored || marks.unknown) { return; }
      var listen = heard[String(item.id)];
      if (listen && listen.any) { return; }
      var unheard = !listen ? marks.actions : marks.actions.filter(function (name) { return listen.actions.indexOf(name) < 0; });
      if (listen && !unheard.length && !marks.bare) { return; }
      warnings.push({
        code: "content_click_unheard",
        message: "The description " + item.name + " has elements to click (data-c8o-click" + (unheard.length ? ", action " + unheard.join(", ") : "") + (listen && marks.bare ? ", marks without action" : "") + "), but no flow listens to " +
          (listen ? "these marks" : "a click in it") + ": a click there does nothing. " + CLICK_RECIPE + ".",
        path: "/formulaire/" + indexOf[String(item.id)]
      });
    });
    return warnings;
  }
  C8O.nocodeForms.clickWarnings = clickWarnings;

  function structureWarnings(form) {
    var warnings = [];
    if (!form || typeof form !== "object") { return warnings; }
    var formulaire = ensureArray(form.formulaire);
    var byId = componentsById(form);
    var indexOf = {};
    formulaire.forEach(function (item, index) { if (item && item.id != null) { indexOf[String(item.id)] = index; } });
    var signatures = {};
    var sizes = {};
    function shape(item, depth) {
      var key = String(item.id);
      if (signatures[key] != null) { return signatures[key]; }
      var kids = depth > 12 ? [] : ensureArray(item.childrenRefs).map(function (ref) { return byId[String(ref)]; }).filter(function (child) { return !!child; });
      sizes[key] = 1 + kids.reduce(function (sum, child) { shape(child, depth + 1); return sum + (sizes[String(child.id)] || 1); }, 0);
      signatures[key] = String(item.type) + (kids.length ? "(" + kids.map(function (child) { return shape(child, depth + 1); }).join(",") + ")" : "");
      return signatures[key];
    }
    var pages = ensureArray(form.pages);
    var pageNames = {};
    pages.forEach(function (page) { if (page) { pageNames[String(page.pageTechName)] = page.name || page.pageTechName; } });
    // copies of one container on a page, the largest first; a copy inside a copy already told is not told again
    var groups = {};
    formulaire.forEach(function (item) {
      if (!item || item.id == null || !ensureArray(item.childrenRefs).length) { return; }
      var base = numberedBase(item.name);
      if (base == null) { return; }
      var signature = shape(item, 0);
      if (sizes[String(item.id)] < 2) { return; }
      var page = rootPageOf(byId, item);
      var key = String(page) + "|" + base + "|" + signature;
      (groups[key] = groups[key] || { page: page, base: base, size: sizes[String(item.id)], items: [] }).items.push(item);
    });
    var covered = {};
    function cover(item) {
      covered[String(item.id)] = true;
      ensureArray(item.childrenRefs).forEach(function (ref) { var child = byId[String(ref)]; if (child && !covered[String(child.id)]) { cover(child); } });
    }
    Object.keys(groups).map(function (key) { return groups[key]; }).filter(function (group) { return group.items.length >= REPEATED_BLOCK_MIN; })
      .sort(function (a, b) { return b.size - a.size; }).forEach(function (group) {
        var fresh = group.items.filter(function (item) { return !covered[String(item.id)]; });
        if (fresh.length < REPEATED_BLOCK_MIN) { return; }
        fresh.forEach(cover);
        var names = fresh.map(function (item) { return item.name; });
        warnings.push({
          code: "repeated_static_block",
          message: "Page " + (pageNames[String(group.page)] || group.page) + ": " + fresh.length + " static copies of the same block (" + namesSample(names) + ", " +
            group.size + " components each). " + REPEATED_DATA_ADVICE,
          path: "/formulaire/" + indexOf[String(fresh[0].id)],
          count: fresh.length,
          names: names.slice(0, 60)
        });
      });
    // near-identical flows: the same steps, ids or names that differ only by a number at the end
    var flowGroups = {};
    ensureArray(form.flows).forEach(function (flow, index) {
      if (!flow) { return; }
      var base = numberedBase(flow.id) || numberedBase(flow.name);
      if (base == null) { return; }
      var steps = ensureArray(flow.elements).map(function (element) { return element && element.type; }).join(">");
      var key = base + "|" + steps;
      (flowGroups[key] = flowGroups[key] || { base: base, steps: ensureArray(flow.elements).length, flows: [] }).flows.push({ flow: flow, index: index });
    });
    Object.keys(flowGroups).map(function (key) { return flowGroups[key]; }).filter(function (group) { return group.flows.length >= REPEATED_BLOCK_MIN; }).forEach(function (group) {
      var ids = group.flows.map(function (entry) { return String(entry.flow.id); });
      warnings.push({
        code: "repeated_flow",
        message: group.flows.length + " near-identical flows (" + namesSample(ids) + ", " + group.steps + " step" + (group.steps === 1 ? "" : "s") + " each): " +
          "one flow per copy of a block. " + REPEATED_DATA_ADVICE,
        path: "/flows/" + group.flows[0].index,
        count: group.flows.length,
        names: ids.slice(0, 60)
      });
    });
    // heavy pages: every component shown on the page, nested ones included
    var perPage = {};
    formulaire.forEach(function (item) {
      if (!item || !item.config) { return; }
      var page = String(rootPageOf(byId, item));
      perPage[page] = (perPage[page] || 0) + 1;
    });
    pages.forEach(function (page, index) {
      var count = page ? perPage[String(page.pageTechName)] || 0 : 0;
      if (count <= HEAVY_PAGE_COMPONENTS) { return; }
      warnings.push({
        code: "heavy_page",
        message: "Page " + (page.name || page.pageTechName) + " holds more than " + (Math.floor(count / 50) * 50) + " components (over " + HEAVY_PAGE_COMPONENTS +
          "): No Code Studio needs seconds to open it and the application renders it slowly. Split it into pages, and show repeated data from a table " +
          "(a card list or a grid) instead of static copies.",
        path: "/pages/" + index,
        count: count
      });
    });
    optionalFilterWarnings(form, byId, indexOf, pageNames).forEach(function (warning) { warnings.push(warning); });
    clickWarnings(form, byId, indexOf).forEach(function (warning) { warnings.push(warning); });
    return warnings;
  }

  // ---- a list that opens empty behind its own filters (usage feedback 10/12) -----------------------------------------
  // Since C8Oforms contract v107 a filter condition says what it does while the field it reads is empty: ifEmpty "none"
  // reads no row (the default of an equality on a field: the row of a key, of a request), its absence leaves the
  // condition out. A list created with two choice filters written without ifEmpty opened empty on a table holding rows,
  // and stayed so until both choices were made. A data view whose condition "none" reads an input of its own page that
  // the user may leave empty (enabled, not required: a choice or a text of a search bar) is told so, with the way to
  // write the condition again. A required input, a disabled or computed field, a field of another page and the selected
  // row of another view are keys: nothing is said of them.
  var FILTER_INPUT_TYPES = { text: 1, textarea: 1, select: 1, radio: 1, radio_group: 1, checkbox: 1, checkbox_group: 1, datetime: 1, time: 1, slider: 1,
    rating: 1, barcode: 1 };
  var FIELD_REFERENCE = /^\$\$START(\d+)(\{[\s\S]*\})END\1\$\$$/;
  function optionalFilterWarnings(form, byId, indexOf, pageNames) {
    var warnings = [];
    // the component a condition value reads whole (a reference to a column of a selected row has a longer path)
    function fieldRead(condition) {
      var match = FIELD_REFERENCE.exec(trimmed(condition && condition.val2 && condition.val2.str));
      if (!match) { return null; }
      var target = byId[match[1]];
      var path = "";
      try { path = trimmed(JSON.parse(match[2]).c8opath); } catch (_unreadable) { return null; }
      return target && path.indexOf(".") < 0 ? target : null;
    }
    function conditionsOf(filter, depth, out) {
      if (!filter || typeof filter !== "object" || depth > 6) { return out; }
      ensureArray(filter.conds).forEach(function (condition) { if (condition && condition.ifEmpty === "none") { out.push(condition); } });
      ensureArray(filter.groups).forEach(function (group) { conditionsOf(group, depth + 1, out); });
      return out;
    }
    ensureArray(form.formulaire).forEach(function (item) {
      if (!item || item.id == null) { return; }
      var page = rootPageOf(byId, item);
      var columns = [];
      var fields = [];
      [item.sources, item.sourcesMarkers].forEach(function (sources) {
        if (!sources || typeof sources !== "object") { return; }
        Object.keys(sources).forEach(function (key) {
          var vars = sources[key] && sources[key].vars;
          if (!vars || typeof vars !== "object") { return; }
          Object.keys(vars).forEach(function (name) {
            var filter = vars[name];
            if (!filter || typeof filter !== "object" || (filter.type !== "filter" && !Array.isArray(filter.conds))) { return; }
            conditionsOf(filter, 0, []).forEach(function (condition) {
              var target = fieldRead(condition);
              if (!target || target === item || !FILTER_INPUT_TYPES[target.type]) { return; }
              var config = target.config || {};
              if (config.disabled === true || config.required === true || String(rootPageOf(byId, target)) !== String(page)) { return; }
              var column = trimmed(condition.val1 && condition.val1.name);
              if (columns.indexOf(column) < 0) { columns.push(column); }
              if (fields.indexOf(target.name) < 0) { fields.push(target.name); }
            });
          });
        });
      });
      if (!fields.length) { return; }
      warnings.push({
        code: "filter_none_on_optional_input",
        message: item.name + " (" + item.type + ", page " + (pageNames[String(page)] || page) + ") reads no row while " + fields.join(" or ") + " is empty: its filter on " +
          columns.join(", ") + " is written ifEmpty \"none\", and " + (fields.length > 1 ? "these inputs of the same page are" : "this input of the same page is") +
          " not required. A list that shows every row until the user filters it needs ifEmpty: \"ignore\" on " + (fields.length > 1 ? "these conditions" : "this condition") +
          ": write its source again (update_field with patch.source, the condition as { column, operator, value: { field }, ifEmpty: \"ignore\" }). " +
          "Keep \"none\" where no row must show before a value is chosen.",
        path: "/formulaire/" + indexOf[String(item.id)],
        fields: fields,
        columns: columns
      });
    });
    return warnings;
  }
  // ---- values of flows and texts (measured in the viewer of C8Oforms 2.4, contract v122, 11/12) ---------------------
  // An agent wrote flows blind for several turns: <img src="{{ ... }}"> (a {{ }} is not read inside a tag), a formula
  // step placed before the submit it read (each run of a flow empties the values of its steps first, and a formula step
  // is computed once, when the flow reaches it), a save of { value: "{{ actions.x }}" } (saved with its braces). In
  // JavaScript actions.<step> is the entry { name, type, value }; in a {{ }} text it is the value itself.
  var FLOW_VALUE_RECIPES = "recipes: flow-values.md of the No Code skill";
  var TAG_WITH_PLACEHOLDER = /<[^<>]*\{\{([^{}]*)\}\}[^<>]*>/g;
  var ACTION_READ = /\bactions\s*(?:\.\s*([A-Za-z_$][\w$]*)|\[\s*(["'])([^"'\]]+)\2\s*\])/g;
  var ENTRY_COMPARED = /\bactions\s*\.\s*([A-Za-z_$][\w$]*)\s*(===?|!==?|<=?|>=?)\s*([^=\s][^\s)]*)?/g;
  var TEXT_STEP_VALUE = /\{\{\s*actions\s*\.\s*([A-Za-z_$][\w$]*)\s*\.\s*value\b[^{}]*\}\}/g;
  function scriptOf(element) {
    var self = element && element.sources && element.sources.self;
    var value = self && self.vars && self.vars.selfVar;
    return value && value.type === "ts" && value.str != null ? String(value.str) : "";
  }
  function flowValueWarnings(form) {
    var warnings = [];
    if (!form || typeof form !== "object") { return warnings; }
    var flows = ensureArray(form.flows);
    // the steps a flow runs, named: a name told twice is not one value
    var stepsByName = {};
    var stepById = {};
    flows.forEach(function (flow, f) {
      ensureArray(flow && flow.elements).forEach(function (element, e) {
        if (!element || element.id == null) { return; }
        var entry = { element: element, flow: flow, flowIndex: f, index: e };
        stepById[String(element.id)] = entry;
        if ((element.type === "submit" || element.type === "business_logic") && trimmed(element.name).length) {
          (stepsByName[trimmed(element.name)] = stepsByName[trimmed(element.name)] || []).push(entry);
        }
      });
    });
    function flowLabel(flow) { return trimmed(flow && (flow.name || flow.id)); }
    function readsOf(text) {
      var found = [];
      var match;
      ACTION_READ.lastIndex = 0;
      while ((match = ACTION_READ.exec(text))) {
        var name = match[1] || match[3];
        if (text.charAt(ACTION_READ.lastIndex) === "(" || /^\s*\(/.test(text.slice(ACTION_READ.lastIndex))) { continue; }
        if (found.indexOf(name) < 0) { found.push(name); }
      }
      var reference = /\$\$START(\d+)\{/g;
      while ((match = reference.exec(text))) {
        var step = stepById[match[1]];
        if (step && trimmed(step.element.name).length && found.indexOf(trimmed(step.element.name)) < 0) { found.push(trimmed(step.element.name)); }
      }
      return found;
    }
    function insideLoop(element, flow) {
      var byId = {};
      ensureArray(flow.elements).forEach(function (item) { if (item && item.id != null) { byId[String(item.id)] = item; } });
      var parent = element.parentRef == null ? null : byId[String(element.parentRef)];
      for (var depth = 0; parent && depth < 20; depth++) {
        if (parent.type === "for_loop") { return true; }
        parent = parent.parentRef == null ? null : byId[String(parent.parentRef)];
      }
      return false;
    }
    // Tester feedback 2026-12-14-2 M1: the order in which a flow runs its steps: the steps without a block in the order of
    // the flow, each block followed by its steps (then, else, the cases of a switch, the steps of a loop) in the order of
    // their block. The flat list of the flow is not that order when a step was added into a block (it was put right after
    // the block): a step of an if/else branch placed before the formula that reads it was told read before it runs.
    var REF_KEYS = ["childrenRefs", "childrenRefsElse"];
    function runOrder(flow) {
      var elements = ensureArray(flow && flow.elements);
      var byId = {};
      elements.forEach(function (element) { if (element && element.id != null) { byId[String(element.id)] = element; } });
      var rank = {};
      var next = 0;
      function walk(element, depth) {
        if (!element || element.id == null || rank.hasOwnProperty(String(element.id)) || depth > 50) { return; }
        rank[String(element.id)] = next++;
        REF_KEYS.concat(Object.keys(element).filter(function (key) { return REF_KEYS.indexOf(key) < 0 && /Refs/.test(key) && Array.isArray(element[key]); })).forEach(function (key) {
          ensureArray(element[key]).forEach(function (ref) { walk(byId[String(ref && typeof ref === "object" ? ref.id : ref)], depth + 1); });
        });
      }
      elements.forEach(function (element) {
        if (element && (element.parentRef == null || !byId[String(element.parentRef)])) { walk(element, 0); }
      });
      // a step no block lists keeps its place after the others
      elements.forEach(function (element) { if (element && element.id != null && !rank.hasOwnProperty(String(element.id))) { rank[String(element.id)] = next++; } });
      return rank;
    }
    // 1. a step read in its own flow before it runs
    flows.forEach(function (flow, f) {
      if (!flow || flow.id === "formulas") { return; }
      var rank = runOrder(flow);
      ensureArray(flow.elements).forEach(function (element, e) {
        var text = scriptOf(element);
        if (!text.length || insideLoop(element, flow) || element.id == null) { return; }
        readsOf(text).forEach(function (name) {
          var named = (stepsByName[name] || []).filter(function (step) { return step.flowIndex === f; });
          if (named.length !== 1 || rank[String(named[0].element.id)] <= rank[String(element.id)]) { return; }
          var reader = element.type === "business_logic" ? "the formula step " + trimmed(element.name) : "a step " + element.type;
          warnings.push({
            code: "step_read_before_it_runs",
            message: "Flow " + flowLabel(flow) + ": " + reader + " reads actions." + name + " before the step " + name + " runs (it comes later in the flow). " +
              "Each run of a flow empties the values of its steps first, and a step is computed once, when the flow reaches it: it reads \"\" there and " +
              "is not computed again. Read it in a step placed after " + name + ", or in a formula of the formulas flow (computed again each time " +
              name + " answers); " + FLOW_VALUE_RECIPES + ".",
            path: "/flows/" + f + "/elements/" + e
          });
        });
      });
    });
    // 2. the entry of a step compared in JavaScript, or its value path written in a text
    flows.forEach(function (flow, f) {
      ensureArray(flow && flow.elements).forEach(function (element, e) {
        var text = scriptOf(element);
        if (!text.length) { return; }
        var told = {};
        var match;
        ENTRY_COMPARED.lastIndex = 0;
        while ((match = ENTRY_COMPARED.exec(text))) {
          var name = match[1];
          var other = trimmed(match[3]);
          if (!stepsByName[name] || told[name] || /^(null|undefined)\b/.test(other)) { continue; }
          told[name] = true;
          warnings.push({
            code: "step_value_path",
            message: "Flow " + flowLabel(flow) + ": actions." + name + " is compared as is. In JavaScript actions." + name + " is the entry of the step, " +
              "{ name, type, value }: compare actions." + name + ".value" + (stepsByName[name][0].element.type === "submit" ? " (a call to a server: actions." + name + ".value.document.object.<key>)" : "") + ". " +
              "In a {{ }} text, actions." + name + " is the value itself; " + FLOW_VALUE_RECIPES + ".",
            path: "/flows/" + f + "/elements/" + e
          });
        }
        var direct = /\bactions\s*\.\s*([A-Za-z_$][\w$]*)\s*\.\s*document\b/g;
        while ((match = direct.exec(text))) {
          var stepName = match[1];
          var steps = stepsByName[stepName] || [];
          if (!steps.length || steps[0].element.type !== "submit" || told[stepName]) { continue; }
          told[stepName] = true;
          warnings.push({
            code: "step_value_path",
            message: "Flow " + flowLabel(flow) + ": actions." + stepName + ".document is undefined in JavaScript: the answer of the step is under " +
              "actions." + stepName + ".value.document (actions." + stepName + ".document.<...> is the path of a {{ }} text); " + FLOW_VALUE_RECIPES + ".",
            path: "/flows/" + f + "/elements/" + e
          });
        }
      });
    });
    // 3. one name, several steps: the texts and the formulas follow one of them (measured: the second flow's call left
    // {{ actions.<name> }} as the first one set it)
    var readNames = {};
    flows.forEach(function (flow) {
      ensureArray(flow && flow.elements).forEach(function (element) { readsOf(scriptOf(element)).forEach(function (name) { readNames[name] = true; }); });
    });
    ensureArray(form.formulaire).forEach(function (item) {
      var html = item && item.config && typeof item.config.html === "string" ? item.config.html : "";
      var match;
      var placeholder = /\{\{\s*actions\s*\.\s*([A-Za-z_$][\w$]*)/g;
      while ((match = placeholder.exec(html))) { readNames[match[1]] = true; }
      readsOf(html).forEach(function (name) { readNames[name] = true; });
    });
    Object.keys(stepsByName).forEach(function (name) {
      var steps = stepsByName[name];
      // a name nothing reads is harmless (the templates of No Code Studio give the saves of several flows one name)
      if (steps.length < 2 || !readNames[name]) { return; }
      warnings.push({
        code: "step_name_reused",
        message: steps.length + " steps are named " + name + " (flows " + steps.map(function (step) { return flowLabel(step.flow); }).join(", ") + "): they are " +
          "not one value, and what reads actions." + name + " follows one of them only. Give each step a name used once in the application; " + FLOW_VALUE_RECIPES + ".",
        path: "/flows/" + steps[1].flowIndex + "/elements/" + steps[1].index
      });
    });
    // 4. the texts: a {{ }} inside a tag, and the value path of a submit
    ensureArray(form.formulaire).forEach(function (item, index) {
      var html = item && item.config && typeof item.config.html === "string" ? item.config.html : "";
      if (!html.length) { return; }
      var label = trimmed(item.name) || String(item.id);
      var match;
      TAG_WITH_PLACEHOLDER.lastIndex = 0;
      var tags = [];
      while ((match = TAG_WITH_PLACEHOLDER.exec(html))) {
        if (/^<!--/.test(match[0])) { continue; }
        tags.push(match[0].length > 80 ? match[0].slice(0, 77) + "..." : match[0]);
      }
      if (tags.length) {
        warnings.push({
          code: "placeholder_in_attribute",
          message: "The text of " + label + " puts {{ }} inside an HTML tag (" + tags.slice(0, 2).join(", ") + "): the viewer does not read it there, " +
            "the braces stay in the address. Make a formula of the formulas flow return the whole tag, its address escaped with api.escape(...), " +
            "and show it with {{ actions.<formula> }}; " + FLOW_VALUE_RECIPES + ".",
          path: "/formulaire/" + index
        });
      }
      TEXT_STEP_VALUE.lastIndex = 0;
      var paths = [];
      while ((match = TEXT_STEP_VALUE.exec(html))) {
        var steps = stepsByName[match[1]] || [];
        if (steps.length && steps[0].element.type === "submit" && paths.indexOf(match[1]) < 0) { paths.push(match[1]); }
      }
      if (paths.length) {
        warnings.push({
          code: "step_value_path",
          message: "The text of " + label + " reads {{ actions." + paths[0] + ".value... }}, which shows nothing: in a {{ }} text actions." + paths[0] +
            " is already the value of the step, {{ actions." + paths[0] + ".document.object.<key> }} for a call to a server; " + FLOW_VALUE_RECIPES + ".",
          path: "/formulaire/" + index
        });
      }
    });
    // 5. a save of { value: "{{ ... }}" }: written with its braces
    flows.forEach(function (flow, f) {
      ensureArray(flow && flow.elements).forEach(function (element, e) {
        var actions = element && element.type === "submit" && element.actions && typeof element.actions === "object" ? element.actions : {};
        Object.keys(actions).forEach(function (key) {
          var vars = actions[key] && actions[key].vars;
          if (!vars) { return; }
          var columns = [];
          ensureArray(vars.forms_freeVars).forEach(function (entry) {
            if (entry && typeof entry.str === "string" && /\{\{[^{}]*\}\}/.test(entry.str)) { columns.push(trimmed(entry.name)); }
          });
          if (!columns.length) { return; }
          warnings.push({
            code: "placeholder_saved_as_text",
            message: "Flow " + flowLabel(flow) + ": the save " + trimmed(element.name) + " writes {{ }} into " + columns.join(", ") + " as text, braces included " +
              "(a number or date column refuses the row and stops the flow). Save the formula or the step itself: { formula: \"<name>\" }, " +
              "{ formula: \"<name>\", path: \"<key>\" } or { step: \"<name>\", path: \"document.object.<key>\" }; " + FLOW_VALUE_RECIPES + ".",
            path: "/flows/" + f + "/elements/" + e
          });
        });
      });
    });
    return warnings;
  }
  C8O.nocodeForms.flowValueWarnings = flowValueWarnings;

  // A step read in the code of a flow, written as No Code Studio writes it (test-nocode, C8Oforms 2.4.0-beta23, 11/12):
  // its formula editor saves actions.<x>.<rest> as a reference { c8opath: "<x>.<rest>", pathPrefix: "actions" }, which
  // the viewer reads as the VALUE of x then <rest>. Code saved raw as actions.<x>.value worked until the user opened the
  // step in the editor: it became value.value, empty, and a cached row was never found again. The tools now save
  // actions.<x>.value[.<path>] of a step or a formula of the form as that reference ("" for the value itself), so that
  // opening it in No Code Studio changes nothing; the minimal references of saveTo.values { formula | step } take the
  // same shape. A name two steps share is left as written (step_name_reused).
  var RAW_STEP_VALUE = /\bactions\s*\.\s*([A-Za-z_$][\w$]*)\s*\.\s*value\b((?:\s*\.\s*[A-Za-z_$][\w$]*)*)/g;
  var MINIMAL_REFERENCE = /\$\$START(\d+)\{"c8otype":"path","c8opath":"([^"\\]*)"\}END\1\$\$/g;
  function studioActionReference(step, path) {
    var id = String(step.id);
    var numeric = /^\d+$/.test(id) ? Number(id) : id;
    return "$$START" + id + JSON.stringify({ c8otype: "path", c8opath: path.length ? trimmed(step.name) + "." + path : "", c8oPrettyPath: null,
      c8obuiltin: "false", id: numeric, pathPrefix: "actions", nested: null, name: trimmed(step.name) }) + "END" + id + "$$";
  }
  function writeStudioActionReferences(form) {
    if (!form || typeof form !== "object") { return 0; }
    var byName = {};
    var byId = {};
    ensureArray(form.flows).forEach(function (flow) {
      ensureArray(flow && flow.elements).forEach(function (element) {
        if (!element || element.id == null || (element.type !== "submit" && element.type !== "business_logic") || !trimmed(element.name).length) { return; }
        (byName[trimmed(element.name)] = byName[trimmed(element.name)] || []).push(element);
        byId[String(element.id)] = element;
      });
    });
    var written = 0;
    function rewriteCode(text) {
      return text.replace(RAW_STEP_VALUE, function (all, name, rest, offset, whole) {
        var steps = byName[name] || [];
        if (steps.length !== 1) { return all; }
        var segments = rest.replace(/\s+/g, "").split(".").filter(function (part) { return part.length; });
        var tail = "";
        // a method called on the value (.toString(), .map(...)) stays code after the reference
        if (segments.length && /^\s*\(/.test(whole.slice(offset + all.length))) { tail = "." + segments.pop(); }
        written++;
        return studioActionReference(steps[0], segments.join(".")) + tail;
      });
    }
    ensureArray(form.flows).forEach(function (flow) {
      ensureArray(flow && flow.elements).forEach(function (element) {
        var self = element && element.sources && element.sources.self;
        var value = self && self.vars && self.vars.selfVar;
        if (value && value.type === "ts" && typeof value.str === "string" && RAW_STEP_VALUE.test(value.str)) {
          RAW_STEP_VALUE.lastIndex = 0;
          value.str = rewriteCode(value.str);
        }
        RAW_STEP_VALUE.lastIndex = 0;
        var actions = element && element.type === "submit" && element.actions && typeof element.actions === "object" ? element.actions : {};
        Object.keys(actions).forEach(function (key) {
          ensureArray(actions[key] && actions[key].vars && actions[key].vars.forms_freeVars).forEach(function (entry) {
            if (!entry || typeof entry.str !== "string") { return; }
            entry.str = entry.str.replace(MINIMAL_REFERENCE, function (all, id, path) {
              var step = byId[id];
              if (!step || (byName[trimmed(step.name)] || []).length !== 1 || !/^(value(\.|$)|$)/.test(path)) { return all; }
              written++;
              return studioActionReference(step, path.replace(/^value\.?/, ""));
            });
          });
        });
      });
    });
    return written;
  }
  C8O.nocodeForms.writeStudioActionReferences = writeStudioActionReferences;
  C8O.nocodeForms.structureWarnings = structureWarnings;
  C8O.nocodeForms.REPEATED_BLOCK_MIN = REPEATED_BLOCK_MIN;
  C8O.nocodeForms.HEAVY_PAGE_COMPONENTS = HEAVY_PAGE_COMPONENTS;
  // The structure warnings added to a validation of C8Oforms ({ validation } of validate, or the validation itself).
  // text_value_looks_like_code (C8Oforms 2.4.0-beta26, contract v125): a value of a set_value, a switch or a case written as
  // an expression without {{ }} is read as its words. The warning says how to write it (value: "{{ … }}", or expression:
  // when no {{ }} reads it, contract v127); a step already saved is corrected with update_flow_element, written here with
  // its flow and step: patch { value } or { expression } (expandStepPatches), a case its config.values as stored. No way
  // when the warning names no write the tools can make (an expression for the value of a case).
  var TEXT_VALUE_AS_VALUE = /To read the data, write value: "\{\{ ([\s\S]*?) \}\}"/;
  var TEXT_VALUE_AS_EXPRESSION = /To read the data, write expression: ("(?:[^"\\]|\\.)*")/;
  function explainTextValues(validation, form) {
    ensureArray(validation && validation.warnings).forEach(function (warning) {
      if (!warning || warning.code !== "text_value_looks_like_code" || warning.way != null) { return; }
      var at = /^\/flows\/(\d+)\/elements\/(\d+)\/(sources\/self\/vars\/selfVar|config\/values\/(\d+))$/.exec(String(warning.path || ""));
      var flow = at ? ensureArray(form && form.flows)[Number(at[1])] : null;
      var step = flow ? ensureArray(flow.elements)[Number(at[2])] : null;
      if (!flow || !step || step.id == null) { return; }
      var asValue = TEXT_VALUE_AS_VALUE.exec(String(warning.message || ""));
      var asExpression = asValue ? null : TEXT_VALUE_AS_EXPRESSION.exec(String(warning.message || ""));
      var patch = null;
      if (at[4] == null) {
        if (asValue) { patch = { value: "{{ " + asValue[1] + " }}" }; }
        else if (asExpression) { try { patch = { expression: JSON.parse(asExpression[1]) }; } catch (_unreadExpression) { patch = null; } }
      } else if (asValue && step.config && Array.isArray(step.config.values)) {
        var values = step.config.values.slice(0);
        values[Number(at[4])] = "{{ " + asValue[1] + " }}";
        patch = { config: { values: values } };
      }
      if (!patch) { return; }
      warning.way = "In the saved application: nocode-form-edit { operations: [{ action: \"update_flow_element\", flowId: " + JSON.stringify(String(flow.id)) +
        ", elementId: " + JSON.stringify(String(step.id)) + ", patch: " + JSON.stringify(patch) + " }] }.";
    });
    return validation;
  }
  function withStructureWarnings(result, form) {
    var validation = result && result.validation ? result.validation : result;
    if (!validation || typeof validation !== "object" || !Array.isArray(validation.warnings)) { return result; }
    explainTextValues(validation, form);
    var found;
    try { found = structureWarnings(form); } catch (_noStructureCheck) { found = []; }
    try { found = found.concat(flowValueWarnings(form)); } catch (_noFlowValueCheck) {}
    if (found.length) {
      validation.warnings = validation.warnings.concat(found);
      validation.warningCount = validation.warnings.length;
    }
    return result;
  }

  function formBindingCount(form, options) {
    return formsRun("bindings", { form: form }, options).count;
  }

  // The agent guidance of the contract, the same whatever the C8Oforms: how to write an application with the tools,
  // creation and editing lifecycles, design rules, the tool of the edits. forms: the contract of the C8Oforms of the
  // server (NoCode_Contract), for the constants the guidance quotes and the edit operations it lists.
  // What the step « Call an HTTP API » leaves in actions.<step>.value (lib_HttpAction 1.0, read on a server and in the
  // code of C8Oforms: APIV2_Execute_Sequences answers the document of the sequence, the viewer keeps it as it is).
  // Seen on an 8.5 engine with lib_HttpAction 1.0.0 against a local API (11/12): a JSON object, a JSON array, a text, a 404
  // with a JSON body, a 500 with a text, a closed port.
  var HTTP_CALL_RESULT = "actions.<step name>.value.document holds the answer: a JSON object under object (a JSON array under array), read as value.document.object.<key>; an answer that is not JSON as its text under HttpInfo.puredata, without object; the status under HttpInfo.status.attr.code, a text (\"200\", \"404\"). An HTTP error status (404, 500) does not stop the flow, and its JSON body comes under object like any other: test HttpInfo.status.attr.code before using the answer. A server that cannot be reached stops the flow with a message of the viewer.";
  // The call of a web service, named where an agent looks for it. The contract of C8Oforms (v124) does not name the step:
  // its quick reference and flowAuthoring.steps send the actions of a submit to backendActions, whose catalog lists the
  // e-mail and the no-code database only. Asked to call a web service, an agent read that catalog and told the user that no
  // form can call one, and filed it as a missing capability (test-nocode, 11/12). The MCP names the step in the flows line
  // of the quick reference, flowAuthoring.steps.webService, flowAuthoring.webServiceExample, the catalog of backendActions
  // and the index of the sections, and says whether this server has the library, read at each call (webServiceStep).
  var HTTP_LIBRARY = "lib_HttpAction";
  var HTTP_CALL_SEQUENCE = "forms_HttpCall";
  var HTTP_CALL_ACTION = HTTP_LIBRARY + "." + HTTP_CALL_SEQUENCE;
  var WEB_SERVICE_FLOWS = "a web service (an HTTP API): submit with actions " + HTTP_CALL_ACTION + ", when that library is installed (flowAuthoring.steps.webService)";
  var WEB_SERVICE_STEP = {
    rule: "A flow calls a web service (an HTTP API, a URL that answers JSON or text) with a submit step whose action is " + HTTP_CALL_ACTION +
      " (« Appeler une API HTTP » in No Code Studio), when the library " + HTTP_LIBRARY + " is installed on the server: the server makes the call and the next steps read its answer. " +
      "Never tell the user that a form cannot call a web service: when the library is missing, say that it is missing on this server.",
    step: { type: "submit", name: "lookup", actions: { "lib_HttpAction.forms_HttpCall": { vars: { forms_http_url: "https://api.example.com/items?key=$$STARTkey{\"c8otype\":\"path\",\"c8opath\":\"\"}ENDkey$$" } } } },
    read: "actions.lookup.value.document.object.<key> in JavaScript, {{ actions.lookup.document.object.<key> }} in a text; the status under HttpInfo.status.attr.code (\"200\", \"404\").",
    more: "generationQuality.data.serverCalls.httpCall: the variables, the answer, the limits. flowAuthoring.webService: a table read first, else the service called and its answer kept."
  };
  var WEB_SERVICE_EXAMPLE = {
    about: "A button looks in a table first, else calls the service and keeps its answer as a row. known: a hidden list of the table filtered on the field key, read again after the save.",
    flow: { id: "find", name: "Find", elements: [
      { type: "refresh_grid", targetGrid: "known", waitRows: true },
      { type: "if_else", condition: { expression: "api.rows('known').length == 0" }, then: [
        { type: "submit", name: "lookup", actions: { "lib_HttpAction.forms_HttpCall": { vars: { forms_http_url: "https://api.example.com/items?key=$$STARTkey{\"c8otype\":\"path\",\"c8opath\":\"\"}ENDkey$$" } } } },
        { type: "submit", name: "keep", saveTo: { table: 123, values: { Key: "key", Title: { step: "lookup", path: "document.object.title" } } } }] }] }
  };
  var WEB_SERVICE_CATALOG = { purpose: "Call a web service (an HTTP API) from the server.", displayName: "Call an HTTP API.", how: "flowAuthoring.steps.webService" };
  var WEB_SERVICE_STATES = {
    installed: HTTP_LIBRARY + " is installed on this server: the step runs here.",
    missing: HTTP_LIBRARY + " is not installed on this server: the step cannot run here. Tell the user that an administrator installs it; the rest of the flow can be built.",
    unknown: "Whether " + HTTP_LIBRARY + " is installed could not be read: No Code Studio lists « Appeler une API HTTP » among the actions of a submit step when it is."
  };
  // What the index of the sections adds to the purpose C8Oforms gives a section.
  var WEB_SERVICE_PURPOSES = { flowAuthoring: ", a web service call in .steps", backendActions: ", an HTTP API call" };
  var RESET_NAMED_FIELDS = " (targetField: one component and what it holds; some fields of a page: one step each, or the page with except)";
  // what the version of the guidance weighs of it (guidanceVersion): the texts, never whether this server has the library
  var WEB_SERVICE_GUIDANCE = [WEB_SERVICE_STEP, WEB_SERVICE_EXAMPLE, WEB_SERVICE_CATALOG, WEB_SERVICE_STATES, WEB_SERVICE_PURPOSES];
  // update_flow completes or changes a flow that exists: the operation of every C8Oforms that has flows, which its
  // lists of operations (editOperations, the edit line of the quick reference) did not name until one of them does. An
  // agent that did not know it removed the flow a user had made and added its own (usage feedback 11/12).
  var UPDATE_FLOW_OPERATION = {
    action: "update_flow", requiredOneOf: ["flowId", "flowName"], required: ["patch"],
    note: "Completes a flow the form has, one the user made in No Code Studio included: never add_flow with its id (duplicate_flow_id), never remove it to add another one. patch merges name, triggers (the whole list, as flowAuthoring.triggers) and elements (the whole list: reduced steps on a flow without steps, or with its steps removed earlier in the same call, or with replace: true at the root of the operation, which removes its steps and adds these in one save; steps as saved, with id and config, replace them as given, replace: true or not; never both shapes in one list; else add_flow_element, update_flow_element, remove_flow_element).",
    example: { action: "update_flow", flowId: "flow_1797000000000", patch: { triggers: [{ on: "page_enter", page: "Details" }], elements: [{ type: "toast", message: "Loaded", color: "success" }] } }
  };
  function listsUpdateFlow(operations) {
    return ensureArray(operations).some(function (operation) { return operation && operation.action === "update_flow"; });
  }
  function guidanceSections(forms) {
    // what the served contract of C8Oforms offers: the text styles of the theme and the warnings of the styles written by
    // hand (contract v99, C8Oforms 2.4), the styles of the product (v95), the header a page draws (v94)
    var rendering = forms && forms.sections && forms.sections.styleRendering ? forms.sections.styleRendering : null;
    var textStyles = !!(rendering && rendering.textStyles);
    var productStyles = !!(rendering && rendering.productStyles);
    var drawnHeader = !!(forms && forms.quickReference && /eyebrow/.test(String(forms.quickReference.page || "")));
    return {
      format: "reduced-authoring-json",
      intent: "Generate this reduced JSON. The MCP tool compiles it to full C8Oforms JSON, validates it, and persists through C8Oforms APIs.",
      creationLifecycle: {
        baserow: "Supply the real discovered table path/id, columns, filters and action variables; omit form_id/source_id/source_owner. nocode-form-create compiles, saves, reads the assigned id, binds identities, saves again and verifies. Only form/source identity fields are managed: table selection, data mappings, ACLs and business data are not changed.",
        compile: "bindingFinalization.status=pending_creation and baserow_identity_pending_creation are expected, nonblocking before create. Do not stop or fabricate ids.",
        complete: "saved=true and bindingFinalization.status=ready mean saved identities were verified, not that the business flow was executed or Baserow permissions tested.",
        recovery: "If saved=true with status=partial and bindingFinalization.status=pending, the form already exists. Follow bindingFinalization.recovery: nocode-form-edit with [{action:'finalize_baserow_bindings'}] on the returned id. Do not call create again. This idempotent operation is restricted to the authenticated creator and does not change a different source owner's account."
      },
      editingLifecycle: {
        find: "A form named without its id: nocode-form-list { name } (part of the name, no case nor accents) gives the id of each form of the user that matches, theirs and those shared with them, as the No Code Studio home lists them; read it with nocode-form-get. Its total answers how many forms or applications the user has. It never writes.",
        baserow: "New or changed bindings receive the existing form id and actual component id in the edit save. New bindings use the authenticated caller; existing binding owners are preserved. Unchanged legacy bindings are not rewritten.",
        concurrency: "Existing-form writes are conditional on the revision read. A conflict requires a fresh read and reconsideration of the edit, never a blind retry or a new create. This requires C8Oforms APIV2_updateFormulaireDocument with form_write_guard.js support.",
        navigation: "add_page inherits the adjacent page navigation unless navigationMode is explicit. custom disables automatic tabs and buttons; author entry/return flows."
      },
      generationQuality: {
        labels: {
          rule: "Every visible question needs a domain-appropriate label or rich description. name is technical and defaultFrom supplies the answer, not the question. Resolve prototype_question_label warnings before delivery.",
          mapping: "A question label is always rich, as the editor writes it: personalized:true, config.html <p>escaped label</p>. description or config.html gives its HTML instead (not help text); text outside a block goes in a <p>. Saves convert plain labels."
        },
        navigation: {
          custom: "Disables automatic tabs and page buttons. Create native button fields linked to named flows containing push_page. Every page needs a reachable entry and a return path.",
          targetPage: "Use the unique page name in reduced flow targetPage; compilation resolves it to the generated pageTechName. Saved documents use pageTechName. Special targets: __c8o_back, __c8o_next, __c8o_previous.",
          example: { button: { type: "button", name: "open_requests", label: "My requests", icon: "list", flow: "open_requests" }, flow: { id: "open_requests", name: "Open my requests", elements: [{ type: "push_page", targetPage: "My requests" }] } }
        },
        styles: {
          rule: "Native spacing and grouping are a required design pass for generated applications, not an optional decoration. Assign every visible block a spacing role and write its actual style objects or deliberate parent-provided spacing. Use HTML for content, not duplicate container padding. Never overwrite styles on an existing component unless requested.",
          scopes: { boxStyle: "Outer component container: margin separates components, padding separates content from its border.", questionBoxStyle: "Question/header only, when that component has one.", componentBoxStyle: "Inner control only, when supported.", layoutChildrenStyle: "Child containers by default/first/last scope; not the layout container itself." },
          values: "CSS strings: lengths include units (px, rem, %, etc.) except 0. Margin/padding accept 1-4 values. Empty strings preserve Forms defaults. Explicit config overrides shorthand. Individual border properties can override border shorthand: avoid conflicting settings.",
          spacingScale: { close: "8px", normal: "16px", section: "24px", major: "32px" },
          cardExample: productStyles ? { style: "c8o:panel", boxStyle: { margin: "0 0 24px 0" } } : { boxStyle: { margin: "0 0 24px 0", padding: "16px", border: "1px solid #E2E8F0", borderRadius: "12px", backgroundColor: "#FFFFFF" } },
          recipes: {
            usage: "Copy/adapt these literal native objects; recipe names are documentation, not extra reduced JSON properties. Keep the user's existing theme and responsive root gutters. Zero or inherited spacing is intentional when it avoids double spacing." +
              (productStyles ? " A frame is a style of the product (config.style, styleRendering.productStyles): it follows the theme, its own margin stays in the box style; the same frame written by hand on several components is warned (repeated_box_style)." : ""),
            welcome: productStyles ? { style: "c8o:banner-light", boxStyle: { margin: "0 0 24px 0" } } : { boxStyle: { margin: "0 0 24px 0", padding: "24px", border: "1px solid #E2E8F0", borderRadius: "12px" } },
            section: productStyles ? { style: "c8o:section", boxStyle: { margin: "0 0 24px 0" } } : { boxStyle: { margin: "0 0 24px 0", padding: "16px", border: "1px solid #E2E8F0", borderRadius: "12px" } },
            fieldInsideSection: { boxStyle: { margin: "0 0 8px 0", padding: "0", border: "0", backgroundColor: "transparent" } },
            dataView: productStyles ? { style: "c8o:panel", boxStyle: { margin: "0 0 24px 0" } } : { boxStyle: { margin: "0 0 24px 0", padding: "16px", border: "1px solid #E2E8F0", borderRadius: "12px" } },
            actionGroup: { boxStyle: { margin: "16px 0 24px 0", padding: "0", border: "0", backgroundColor: "transparent" } },
            standaloneButton: { boxStyle: { margin: "8px 0 16px 0", padding: "0", border: "0", backgroundColor: "transparent" } },
            buttonInsideGroup: { boxStyle: { margin: "0", padding: "4px", border: "0", backgroundColor: "transparent" } }
          },
          roleDefaults: {
            rule: "In an application (navigationMode custom or tabs) the compiler gives every new component without a style of its own the spacing of its role; a linear questionnaire keeps the viewer card around each question. Author styles only to depart from these defaults; an explicit style object replaces the default of that scope.",
            roles: { field: "top-level input: flat, 16px below", text: "top-level description: flat, 16px below", dataView: textStyles ? "top-level grid/chart/map/gallery: the style of the product c8o:panel (or the default style of its type), 24px below" : "top-level grid/chart/map/gallery: white card, 16px padding", button: "top-level button: transparent wrapper", actions: "layout of buttons: transparent, children 4px apart", row: "layout of fields: flat, 12px gutters between columns and rows", section: textStyles ? "section: the style of the product c8o:section with a title, see componentAuthoring.section" : "section: white card with a title, see componentAuthoring.section" },
            values: forms.roleStyles,
            optOut: "Root styleDefaults:false, or add_field with styleDefaults:false, keeps the viewer cards."
          },
          mobile: "Root config.<device> sets the page container: horizontalMargin outside, padding inside, adding up on each side. New applications get horizontalMargin 32px desktop, 16px tablet, 0 on phones and padding 24px, 20px, 12px; a linear questionnaire keeps the wider creation margins (100/60/10px). See rootFields.config. Box styles are the same on every device: prefer the 8/12/16/24px values of the role defaults to larger ones, and columns that collapse to one on phones.",
          richText: textStyles ? "Label and description HTML takes the text styles of the theme as classes (styleRendering.textStyles): <h3 class=\"c8o-title\">, <p class=\"c8o-muted\">, <p class=\"c8o-eyebrow\"> above a <p class=\"c8o-figure\">, a word in <span class=\"c8o-badge c8o-tone-success\">, a message in <div class=\"c8o-note c8o-tone-warning\">. They follow the theme of the application. Never style=\"…\" for a size, a weight, a font or a spacing: it is warned (inline_style) and does not follow the theme; a color of its own and text-align stay possible. A class of your own is styled by a style sheet (styleSheets below), never by a <style> block in a description, which applies to every page. Never event attributes." :
            "Label and description HTML is rendered as written: inline style attributes (color, font-size, font-weight, text-align, margins) and the global Ionic utility classes work; font-family is overridden by the viewer font. The form document has no theme color nor dark mode: apply the design tokens explicitly. A class of your own in the HTML is styled by a style sheet (styleSheets below), never by a <style> block in a description, which applies to every page. Never event attributes.",
          styleSheets: "CSS for what box styles and named styles do not do (a class used in the HTML, :hover, @media), applied in this order: the shared sheets of the server (rootFields.sharedStyleSheets), the style sheet of the application (rootFields.styleSheet; set_root { styleSheet }), then the one of a page (pageFields.styleSheet; update_page { pageName, patch: { styleSheet } }). A page sheet is nested under the scope of its page: write its rules as inside the page, &.c8o-overlay for a modal itself. Never in the canvas of the editor: check them in the preview. Order, scope and what is removed: " +
            (forms && forms.sectionParts && forms.sectionParts.styleRendering ? "styleRendering.sheets." : "styleRendering."),
          boxStyles: "Only the keys of styleObjectFields are rendered; see styleRendering for the parts, the precedence (application, page, parent layoutChildrenStyle, component), the text color rules and the nesting of containers.",
          nesting: "One surface per logical group. Use boxStyle for outer margin/padding, questionBoxStyle only for the header and componentBoxStyle only for the inner control. Child boxStyle can override layoutChildrenStyle: do not double-pad or combine conflicting shorthand and per-side values. Preserve native input affordances.",
          review: "Review all visible blocks, including inputs, grids and action groups, not only the welcome card. Use a consistent spacing scale (for example 8/16/24px), verify mobile overflow and desktop density. Empty spacing alone is not an error.",
          actionGroups: "Put related buttons in a native layout: two columns on desktop/tablet, one on phones. Keep group spacing on the layout and avoid a separate full-width card per button. Do not group unrelated actions automatically.",
          buttonSurfaces: "Standalone buttons and action-only layouts use explicit boxStyle.backgroundColor=transparent and border=0 by default, not a white full-width card. Empty or omitted values may keep the white Forms default. Check parent layout and layoutChildrenStyle surfaces too. This is the wrapper only: preserve the clickable button's own backgroundColor/config.backgroundColor and readable text. Keep a surrounding content card only when semantically intended or requested.",
          acceptance: ["Check every page: introduction, section groups, inputs, data views and action groups, including nested children.", "Verify margin/padding/borders survived saved-form readback. Color/radius alone is not spacing; defaults or parent-provided spacing must be deliberate.", "Resolve partial_page_styling and ungrouped_adjacent_buttons warnings by reviewing the actual design, not by applying one card style everywhere.", "When browser access is authorized, check desktop/mobile gaps, field widths, button wrapping and overflow. Otherwise report visual verification pending."]
        },
        designTokens: {
          rule: textStyles ? "The theme of the application is its palette (rootFields.theme: a ready-made preset and its colors, fonts, radius, density, shadow): box styles name its tokens (theme:primary, theme:border, theme:radius...: styleRendering.themeTokens), texts take its text styles, buttons and toasts its tones. A hex color equal to a color of the theme is warned (hex_equals_theme). Give a brand color the user asks for as theme.color, not on each component; the values below are the look without a theme." :
            "One small palette for the whole application, chosen for contrast on a light page. Reuse these values in styles, HTML, buttons and toasts instead of inventing new ones; keep a user-requested brand color instead of primary when given.",
          tokens: forms.designTokens,
          typography: textStyles ? "The title of a page is its header (page.header), a section title c8o-title, hints and subtitles c8o-muted, a key figure c8o-figure under a c8o-eyebrow (styleRendering.textStyles). Never repeat the application name as the title of every page." :
            "Page title h2 1.5rem in text color, subtitle and hints in muted color, section titles h3. Never repeat the application name as the title of every page.",
          mobileFirst: "Design for a phone first: one column on phoneP/phoneL (size 12), two on tablet, more only on desktop. Buttons stack on phones. Lists show few short columns; details go on a detail page."
        },
        pageHeader: {
          rule: "Every page of an application needs its own header: a page title, an optional one-line subtitle and, on task and detail pages, a back action. The viewer otherwise shows the form name in a large title card on every page with isNameDisplayed not false.",
          reduced: drawnHeader ? "page.header: { eyebrow, title, text, style } is drawn by the page at its top (pageFields.header): plain texts reading {{ }} (\"Bonjour {{ api.user.name }}\"), style c8o:banner, c8o:banner-light, title or none (rootFields.typeStyles.pageHeader gives the default of the application). No description block, no <h2 style>. With navigationMode custom, pages default to isNameDisplayed=false; set it true on the home page only if the application name should appear there. Root titleDisplay (form, page, none) chooses what that title card shows where it is displayed." :
            "page.header: { title, subtitle } adds a description block at the top of the page (h2 title, muted subtitle, no card). With navigationMode custom, pages default to isNameDisplayed=false; set it true on the home page only if the application name should appear there. Root titleDisplay (form, page, none) chooses what that title card shows where it is displayed.",
          example: { name: "Contact", header: drawnHeader ? { title: "Fiche contact", text: "Les informations du contact sélectionné." } : { title: "Fiche contact", subtitle: "Les informations du contact sélectionné." }, fields: [{ type: "section", name: "contact_main", title: "Identité", fields: [{ type: "text", name: "contact_first_name", label: "Prénom" }, { type: "text", name: "contact_last_name", label: "Nom" }] }] },
          back: "Put the back action in the page action bar as a ghost or secondary button whose flow is push_page to the list page (or __c8o_back)."
        },
        actionBar: {
          rule: "One primary action per page or section, visually dominant; the others are secondary; destructive actions are danger and separated from the primary. Cancel is secondary or ghost, never primary.",
          variants: "button.variant: primary (solid primary), secondary (outline: transparent background, primary text and border), danger (solid red), ghost (text only). Explicit fill/backgroundColor/color override the variant. Do not set fill outline/clear with a solid backgroundColor: the viewer paints it solid.",
          order: "Primary action first in reading order, on the left of the group (it stacks on top on phones). Navigation buttons (Home, Contacts...) are a separate group from task actions: make the current page's entry primary or omit it, the others ghost or secondary.",
          example: { type: "layout", name: "contact_actions", cols: [{ size: 6 }, { size: 6 }, { size: 0 }, { size: 0 }, { size: 0 }, { size: 0 }], phoneP: [{ size: 12 }, { size: 0 }, { size: 0 }, { size: 0 }, { size: 0 }, { size: 0 }], phoneL: [{ size: 12 }, { size: 0 }, { size: 0 }, { size: 0 }, { size: 0 }, { size: 0 }], boxStyle: { margin: "16px 0 24px 0", padding: "0", border: "0", backgroundColor: "transparent" }, layoutChildrenStyle: { default: { margin: "0", padding: "4px", border: "0", backgroundColor: "transparent" } }, children: [{ type: "button", name: "save_contact", label: "Enregistrer", icon: "save", variant: "primary", flow: "save_contact" }, { type: "button", name: "cancel_contact", label: "Annuler", icon: "close", variant: "secondary", flow: "cancel_contact" }] },
          width: "A button keeps the width of its label, centered in its column (justify). expand block or full makes it fill the width of its column in recent viewers (older ones keep the width of the label): use it so the buttons of a group have equal widths, and keep their labels of similar length for older viewers.",
          inlineField: {
            rule: "An input and its button on one line (a search and Search): one layout holding both, with boxStyle.verticalAlign \"end\" on the layout itself: its children align on their bottom edges, so the button sits on the line of the input. Its values: start, center, end, stretch (never top, middle, bottom). Same margin below both and no description under the input, or their bottoms differ; an existing input and button move in with move_field.",
            example: { type: "layout", name: "search_row", cols: [{ size: 9 }, { size: 3 }, { size: 0 }, { size: 0 }, { size: 0 }, { size: 0 }], boxStyle: { verticalAlign: "end" }, children: [{ type: "text", name: "search_text", label: "Recherche" }, { type: "button", name: "search_go", label: "Chercher", variant: "primary", flow: "search_go" }] }
          }
        },
        listDetail: {
          rule: "A list page shows a source-backed grid of a few short columns (name, status, date, amount) and the actions that apply to the selected row; a detail page shows the selected record in fields grouped in sections (type section), with save/cancel in its action bar.",
          selection: "Detail fields read the list grid selection through defaultFrom { source: 'field', field: <grid>, column: <column>, mode: 'reactive', fallback: '' }: column reads every cell shape of the selected row (raw text, number or date, single select { id, value, color }, link list of { id, value }, lean { value }) and gives its text; never a path ending in 'value', which reads only a single select. Write expressions with a fallback (value ?? ''): older viewers keep the previous value when the expression gives null or undefined, so a cleared selection would leave stale text (recent viewers empty a reactive field then).",
          guard: "Disable the row actions until a row is selected with disabledIf: { field: '<grid>', operator: 'is_empty' }, instead of a mandatory guard field.",
          runtime: "Clicking the selected row again deselects it, unless the grid sets deselectOnSecondClick:false (config.deselectOnSecondClick in a native or patched field; compile and nocode-form-edit put the reduced key there) (viewers that have this option). Recent viewers select the row again by its id after a refresh, older ones by its content: there a modified row is no longer selected after a save. Do not promise that the edited record stays selected."
        },
        emptyStates: {
          rule: "A list or dashboard needs an explicit empty state: a muted hint telling what will appear and which action creates the first record, next to that action.",
          example: { type: "description", name: "contacts_empty", description: textStyles ? "<p class=\"c8o-muted\">Aucun contact pour l'instant ? Utilisez « Nouveau contact » pour créer le premier.</p>" : "<p style=\"margin:0;color:#64748B\">Aucun contact pour l'instant ? Utilisez « Nouveau contact » pour créer le premier.</p>", boxStyle: { margin: "0 0 8px 0", padding: "0", border: "0", backgroundColor: "transparent" } },
          note: "A row_selected grid is empty until a row is selected, so is_empty on it does not mean 'no record'. Showing the hint only when the table is empty needs a runtime check of the chosen condition in a browser."
        },
        toasts: {
          rule: textStyles ? "A toast confirms the outcome of an action in a few words. color is a tone of the theme, success, danger, warning, info or primary (they follow the theme of the application), or a 6-digit hex for a color of its own; a toast without color is success." :
            "A toast confirms the outcome of an action in a few words. color must be a 6-digit hex: the viewer derives the text color from it and any other value gives a transparent toast with white text. The names success, danger, warning, info are compiled to readable hex values; a toast without color is success.",
          recipes: { success: { type: "toast", message: "Contact enregistré", color: "success", duration: 3, position: "bottom" }, error: { type: "toast", message: "Le contact n'a pas pu être enregistré", color: "danger", duration: 6, position: "top", closeBtn: true }, info: { type: "toast", message: "Sélectionnez d'abord un contact", color: "info", duration: 4, position: "top" } },
          duration: "duration is in seconds (3 to 6), not milliseconds.",
          afterSubmit: "A failed submit stops its flow and the viewer shows its own error message: steps after it, including a success toast, run only when the save succeeded. No if_else is needed to guard a success toast. A network failure also stops the flow; older viewers show no message then."
        },
        dataViews: {
          grids: "Lists: at most 5 short visible columns; hide long text (notes, descriptions) and technical columns with forms_config.hidden and show them on the detail page. AutoSizeColumns true sizes columns to their content and scrolls horizontally: set it false for wide tables so columns fit the width. Number columns keep the Baserow decimal places; aggregation results (sum, average) are not rounded by the source, so prefer a count or show amounts on rows.",
          label: textStyles ? "The grid label is a short line: put the grid in a section (its title), or the title in a description above it (<h3 class=\"c8o-title\">), and keep the grid label short or empty." :
            "The grid label is a short line: put the section title in a description block (h3) above the grid and keep the grid label short or empty.",
          headers: "Grid column headers show the source column names as they are, and aggregation columns their label (authoringContract.baserowSources.groupAggregations.labels: sum:Amount=Montant, else Somme · Amount); no grid property renames them. When the application creates its Baserow schema, name the fields in the user's language as they should read in the grids (Montant du contrat, not contract_value). With an existing base whose names do not suit, show few columns and explain them in the title above the grid; label the aggregations of a grid or a chart shown to end users.",
          selects: "A source-backed select lists every row, including rows whose display column is empty (blank options). Add a not-empty rule on the display column in forms_Filter and sort with forms_tableSort. A select default from a grid selection uses sources.self.vars.selfVar { type: 'ts', str: \"(function (v) { while (v != null && typeof v === 'object' && !Array.isArray(v) && 'value' in v) { v = v.value; } return v == null ? '' : v; })(fields.<grid> ? fields.<grid>['<column>'] : null)\" }: the cell of the selected row is raw for a text, { id, value, color } for a single select or { value } in lean cells, so unwrap every value, giving a value that exists among the options (otherwise the select stays empty).",
          placeholders: "Give text, select and date inputs a useful placeholder or none: a missing placeholder is compiled to an empty one, never the prototype example text."
        },
        data: {
          repeated: "Repeated data (lines, participants, findings, parts) is a linked table, never static copies of a block (line_1 ... line_N) with one flow per copy (warnings repeated_static_block, repeated_flow, heavy_page): save the parent, then list its children in a card list or a grid filtered on the parent, an Add button opening the entry form of one child (a page, or a modal where the contract writes them), one remove flow taking the id of the selected row. nocode-app-create builds such a list with its entry form.",
          local: "sourceEnabled=false is transient UI state, never a substitute for business storage. Use local row actions only for an explicitly temporary interaction; never deliver fictitious-row buttons as an application feature.",
          connected: "Deliver an operational application. For Baserow, discover the authorized workspace/base, plan and create the dedicated schema required by the application (field names in the user's language: they are the grid column headers), then bind save actions and result views to those tables. Ask for an unresolved destination or access; do not fall back to a local demonstration. Do not seed invented records unless explicitly requested.",
          unsupported: "Do not put rows/sampleRows/data directly on a reduced grid: Forms does not initialize local grid rows from those properties. Do not use a self source as a pretend grid backend.",
          tracking: "A tracking page must contain a real source-backed grid/cards view, not explanatory HTML or a local demonstration. Show an empty state until real records exist. Filter private data server-side; a UI filter is not access control.",
          derivedState: "State in Baserow, not localStorage (browser_storage_state); no count, maximum or 'already exists' over a grid's rows in a formula: it gets the selection and one page (grid_rows_in_formula); no debug_* field (debug_component).",
          savedInputs: "A save without values (saveTo: { table }, forms_AddRow) writes the inputs named like a column of the table: a read-only input too (disabled: true, the way to hold a computed value), not one turned off (componentDisabled). Renaming, removing or turning off such an input takes its column out of the save: the edit warns column_left_save. A save with values (forms_AddRowFromData) writes only the columns it lists.",
          serverCalls: {
            rule: "A flow calls a server through a submit step, never a step type of its own (http_call, api_call, fetch are not steps); a fetch in a formula runs in the browser of the respondent, where most other sites refuse it (CORS) and nothing stays secret: { type: \"submit\", name, actions: { \"<project>.forms_<sequence>\": { vars: { <variable>: <a text, or an object or an array written as its JSON text> } } } } (the tools store each as { str, html: false }). Its actions are the saves of the no-code database (saveTo, deleteFrom), the e-mail (backendActions) and the forms_* sequences of the libraries installed on the server, the ones No Code Studio lists under the actions of the step. A value read from a component is a reference in the text (dynamicReferences): $$START<component name>{\"c8otype\":\"path\",\"c8opath\":\"\"}END<component name>$$, written with its id by the tools. A step No Code Studio wrote is read with nocode-form-get flow and changed with update_flow_element.",
            result: "The next steps of the flow read the answer of the step in their expressions (business_logic, set_value expression): actions.<step name>.value is { document: <the answer of the sequence> } for the last action of the step. An action that fails (an error of its sequence, a server that does not answer) stops the flow with a message of the viewer: the next steps do not run, so a toast after the step needs no test.",
            httpCall: {
              action: "lib_HttpAction.forms_HttpCall",
              displayName: "Call an HTTP API (« Appeler une API HTTP » in No Code Studio), when the library lib_HttpAction is installed on the server",
              vars: { forms_http_url: "required: the URL with its query string", forms_http_verb: "GET (default), POST, PUT, PATCH or DELETE", forms_http_headers: "optional: [{ name: \"Accept\", value: \"application/json\" }]", forms_http_body: "optional, the JSON body (POST, PUT, PATCH)" },
              result: HTTP_CALL_RESULT,
              limits: "The server makes the call (no CORS limit), without the session of the user, and what the step holds is stored in the application: never write a secret key yourself, the user types it in No Code Studio. One call per run of the step; a list of calls is a for_loop.",
              example: { type: "submit", name: "lookup", actions: { "lib_HttpAction.forms_HttpCall": { vars: { forms_http_verb: "GET", forms_http_url: "https://api.example.com/books?isbn=$$STARTisbn{\"c8otype\":\"path\",\"c8opath\":\"\"}ENDisbn$$", forms_http_headers: [{ name: "Accept", value: "application/json" }] } } } },
              read: { type: "set_value", targetField: "title", expression: "(function (d) { return d && d.object && d.object.title != null ? String(d.object.title) : ''; })(actions.lookup && actions.lookup.value && actions.lookup.value.document)" }
            }
          }
        },
        incrementalCreation: {
          rule: "Tool arguments are generated token by token by the model; a reduced JSON above roughly 4 KB is likely to arrive with a structural typo and be refused. Build large applications in steps, each with a short argument, and pass reduced as a JSON object, not as a string.",
          step1: "nocode-form-create with the skeleton: name, descform, navigationMode, pages with header and iconName, their fields grouped in sections and action layouts (type, name, label, mandatory, choices, Baserow sources/actions with columns), button fields with their variant and flow ids and the push_page/submit flows. No style objects: the role defaults space an application. Remaining design warnings (ungrouped_adjacent_buttons) are expected at this step.",
          step2: "One nocode-form-edit per page for what the skeleton left: add_flow_element for toasts/refresh, update_field for a deliberate style change, update_page for icons/flags. Keep each call to one page so a refused call costs one page, not the application.",
          step3: "nocode-form-get, then nocode-form-validate: all design warnings of step 1 must be resolved before delivery.",
          onInvalidJson: "A 'reduced is not valid JSON' error names the position and shows the surrounding text: fix the JSON at that position and resend the same call. The whole argument was received; it is never a transport truncation."
        },
        completion: ["Read the saved form and validate it after create/edit.", "Check every requested capability against actual components/actions; report unsupported or unconnected functionality explicitly.", "Test navigation, required fields, success/failure feedback and record persistence after reload using an authorized test record. Do not claim visual/runtime checks without a browser capability.", "New compile/create rejects incomplete toasts, empty button flows and unconfigured submit/source grids. Full-document validation reports these as warnings so existing drafts can still be edited; structural reference errors always block."]
      },
      editTool: {
        tool: "nocode-form-edit",
        whenToUse: "Use for incremental changes to an existing form: add/update/delete/move pages, components, flows, or flow elements. Prefer this over nocode-form-update for structural edits.",
        persistence: "The tool fetches through C8Oforms.APIV2_getDocument and saves through C8Oforms.APIV2_updateFormulaireDocument. Never write FullSync directly.",
        requiredInputs: ["id", "operations", "token"],
        operationsShape: "Pass operations as an array for multiple edits or as one operation object for a single edit.",
        // the flow steps the C8Oforms of the server does not write (unwrittenSteps in C8O.nocodeForms.contract), never a list of this file
        unwrittenSteps: forms && forms.unwrittenSteps ? forms.unwrittenSteps : {},
        unwrittenComponents: forms && forms.unwrittenComponents ? forms.unwrittenComponents : {},
        unwrittenSettings: forms && forms.unwrittenSettings ? forms.unwrittenSettings : {},
        commonOperations: [
          { action: "finalize_baserow_bindings", note: "Only operation in the call. Resume an already saved creation by returned id; do not manually patch identity fields or recreate the form." },
          { action: "update_field", note: "A part of a long defaultFrom expression: defaultFromEdit, each find once in the declared expression; the tools compile the result. Refused when No Code Studio changed the expression that runs: send defaultFrom whole. A part of the card template of a card list: galleryTemplateEdit; of the HTML of a description: htmlEdit; when the operations of this C8Oforms below list them.", example: { action: "update_field", fieldName: "total", patch: { defaultFromEdit: [{ find: "* 1.2", replace: "* 1.055" }] } } }
          // the operations of the C8Oforms of the server follow (forms.editOperations), update_flow first while it lists none
        ].concat(listsUpdateFlow(forms && forms.editOperations) ? [] : [UPDATE_FLOW_OPERATION]).concat(ensureArray(forms && forms.editOperations)),
        notes: [
          "Use fieldObject with the same reduced component shape accepted by nocode-form-compile.",
          "Use patch for updates; component settings usually live under config.",
          "Use ids when available; names are accepted for user-friendly edits but must be unique.",
          "A key the operation does not read beside its patch, fieldObject or element, or a patch key the component does not have as saved, is refused with the place it belongs (unread_operation_key, unread_patch_key): nothing is saved. A C8Oforms whose operations below say so also refuses a key of patch.config no component has and a defaultValue the component does not read (unread_patch_key).",
          "A component, a setting or a flow step this C8Oforms does not write (unwrittenComponents, unwrittenSettings, unwrittenSteps, each with its reason) is kept as No Code Studio wrote it (warnings editor_component_kept, editor_setting_kept, editor_flow_element_kept), and the tools cannot add one (unwritten_component, unwritten_setting, unsupported_flow_element): ask the user to add it in No Code Studio, naming the page, the component and the setting, or the flow and the step it follows; never replace it with an approximation: another component, a style or HTML, a navigation (push_page, __c8o_back included) or another step.",
          "The answer lists the warnings the edit brought and those of what it changed; validation.otherWarnings counts the others (nocode-form-get warnings:true lists them)."
        ]
      },
      realWorldPatternsFromGestionDesCreches: [
        "Multi-page operational apps can use 8+ pages with ionicIcon values such as list, home, people, receipt, and settings.",
        "Use description components with rich HTML for headers, dashboards, explanatory bands, and visual grouping.",
        "Use layout components heavily to create responsive rows; provide cols and nested children in reduced JSON.",
        "Use grids for tabular operational data and pair them with source-enabled config when data comes from sequences.",
        "Use buttons with icons and named flows for save/status actions.",
        "Use a formulas flow for computed state and validation helpers, and custom flows for submit/toast/if_else sequences."
      ]
    };
  }
  C8O.nocodeForms.guidanceSections = guidanceSections;
  // What the core of the contract says about the tools themselves; the C8Oforms of the server adds what describes the
  // reduced JSON (forms.quickReference).
  function quickReferenceContract(forms) {
    var described = forms && forms.quickReference && typeof forms.quickReference === "object" ? forms.quickReference : {};
    var out = {};
    out.use = "Write reduced JSON: nocode-form-create, -edit and -compile compile it to C8Oforms JSON, validate it and save it. This core covers usual forms and applications; sectionIndex names the section to ask for details.";
    Object.keys(described).forEach(function (key) { out[key] = described[key]; });
    // the flows line names the call of a web service where it names the actions of a submit (WEB_SERVICE_FLOWS)
    if (typeof out.flows === "string" && out.flows.indexOf(HTTP_CALL_ACTION) < 0) {
      out.flows = out.flows.indexOf("or actions (backendActions)") >= 0 ? out.flows.replace("or actions (backendActions)", "or actions (backendActions; " + WEB_SERVICE_FLOWS + ")") :
        out.flows + " A" + WEB_SERVICE_FLOWS.substring(1) + ".";
    }
    // reset_fields aims at one component (and what it holds) per step: some fields of a page are one step each, or the page
    // with except. Without it an agent asked to empty two fields emptied the whole page (test-nocode, 11/12).
    if (typeof out.flows === "string" && out.flows.indexOf(RESET_NAMED_FIELDS) < 0) {
      out.flows = out.flows.replace(/(reset_fields \{[^}]*?\btargetField\b[^}]*?) \}/, function (_all, shape) {
        return shape + (/\bexcept\b/.test(shape) ? "" : ", except") + " }" + RESET_NAMED_FIELDS;
      });
    }
    // the edit line of a C8Oforms that names add_flow and not update_flow (UPDATE_FLOW_OPERATION)
    if (typeof out.edit === "string" && !/\bupdate_flow\b(?!_)/.test(out.edit) && /\badd_flow,/.test(out.edit)) {
      out.edit = out.edit.replace(/\badd_flow,/, "add_flow, update_flow (completes a flow the form has),");
    }
    out.answers = "From run_typescript a tool resolves to its answer itself: r.status, r.id, r.rev (no r.result), r.form after a create, r.changed after an edit (what it added, moved, updated and removed, with ids) and r.removed when it took something out of the application (the names to tell the user); a refused call has saved:false with validation.issues or error. A saved form: form.formulaire (components: type, name, config.label, config.page; choice options in children), form.pages, form.flows.";
    out.lifecycle = "Create once. saved=true with bindingFinalization.status=ready ends a creation; status partial means the form exists: follow bindingFinalization.recovery, never create again. A refused call saves nothing: fix what it names and call again. Fix every design warning with nocode-form-edit before delivery; validation does not run the business flow nor test Baserow permissions.";
    return out;
  }
  C8O.nocodeForms.quickReferenceContract = quickReferenceContract;
  function callC8oSequence(project, sequence, variables) {
    var params = new HashMap();
    var projectArray = java.lang.reflect.Array.newInstance(java.lang.String, 1);
    projectArray[0] = project;
    params.put("__project", projectArray);
    params.put("__sequence", sequence);
    params.put("__context", "syncContext_" + java.util.UUID.randomUUID());
    var keys = Object.keys(variables || {});
    for (var i = 0; i < keys.length; i++) {
      if (variables[keys[i]] != null) {
        params.put(keys[i], variables[keys[i]]);
      }
    }
    // read once: the engine removes context from the scope when the sequence of the call ends, which an edit running
    // in a thread of its own (js/nocode_form_edit_job.js) outlives
    var hasContext = typeof context !== "undefined" && context ? context : null;
    var request = callRequest() || new InternalHttpServletRequest();
    var requester = new InternalRequester(params, request);
    var response = requester.processRequest();
    var json = JSON.parse(XMLUtils.XmlToJson(response.getDocumentElement(), true, true, JsonOutput.JsonRoot.docNode).toString());
    try {
      var ctx2 = requester.getContext();
      Engine.theApp.contextManager.remove(ctx2);
    } catch (_ignoreCtx) {}
    if (hasContext && hasContext.logParameters) {
      org.apache.log4j.MDC.put("ContextualParameters", hasContext.logParameters);
    }
    return json;
  }

  function currentMcpProjectName() {
    try {
      if (typeof context !== "undefined" && context && context.project && context.project.getName) {
        return String(context.project.getName());
      }
    } catch (_ignoreProjectName) {}
    return "lib_ConvertigoMCP";
  }

  function unwrapSequenceResult(response) {
    if (!response) {
      return response;
    }
    if (response.document && response.document.result) {
      return response.document.result;
    }
    if (response.doc && response.doc.document && response.doc.document.result) {
      return response.doc.document.result;
    }
    if (response.result) {
      return response.result;
    }
    return response;
  }

  function apiError(response) {
    if (!response) {
      return null;
    }
    if (response.document && response.document.error) {
      return response.document.error;
    }
    if (response.doc && response.doc.document && response.doc.document.error) {
      return response.doc.document.error;
    }
    if (response.document && response.document.res && response.document.res.error) {
      return response.document.res;
    }
    if (response.doc && response.doc.document && response.doc.document.res && response.doc.document.res.error) {
      return response.doc.document.res;
    }
    if (response.error) {
      return response.error;
    }
    return null;
  }

  function validateToken(options) {
    var opts = options || {};
    var token = trimmed(opts.token) || requestBearerToken();
    if (!token.length) {
      return {
        status: "invalid",
        authenticated: false,
        error: { code: "missing_token", message: "No Code assistant authentication is required." }
      };
    }
    var response = callC8oSequence(currentMcpProjectName(), "nocode_validate_token", { token: token, __nolog: "true" });
    var error = apiError(response);
    if (error) {
      return {
        status: "invalid",
        authenticated: false,
        error: error,
        response: unwrapSequenceResult(response)
      };
    }
    return unwrapSequenceResult(response);
  }

  function unwrapApiResult(response) {
    if (!response) {
      return response;
    }
    if (response.document && Object.prototype.hasOwnProperty.call(response.document, "res")) {
      return response.document.res;
    }
    if (response.doc && response.doc.document && Object.prototype.hasOwnProperty.call(response.doc.document, "res")) {
      return response.doc.document.res;
    }
    return response;
  }

  function readBaserowTableFields(tableId, authentication, session) {
    // lib_BaseRow serves the fields of a table from a 60-second cache: a column nocode-baserow-schema-apply had just
    // created was refused as unknown. nocode_baserow.js reads them past that cache with the user's Baserow account.
    try {
      if ((typeof C8O.nocodeBaserow === "undefined" || !C8O.nocodeBaserow.tableFields) && typeof include === "function") {
        include("js/nocode_baserow.js");
      }
      if (typeof C8O.nocodeBaserow !== "undefined" && C8O.nocodeBaserow.tableFields) {
        var read = C8O.nocodeBaserow.tableFields(tableId, authentication.user, session && session.bearer);
        if (session) { session.bearer = read.bearer; }
        if (read.fields && read.fields.length) { return ensureArray(read.fields); }
      }
    } catch (_freshFieldsError) {}
    var response = callC8oSequence("lib_BaseRow", "formscommon_FieldsList", { forms_config: JSON.stringify({ table_id: tableId, editor: authentication.user }) });
    var error = apiError(response);
    var envelope = response && (response.document || response.doc && response.doc.document || response);
    return !error && envelope && envelope.array ? ensureArray(envelope.array) : null;
  }

  // The fields of a table read with the authenticated No Code account, once per table and call.
  function tableFieldsReader(authentication) {
    var cache = {};
    var baserowSession = { bearer: "" };
    // formscommon_FieldsList reuses the Baserow token already stored in the HTTP
    // session; with an explicit editor it never resolves the account itself. A
    // fresh MCP session has no token, so the first empty answer primes the
    // session exactly like the catalog tool does, then the read is retried once.
    var sessionPrimed = false;
    function primeBaserowSession() {
      if (sessionPrimed) { return false; }
      sessionPrimed = true;
      try { callC8oSequence("lib_BaseRow", "formscommon_ApplicationsList", {}); } catch (_catalogError) {}
      return true;
    }
    return function (tableId) {
      var table = String(tableId);
      if (!hasOwn(cache, table)) {
        var fetched = null;
        try { fetched = readBaserowTableFields(tableId, authentication, baserowSession); } catch (_fieldsError) { fetched = null; }
        if ((!fetched || !fetched.length) && primeBaserowSession()) {
          try { fetched = readBaserowTableFields(tableId, authentication, baserowSession); } catch (_retryError) { fetched = null; }
        }
        cache[table] = fetched;
      }
      return cache[table];
    };
  }

  // Usage tests (29/10, test-nocode): an edit removed the only input of a table's primary field (a text column the
  // saves filled); the rows saved since have an empty primary value, and every link to them (a select, a grid column
  // of another table) shows « unnamed row N ». Neither the edit answer nor validate said so.
  // A save through C8Oforms APIV2_updateFormulaireDocument: C8Oforms prepares the form (relation refs, rich labels, the
  // columns a select needs) and checks it, then, with the authenticated No Code account, against the columns of its
  // Baserow tables.
  function saveForm(form, options) {
    var opts = options || {};
    var rawThumbnailImage = opts.thumbnailImage || (form && form.thumbnailImage);
    var thumbnailImage = normalizeThumbnailImage(rawThumbnailImage);
    if (thumbnailImage.error) {
      return {
        status: "invalid",
        saved: false,
        validation: {
          valid: false,
          issueCount: 1,
          warningCount: 0,
          issues: [thumbnailImage.error],
          warnings: []
        }
      };
    }
    // a step read in the code of a flow is saved as No Code Studio writes it (writeStudioActionReferences)
    try { writeStudioActionReferences(form); } catch (_referencesKeptAsWritten) {}
    var prepared = formsRun("prepareSave", {
      form: form,
      thumbnail: thumbnailImage.media ? { enabled: true, index: 0, type: "custom" } : null,
      options: formsOptions(opts)
    }, opts);
    var sanitized = prepared.form;
    var validation = keepEditorFlowElements(prepared.validation, sanitized, opts.currentForm, opts);
    if (!validation.valid) {
      return { status: "invalid", saved: false, validation: validation };
    }
    var authentication = validateToken(opts);
    if (!authentication || authentication.authenticated !== true) {
      return {
        status: "auth_required",
        saved: false,
        validation: validation,
        authentication: authentication || { authenticated: false }
      };
    }
    var checked = formsRun("checkColumns", { form: sanitized, validation: validation, options: formsOptions(opts, { user: trimmed(authentication.user) }) }, opts,
      { fieldsOf: tableFieldsReader(authentication) });
    sanitized = checked.form;
    validation = checked.validation;
    if (!validation.valid) { return { status: "invalid", saved: false, validation: validation, authentication: authentication }; }
    var tempFile = null;
    var meta = clone(sanitized, {});
    // Existing documents are full read/modify/write snapshots. Never merge them
    // onto a newer revision or accidentally recreate a deleted form.
    delete meta._c8oExpectedRevision;
    if (meta._id) {
      if (!trimmed(meta._rev)) { return { status: "conflict", saved: false, validation: validation, error: { code: "missing_revision", message: "Read the current form before saving" } }; }
      meta._c8oExpectedRevision = String(meta._rev);
    }
    var variables = { meta: JSON.stringify(meta) };
    if (thumbnailImage.media) {
      try {
        tempFile = writeThumbnailImageFile(thumbnailImage.media);
        meta._up_thumbnail = true;
        meta._up_content_type = thumbnailImage.media.contentType;
        variables.meta = JSON.stringify(meta);
        variables.file = String(tempFile.getAbsolutePath());
      } catch (mediaError) {
        return {
          status: "invalid",
          saved: false,
          validation: {
            valid: false,
            issueCount: 1,
            warningCount: validation.warningCount,
            issues: [{
              code: "invalid_thumbnail_image",
              message: String(mediaError && mediaError.message ? mediaError.message : mediaError),
              path: "/thumbnailImage/base64"
            }],
            warnings: validation.warnings || []
          },
          authentication: authentication
        };
      }
    }
    var response;
    try {
      response = callC8oSequence(opts.project || opts.projectName || "C8Oforms", "APIV2_updateFormulaireDocument", variables);
    } finally {
      if (tempFile) {
        try { tempFile["delete"](); } catch (_ignoreTempDelete) {}
      }
    }
    var error = apiError(response);
    if (error) {
      return {
        status: error.error === "conflict" || error.code === "conflict" || error === "conflict" ? "conflict" : "error",
        saved: false,
        validation: validation,
        authentication: authentication,
        error: error,
        response: unwrapApiResult(response)
      };
    }
    return {
      status: "ok",
      saved: true,
      validation: validation,
      authentication: authentication,
      response: unwrapApiResult(response),
      // 2026-12-15-2 B2: the image of the thumbnail goes as an attachment, never in the form: the answer says it changed
      thumbnailSent: thumbnailImage.media ? { contentType: thumbnailImage.media.contentType } : undefined
    };
  }

  function normalizeThumbnailImage(input) {
    if (input == null || trimmed(input).length === 0) {
      return { media: null };
    }
    var image = input;
    if (typeof input === "string") {
      try {
        image = parseObject(input, "thumbnailImage", null);
      } catch (_thumbnailParseError) {
        return { error: { code: "invalid_thumbnail_image", message: "thumbnailImage must be an object with contentType and base64.", path: "/thumbnailImage" } };
      }
    }
    if (!image || typeof image !== "object" || Array.isArray(image)) {
      return { error: { code: "invalid_thumbnail_image", message: "thumbnailImage must be an object with contentType and base64.", path: "/thumbnailImage" } };
    }
    var contentType = trimmed(image.contentType || image.mimeType || image.type).toLowerCase();
    var base64 = trimmed(image.base64 || image.data);
    if (!contentType.length) {
      return { error: { code: "invalid_thumbnail_image_content_type", message: "thumbnailImage.contentType is required.", path: "/thumbnailImage/contentType" } };
    }
    if (["image/png", "image/jpeg", "image/jpg", "image/webp"].indexOf(contentType) === -1) {
      return { error: { code: "unsupported_thumbnail_image_content_type", message: "thumbnailImage.contentType must be image/png, image/jpeg, or image/webp.", path: "/thumbnailImage/contentType" } };
    }
    if (contentType === "image/jpg") {
      contentType = "image/jpeg";
    }
    if (!base64.length) {
      return { error: { code: "missing_thumbnail_image_base64", message: "thumbnailImage.base64 is required.", path: "/thumbnailImage/base64" } };
    }
    var dataUrlMatch = /^data:([^;,]+);base64,(.*)$/i.exec(base64);
    if (dataUrlMatch) {
      if (!trimmed(image.contentType || image.mimeType || image.type).length) {
        contentType = String(dataUrlMatch[1]).toLowerCase();
      }
      base64 = dataUrlMatch[2];
    }
    base64 = String(base64).replace(/\s+/g, "");
    base64 = normalizeBase64Payload(base64);
    var problem = imageProblem(contentType, base64);
    if (problem) {
      return { error: { code: "invalid_thumbnail_image", message: problem + " Nothing was saved. Send the image again, or name an image the user attached: thumbnailImage: { attachment: \"<file name>\" }.", path: "/thumbnailImage/base64" } };
    }
    return { media: { contentType: contentType, base64: base64 } };
  }

  // ---- the thumbnail image checked before it is saved (usage feedback 25/11) ------------------------------------------
  // A thumbnail is sent as base64 text the model writes: a 6.5 KB PNG copied with slips was saved with its lower third
  // grey, and the tool answered saved. The bytes are read before the save: the signature of the type given, every PNG
  // chunk whole with its CRC up to IEND, a JPEG up to its end marker, a WebP as long as its RIFF header says.
  var BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  var THUMBNAIL_MAX_BYTES = 2 * 1024 * 1024;
  function base64Bytes(text) {
    if (text.length % 4 !== 0 || !/^[A-Za-z0-9+\/]*={0,2}$/.test(text)) { return null; }
    var lookup = {};
    for (var c = 0; c < BASE64_ALPHABET.length; c++) { lookup[BASE64_ALPHABET.charAt(c)] = c; }
    var bytes = [];
    for (var i = 0; i < text.length; i += 4) {
      var a = lookup[text.charAt(i)], b = lookup[text.charAt(i + 1)];
      var third = text.charAt(i + 2), fourth = text.charAt(i + 3);
      var n = (a << 18) | (b << 12) | ((third === "=" ? 0 : lookup[third]) << 6) | (fourth === "=" ? 0 : lookup[fourth]);
      bytes.push((n >> 16) & 255);
      if (third !== "=") { bytes.push((n >> 8) & 255); }
      if (fourth !== "=") { bytes.push(n & 255); }
    }
    return bytes;
  }
  var CRC_TABLE = null;
  function crc32(bytes, from, to) {
    if (!CRC_TABLE) {
      CRC_TABLE = [];
      for (var n = 0; n < 256; n++) {
        var value = n;
        for (var k = 0; k < 8; k++) { value = value & 1 ? 0xEDB88320 ^ (value >>> 1) : value >>> 1; }
        CRC_TABLE.push(value >>> 0);
      }
    }
    var crc = 0xFFFFFFFF;
    for (var i = from; i < to; i++) { crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8); }
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }
  function u32(bytes, at) { return ((bytes[at] << 24) >>> 0) + (bytes[at + 1] << 16) + (bytes[at + 2] << 8) + bytes[at + 3]; }
  function u16(bytes, at) { return (bytes[at] << 8) + bytes[at + 1]; }
  function ascii(bytes, from, to) { var out = ""; for (var i = from; i < to; i++) { out += String.fromCharCode(bytes[i]); } return out; }
  function imageKind(bytes) {
    if (bytes.length >= 8 && bytes[0] === 0x89 && ascii(bytes, 1, 4) === "PNG" && bytes[4] === 0x0D && bytes[5] === 0x0A && bytes[6] === 0x1A && bytes[7] === 0x0A) { return "image/png"; }
    if (bytes.length >= 3 && bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) { return "image/jpeg"; }
    if (bytes.length >= 12 && ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP") { return "image/webp"; }
    return null;
  }
  function pngProblem(bytes) {
    var at = 8;
    var first = true;
    while (true) {
      if (at + 8 > bytes.length) { return "The PNG image is truncated: it ends after " + bytes.length + " bytes, before its IEND chunk."; }
      var length = u32(bytes, at);
      var type = ascii(bytes, at + 4, at + 8);
      if (first && type !== "IHDR") { return "The PNG image does not start with its IHDR chunk."; }
      first = false;
      if (at + 12 + length > bytes.length) { return "The PNG image is truncated: its " + type + " chunk needs " + (at + 12 + length) + " bytes, the image has " + bytes.length + "."; }
      if (crc32(bytes, at + 4, at + 8 + length) !== u32(bytes, at + 8 + length)) { return "The PNG image is damaged: its " + type + " chunk (at byte " + at + ") does not match its checksum, so the base64 text was altered."; }
      if (type === "IEND") { return null; }
      at += 12 + length;
    }
  }
  function jpegProblem(bytes) {
    var end = bytes.length;
    while (end > 2 && bytes[end - 1] === 0) { end--; }
    if (end < 4 || bytes[end - 2] !== 0xFF || bytes[end - 1] !== 0xD9) { return "The JPEG image is truncated: it does not end with its end marker (FF D9)."; }
    return null;
  }
  function webpProblem(bytes) {
    var size = bytes[4] + (bytes[5] << 8) + (bytes[6] << 16) + ((bytes[7] << 24) >>> 0);
    if (bytes.length < size + 8) { return "The WebP image is truncated: its header says " + (size + 8) + " bytes, the image has " + bytes.length + "."; }
    return null;
  }
  function imageProblem(contentType, base64) {
    var bytes = base64Bytes(base64);
    if (!bytes) { return "thumbnailImage.base64 is not base64 text (characters A-Z, a-z, 0-9, + and /, = only at the end)."; }
    if (!bytes.length) { return "thumbnailImage.base64 is empty."; }
    if (bytes.length > THUMBNAIL_MAX_BYTES) { return "The thumbnail is " + Math.round(bytes.length / 1024) + " KB; it is at most " + Math.round(THUMBNAIL_MAX_BYTES / 1024) + " KB."; }
    var kind = imageKind(bytes);
    if (!kind) { return "The bytes are not a PNG, JPEG or WebP image (their signature is not one of these)."; }
    if (kind !== contentType) { return "The bytes are a " + kind + " image, not " + contentType + ": give contentType " + kind + "."; }
    return kind === "image/png" ? pngProblem(bytes) : kind === "image/jpeg" ? jpegProblem(bytes) : webpProblem(bytes);
  }
  C8O.nocodeForms.imageProblem = imageProblem;

  // thumbnailImage { attachment: "<file name>" }: an image the user attached in the Tigo panel, read with the user's key
  // (js/attachment_read.js) in place of base64 text. options.readAttachment(name) is made in the request (the key comes
  // from it) by attachmentReader, before a write that may run in a thread of its own.
  C8O.nocodeForms.attachmentReader = function () {
    try {
      if (typeof include === "function") {
        include("js/reporting.js");
        include("js/attachment_read.js");
      }
      var owner = C8O.reporting.requestFeedbackUserKey();
      var agents = C8O.tigoAgentsDirectory(String(Engine.USER_WORKSPACE_PATH), File);
      var host = C8O.attachmentRead.javaHost({ owner: owner, agentsDirectory: String(agents.getPath()) });
      return function (name) { return C8O.attachmentRead.image(name, host); };
    } catch (_noAttachments) {
      return function () { return { status: "error", error: { code: "unreadable", message: "The attachments of the user cannot be read by this server." } }; };
    }
  };
  // The thumbnailImage values that name an attachment, replaced by its contentType and base64, in place.
  function resolveAttachmentImages(value, options, depth) {
    if (!value || typeof value !== "object" || (depth || 0) > 8) { return; }
    Object.keys(value).forEach(function (key) {
      var item = value[key];
      if (key === "thumbnailImage" && item && typeof item === "object" && !Array.isArray(item) && trimmed(item.attachment).length) {
        var read = options && typeof options.readAttachment === "function" ? options.readAttachment(trimmed(item.attachment)) :
          { status: "error", error: { code: "unreadable", message: "This call cannot read the user's attachments: send contentType and base64." } };
        if (!read || read.status !== "ok") {
          throw formsError("thumbnail_attachment_unreadable", "thumbnailImage.attachment " + JSON.stringify(trimmed(item.attachment)) + ": " +
            String(read && read.error && read.error.message ? read.error.message : "the attachment could not be read") +
            (read && read.error && Array.isArray(read.error.available) && read.error.available.length ? " The user's attachments: " + read.error.available.join(", ") + "." : "") + " Nothing was saved.");
        }
        value[key] = { contentType: read.contentType, base64: read.base64 };
        return;
      }
      resolveAttachmentImages(item, options, (depth || 0) + 1);
    });
  }

  function normalizeBase64Payload(base64) {
    var normalized = String(base64 || "");
    normalized = normalized.replace(/-/g, "+").replace(/_/g, "/");
    var remainder = normalized.length % 4;
    if (remainder === 2) {
      normalized += "==";
    } else if (remainder === 3) {
      normalized += "=";
    }
    return normalized;
  }

  function writeThumbnailImageFile(media) {
    var suffix = media.contentType === "image/jpeg" ? ".jpg" : (media.contentType === "image/webp" ? ".webp" : ".png");
    var file = File.createTempFile("c8o-nocode-thumbnail-", suffix);
    file.deleteOnExit();
    var bytes = Base64.getDecoder().decode(String(media.base64));
    FileUtils.writeByteArrayToFile(file, bytes);
    return file;
  }

  function getForm(id, options) {
    var opts = options || {};
    if (!trimmed(id).length) {
      throw new Error("id is required");
    }
    var authentication = validateToken(opts);
    if (!authentication || authentication.authenticated !== true) {
      return {
        status: "auth_required",
        fetched: false,
        authentication: authentication || { authenticated: false }
      };
    }
    // 2026-12-10 B1: the revision asked was lost on the way and the latest one answered without a word. C8Oforms reads it
    // now (APIV2_getDocument rev, its answer revision), with the rights of the user on the form now and at that revision.
    var askedRevision = trimmed(opts.rev);
    var listRevisions = opts.revisions === true || trimmed(opts.revisions).toLowerCase() === "true";
    var response = callC8oSequence(opts.project || opts.projectName || "C8Oforms", "APIV2_getDocument", {
      id: String(id),
      rev: askedRevision,
      revisions: listRevisions ? "true" : "false",
      fromResponse: "false",
      exportForm: "false"
    });
    var error = apiError(response);
    if (error) {
      return {
        status: "error",
        fetched: false,
        authentication: authentication,
        error: error,
        response: unwrapApiResult(response)
      };
    }
    var revision = revisionAnswered(response);
    if (revision && trimmed(revision.error).length) {
      return revisionRefused(revision, askedRevision);
    }
    var form = unwrapApiResult(response);
    if (form && Object.prototype.hasOwnProperty.call(form, "res")) {
      form = form.res;
    }
    if (!form || typeof form !== "object" || !form._id) {
      return {
        status: "unavailable",
        fetched: false,
        error: {
          code: "form_unavailable",
          message: "The form is missing or not accessible to the authenticated No Code user. The API does not distinguish these cases."
        }
      };
    }
    if (askedRevision.length && !revision) {
      // a C8Oforms that does not read a revision answers the latest one: said, never taken for the revision asked
      revision = { asked: askedRevision, latest: String(form._rev), unsupported: !sameRevision(askedRevision, form._rev) };
      if (!revision.unsupported) { revision.read = String(form._rev); revision.current = true; }
    }
    if (revision) {
      // kept beside the form, never in it: a form read is saved again by the writes
      Object.defineProperty(form, "__c8oRevision", { value: revision, enumerable: false, configurable: true, writable: true });
    }
    // the No Code user who read it (the outline of an application is kept per user)
    Object.defineProperty(form, "__c8oUser", { value: trimmed(authentication.user), enumerable: false, configurable: true, writable: true });
    return form;
  }

  // The answer revision of C8Oforms APIV2_getDocument (2026-12-10 B1), or null (none asked nor listed, an older C8Oforms).
  function revisionAnswered(response) {
    var document = response && (response.document || (response.doc && response.doc.document));
    var revision = document && document.revision;
    return revision && typeof revision === "object" && trimmed(revision.latest).length ? revision : null;
  }

  // A revision asked as a whole revision ("45-3fc5…") or the number of its generation ("45").
  function sameRevision(asked, rev) {
    var wanted = trimmed(asked);
    var actual = trimmed(rev);
    return wanted === actual || (/^[0-9]+$/.test(wanted) && actual.indexOf(wanted + "-") === 0);
  }

  function revisionList(revision) {
    return ensureArray(revision && revision.available).map(function (item) { return String(item); });
  }

  function revisionRefused(revision, asked) {
    var available = revisionList(revision);
    var kept = available.length ? " The revisions still kept, newest first: " + available.slice(0, 20).join(", ") + (available.length > 20 ? ", ..." : "") + "." : "";
    var message = trimmed(revision.error) === "revision_not_allowed"
      ? "Revision " + asked + " of this form was not shared with the authenticated No Code user: it is not read, and no other revision is answered instead."
      : "Revision " + asked + " of this form is no longer kept, or is not one of its revisions: nothing is read, and no other revision is answered instead.";
    return {
      status: "unavailable",
      fetched: false,
      error: { code: trimmed(revision.error), message: message + kept + " The latest is " + trimmed(revision.latest) + "." },
      revision: { asked: asked, latest: trimmed(revision.latest), available: available }
    };
  }

  // What each section of the guidance holds, for the index of the core; the C8Oforms of the server describes its own.
  var GUIDANCE_SECTION_PURPOSES = {
    generationQuality: "design rules of an application (headers, action bars, lists, empty states, toasts): read it first",
    generationSteps: "building a large application in steps, checks before delivery",
    styles: "native style recipes, role spacing, mobile margins",
    editTool: "an example of each nocode-form-edit operation",
    creationLifecycle: "creation and Baserow binding recovery",
    editingLifecycle: "edited bindings, revision conflicts",
    realWorldPatternsFromGestionDesCreches: "patterns of a real application"
  };
  var CONTRACT_SECTION_PURPOSES = {};
  var CONTRACT_INLINE_PARTS = ["types", "aliases", "format", "intent", "contractVersion", "quickReference"];
  // One answer of the contract stays under CONTRACT_ANSWER_ROOM characters of its JSON indented by 2, as Vibe weighs what
  // a script returns (over 16,000 it saves it to a file a No Code agent cannot read), with room for what mcp_endpoint
  // adds. Over it, the sections asked that do not fit are named in remaining, and asked next.
  var CONTRACT_ANSWER_ROOM = 12500;
  // Sections larger than one answer, in parts asked by name (baserowSources.filters) or with their section: [name, keys];
  // a dotted key takes a key of a key. What no part names goes to the part whose keys are null, else to the last one.
  var GUIDANCE_CONTRACT_PARTS = {
    generationQuality: [
      ["pages", ["labels", "navigation", "designTokens", "pageHeader", "actionBar", "listDetail", "emptyStates", "styles", "steps"]],
      ["data", ["toasts", "dataViews", "data"]]
    ]
  };
  // The parts of every section: the guidance's and those of the C8Oforms of the server (useFormsSections).
  var CONTRACT_PARTS = {};

  function contractSectionList(value) {
    if (value == null || value === "") { return []; }
    var list = Array.isArray(value) ? value : String(value).replace(/^\s*\[|\]\s*$/g, "").split(",");
    return list.map(function (name) { return trimmed(String(name).replace(/^["']|["']$/g, "")); }).filter(function (name) { return name.length > 0; });
  }

  // What a contract answer weighs for the agent: its JSON indented by 2.
  function contractAnswerSize(answer) {
    return JSON.stringify(answer, null, 2).length;
  }

  // Copies the value at a dotted path of from into the same path of to.
  function copyContractPath(from, to, path) {
    var keys = path.split(".");
    var source = from;
    var target = to;
    for (var i = 0; i < keys.length - 1; i++) {
      if (!source || typeof source !== "object" || !hasOwn(source, keys[i])) { return; }
      source = source[keys[i]];
      if (!target[keys[i]] || typeof target[keys[i]] !== "object") { target[keys[i]] = {}; }
      target = target[keys[i]];
    }
    if (source && typeof source === "object" && hasOwn(source, keys[keys.length - 1])) {
      target[keys[keys.length - 1]] = source[keys[keys.length - 1]];
    }
  }

  // The parts of a section, [{name, value}], or null for a section in one piece.
  function contractPartsOf(name, value) {
    var plan = CONTRACT_PARTS[name];
    if (!plan || !value || typeof value !== "object" || Array.isArray(value)) { return null; }
    var named = {};
    var restIndex = plan.length - 1;
    plan.forEach(function (part, index) {
      if (part[1] === null) { restIndex = index; }
      (part[1] || []).forEach(function (path) { named[path] = true; });
    });
    function splitAt(path) {
      return Object.keys(named).some(function (other) { return other.indexOf(path + ".") === 0; });
    }
    // what no part names, at the depth where the parts split it
    function rest(from, prefix, into) {
      Object.keys(from).forEach(function (key) {
        var path = prefix + key;
        if (named[path]) { return; }
        if (splitAt(path) && from[key] && typeof from[key] === "object" && !Array.isArray(from[key])) {
          rest(from[key], path + ".", into);
        } else {
          copyContractPath(value, into, path);
        }
      });
    }
    return plan.map(function (part, index) {
      var piece = {};
      (part[1] || []).forEach(function (path) { copyContractPath(value, piece, path); });
      if (index === restIndex) { rest(value, "", piece); }
      return { name: name + "." + part[0], value: piece };
    });
  }

  function contractPartNames(name) {
    return (CONTRACT_PARTS[name] || []).map(function (part) { return name + "." + part[0]; });
  }

  // includeAllTypes: the component prototypes of AllTypes.json, whole prototypes per page, each page one answer.
  function allTypesPage(catalog, contractVersion, pageValue) {
    var asked = parseInt(String(pageValue == null ? "" : pageValue), 10);
    var number = isNaN(asked) ? 1 : asked;
    function answerOf(items, at, count) {
      var answer = { status: "ok", contractVersion: contractVersion, page: at, pages: count };
      if (at === 1) {
        answer.about = "The component prototypes of C8Oforms AllTypes.json, " + count + " pages of whole prototypes. The authoring contract comes by sections: nocode-form-contract-get without arguments gives its sectionIndex.";
      }
      answer.types = items.map(function (item) { return item.type; });
      answer.allTypes = items;
      if (at < count) {
        answer.next = "Ask nocode-form-contract-get with includeAllTypes:true, page:" + (at + 1) + " for the next prototypes.";
      }
      return answer;
    }
    var pages = [[]];
    catalog.forEach(function (item) {
      var current = pages[pages.length - 1];
      if (current.length && contractAnswerSize(answerOf(current.concat([item]), 1, 999)) > CONTRACT_ANSWER_ROOM) {
        pages.push([item]);
      } else {
        current.push(item);
      }
    });
    if (number < 1 || number > pages.length) {
      return { status: "invalid", contractVersion: contractVersion, page: number, pages: pages.length, message: "page must be 1 to " + pages.length + " with includeAllTypes:true." };
    }
    return answerOf(pages[number - 1], number, pages.length);
  }

  // The order of the sections of the whole contract: the agent guidance of this file and the sections of the C8Oforms of
  // the server where they always were; a section a newer C8Oforms adds comes after them.
  var CONTRACT_SECTION_ORDER = ["format", "intent", "contractVersion", "contextualDefaults", "creationLifecycle", "editingLifecycle", "bindingValidation",
    "forbiddenFields", "rootFields", "mediaSupport", "generationQuality", "pageFields", "commonFieldFields", "styleObjectFields", "styleRendering",
    "conditionFields", "dynamicReferences", "componentAuthoring", "baserowShorthand", "baserowSources", "backendActions", "flowAuthoring", "editTool",
    "realWorldPatternsFromGestionDesCreches"];
  // The version of the guidance of this file, joined to the version of the contract of the C8Oforms of the server:
  // "mcp." and an FNV fingerprint of what this file serves (its guidance sections, the quick reference, the purposes and
  // parts of the sections). A fixed label stayed "mcp-2026-11-19" while the guidance changed in 0.3.0-beta.54 to 57, and
  // the Agent Bridge keeps the contract core it puts in the instructions by this version: an unchanged version kept the
  // old guidance there. Any change of the guidance now changes the version.
  var GUIDANCE_LABEL = "mcp";
  function mul32(a, b) {
    // exact 32-bit multiply without Math.imul (Rhino 1.7 has none)
    var aLow = a & 0xffff;
    var aHigh = (a >>> 16) & 0xffff;
    return (((aLow * b) >>> 0) + ((((aHigh * b) & 0xffff) << 16) >>> 0)) >>> 0;
  }
  function fnv1a(text, seed) {
    var hash = seed >>> 0;
    for (var i = 0; i < text.length; i++) {
      hash = mul32((hash ^ (text.charCodeAt(i) & 0xffff)) >>> 0, 0x01000193);
    }
    var hex = (hash >>> 0).toString(16);
    return "00000000".substring(hex.length) + hex;
  }
  function guidanceVersion(forms) {
    var text = JSON.stringify([guidanceSections(forms), quickReferenceContract(forms), GUIDANCE_SECTION_PURPOSES, GUIDANCE_CONTRACT_PARTS].concat(WEB_SERVICE_GUIDANCE));
    return GUIDANCE_LABEL + "." + fnv1a(text, 0x811c9dc5) + fnv1a(text, 0x9e3779b9);
  }
  C8O.nocodeForms.guidanceVersion = guidanceVersion;

  // The contract of the C8Oforms of the server with the guidance of this file, as one object in the order above.
  function authoringContract(forms) {
    var guidance = guidanceSections(forms);
    var sections = forms.sections || {};
    var out = {};
    CONTRACT_SECTION_ORDER.forEach(function (key) {
      if (key === "contractVersion") { out.contractVersion = forms.version + "+" + guidanceVersion(forms); }
      else if (hasOwn(guidance, key)) { out[key] = guidance[key]; }
      else if (hasOwn(sections, key)) { out[key] = sections[key]; }
    });
    Object.keys(sections).forEach(function (key) {
      if (!hasOwn(out, key) && key !== "reducedSample" && key !== "example") { out[key] = sections[key]; }
    });
    return out;
  }

  // The purposes and parts of the sections: this file's, then those of the C8Oforms of the server.
  function useFormsSections(forms) {
    CONTRACT_SECTION_PURPOSES = clone(GUIDANCE_SECTION_PURPOSES, {});
    Object.keys(forms.sectionPurposes || {}).forEach(function (key) { CONTRACT_SECTION_PURPOSES[key] = forms.sectionPurposes[key]; });
    CONTRACT_PARTS = clone(GUIDANCE_CONTRACT_PARTS, {});
    Object.keys(forms.sectionParts || {}).forEach(function (key) { CONTRACT_PARTS[key] = forms.sectionParts[key]; });
  }

  // The flow steps the C8Oforms of the server does not write, with their reason: its table unwrittenFlowElements when its
  // contract gives one, else the actions of its No Code Studio palette (AllTypes.json, cat "action") its contract types
  // leave out. Never a list of this file: what a C8Oforms writes changes with its version (modals and their steps since
  // contract v32, 2.3), and a list here said a modal could not be written to an agent of a C8Oforms that writes them.
  var UNWRITTEN_STEP_REASON = "not written by the tools of this C8Oforms: No Code Studio writes it";
  // The section unwritten of the contract (C8Oforms 2.3): { components: { type: reason }, settings: { path as No Code
  // Studio saves it, as config.boxStyle.iconGap: reason }, flowElements: { type: reason } }; null when it has none.
  function unwrittenSection(forms) {
    var section = forms && forms.sections && forms.sections.unwritten;
    if (!section || typeof section !== "object" || Array.isArray(section)) { section = forms && forms.unwritten; }
    return section && typeof section === "object" && !Array.isArray(section) ? section : null;
  }
  function unwrittenSteps(forms, options) {
    var section = unwrittenSection(forms);
    var table = section && section.flowElements ? section.flowElements : forms && forms.unwrittenFlowElements;
    if (table && typeof table === "object" && !Array.isArray(table)) {
      var given = {};
      Object.keys(table).forEach(function (type) { given[type] = trimmed(table[type]) || UNWRITTEN_STEP_REASON; });
      return given;
    }
    var written = {};
    ensureArray(forms && forms.types).forEach(function (type) { written[String(type)] = true; });
    var out = {};
    try {
      ensureArray((formsRun("catalog", {}, options || {}) || {}).catalog).forEach(function (item) {
        if (item && item.cat === "action" && item.type && !written[String(item.type)]) { out[String(item.type)] = UNWRITTEN_STEP_REASON; }
      });
    } catch (_noCatalog) {}
    return out;
  }
  C8O.nocodeForms.unwrittenSteps = unwrittenSteps;

  // The components and the settings the C8Oforms of the server does not write, from the section unwritten of its contract
  // (C8Oforms 2.3): components { type: reason }, settings { path as No Code Studio saves it: reason }. Without the
  // section, the component types of its palette (not its actions) that neither its types nor its componentAuthoring
  // name, and no setting: nothing guessed, never a list of this file.
  var UNWRITTEN_COMPONENT_REASON = "not written by the tools of this C8Oforms: No Code Studio writes it";
  var UNWRITTEN_SETTING_REASON = "not written by the tools of this C8Oforms: No Code Studio sets it";
  function reasonText(value, fallback) {
    var text = value && typeof value === "object" && !Array.isArray(value) ? trimmed(value.reason) : trimmed(value);
    return text || fallback;
  }
  function unwrittenComponents(forms, options) {
    var section = unwrittenSection(forms);
    var table = section ? section.components : null;
    if (table && typeof table === "object" && !Array.isArray(table)) {
      var given = {};
      Object.keys(table).forEach(function (type) { given[type] = reasonText(table[type], UNWRITTEN_COMPONENT_REASON); });
      return given;
    }
    var known = {};
    ensureArray(forms && forms.types).forEach(function (type) { known[String(type)] = true; });
    Object.keys((forms && forms.sections && forms.sections.componentAuthoring) || {}).forEach(function (type) { known[String(type)] = true; });
    var out = {};
    try {
      ensureArray((formsRun("catalog", {}, options || {}) || {}).catalog).forEach(function (item) {
        if (item && item.type && item.cat !== "action" && !known[String(item.type)]) { out[String(item.type)] = UNWRITTEN_COMPONENT_REASON; }
      });
    } catch (_noCatalog) {}
    return out;
  }
  // { path: reason } as the section gives it; a value that is itself a table is the settings of one component type.
  function unwrittenSettings(forms) {
    var section = unwrittenSection(forms);
    var table = section ? section.settings : null;
    var out = {};
    if (!table || typeof table !== "object" || Array.isArray(table)) { return out; }
    Object.keys(table).forEach(function (key) {
      var value = table[key];
      if (value && typeof value === "object" && !Array.isArray(value) && !hasOwn(value, "reason")) {
        out[key] = {};
        Object.keys(value).forEach(function (path) { out[key][path] = reasonText(value[path], UNWRITTEN_SETTING_REASON); });
      } else {
        out[key] = reasonText(value, UNWRITTEN_SETTING_REASON);
      }
    });
    return out;
  }
  // The setting of the section a key of a component names (its whole path, or its last part), null when none.
  function unwrittenSettingOf(settings, item, key) {
    var found = null;
    function match(path, reason) {
      if (!found && (path === key || String(path).split(".").pop() === key)) { found = { path: path, reason: reason }; }
    }
    Object.keys(settings || {}).forEach(function (entry) {
      var value = settings[entry];
      if (typeof value === "string") { match(entry, value); }
      else if (value && typeof value === "object" && (entry === String(item.type) || entry === "*")) { Object.keys(value).forEach(function (path) { match(path, value[path]); }); }
    });
    return found;
  }
  C8O.nocodeForms.unwrittenComponents = unwrittenComponents;
  C8O.nocodeForms.unwrittenSettings = unwrittenSettings;

  // What the C8Oforms of the server writes beyond its first contracts, read from the contract it serves (never from its
  // version number): columnFormats, the number format of a column of a grid or a card list (C8Oforms contract v91);
  // theme, the theme of the application (rootFields.theme, v93); pageHeader, the header a page draws itself
  // (pageFields.header, v94); productStyles, the ids of the ready-made styles of the product that follow the theme
  // (styleRendering.productStyles, v95, with the text classes of the theme); filterIfEmpty, what a filter condition does
  // while the field it reads is empty (ifEmpty "none" | "ignore" of baserowShorthand.filter, v107: from that contract on an
  // equality on a field written without it reads no row).
  C8O.nocodeForms.servedFeatures = function (options) {
    try {
      var forms = formsRun("contract", {}, options || {});
      var sections = forms && forms.sections && typeof forms.sections === "object" ? forms.sections : {};
      function part(name, key) { var section = sections[name]; return section && typeof section === "object" ? section[key] : null; }
      var product = part("styleRendering", "productStyles");
      var styles = product && Array.isArray(product.styles) ? product.styles.map(function (style) { return style && style.id ? String(style.id) : ""; }).filter(Boolean) : [];
      var theme = part("rootFields", "theme");
      var header = part("pageFields", "header");
      return {
        columnFormats: JSON.stringify(forms).indexOf("columnFormats") >= 0,
        theme: !!(theme && typeof theme === "object"),
        pageHeader: !!(header && typeof header === "object"),
        productStyles: styles,
        filterIfEmpty: /\bifEmpty\b/.test(String(part("baserowShorthand", "filter") || ""))
      };
    } catch (_noContract) {
      return {};
    }
  };

  // Whether a library is loaded on this server, read at each call (a library installed or removed counts at once): true,
  // false, or null when this runtime cannot tell. With a sequence, the library must have it.
  C8O.nocodeForms.projectLoaded = function (name, sequence) {
    var manager;
    try {
      manager = Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager;
      if (manager.existsProject(name) !== true) { return false; }
    } catch (_unknown) {
      return null;
    }
    try {
      var project = manager.getOriginalProjectByName(name, false);
      if (project == null) { return false; }
      return sequence ? project.getSequenceByName(sequence) != null : true;
    } catch (_notThere) {
      // getSequenceByName throws for a sequence the project does not have
      return false;
    }
  };
  function webServiceState() {
    var loaded = null;
    try { loaded = C8O.nocodeForms.projectLoaded(HTTP_LIBRARY, HTTP_CALL_SEQUENCE); } catch (_unknown) { loaded = null; }
    return loaded === true ? { installed: true, state: WEB_SERVICE_STATES.installed } :
      loaded === false ? { installed: false, state: WEB_SERVICE_STATES.missing } : { installed: null, state: WEB_SERVICE_STATES.unknown };
  }
  // Copies an object with key put after the key after (at the end when after is not there).
  function withKeyAfter(object, after, key, value) {
    var out = {};
    var placed = false;
    Object.keys(object).forEach(function (name) {
      if (name === key) { return; }
      out[name] = object[name];
      if (name === after) { out[key] = value; placed = true; }
    });
    if (!placed) { out[key] = value; }
    return out;
  }
  // The call of a web service in the sections of the C8Oforms of the server that do not name it (WEB_SERVICE_STEP), in the
  // parts an agent asks (flowAuthoring.steps, backendActions.catalog), with whether this server has the library.
  function withWebServiceStep(forms) {
    var sections = forms.sections || {};
    var state = null;
    var stateNow = function () { return state || (state = webServiceState()); };
    var flow = sections.flowAuthoring;
    if (flow && typeof flow === "object" && !Array.isArray(flow) && JSON.stringify(flow).indexOf(HTTP_CALL_ACTION) < 0) {
      var step = clone(WEB_SERVICE_STEP, {});
      var now = stateNow();
      step.installed = now.installed;
      step.state = now.state;
      flow = withKeyAfter(flow, "backendActions", "webService", step);
      flow.webServiceExample = clone(WEB_SERVICE_EXAMPLE, {});
      sections.flowAuthoring = flow;
      addContractPartKey("flowAuthoring", "steps", "webService", "backendActions");
      // the example in a part of its own, named in the index (the examples part has no room left)
      if (Array.isArray(CONTRACT_PARTS.flowAuthoring)) { CONTRACT_PARTS.flowAuthoring = CONTRACT_PARTS.flowAuthoring.concat([["webService", ["webServiceExample"]]]); }
    }
    var backend = sections.backendActions;
    var known = backend && typeof backend === "object" ? backend.knownNoCodeBackendActions : null;
    if (known && typeof known === "object" && !Array.isArray(known) && JSON.stringify(backend).indexOf(HTTP_CALL_ACTION) < 0) {
      var entry = clone(WEB_SERVICE_CATALOG, {});
      entry.installed = stateNow().installed;
      known.libraries = known.libraries && typeof known.libraries === "object" ? known.libraries : {};
      known.libraries[HTTP_CALL_ACTION] = entry;
      addContractPartKey("backendActions", "catalog", "knownNoCodeBackendActions.libraries");
    }
    Object.keys(WEB_SERVICE_PURPOSES).forEach(function (key) {
      if (CONTRACT_SECTION_PURPOSES[key] && !/HTTP|web service/i.test(CONTRACT_SECTION_PURPOSES[key])) { CONTRACT_SECTION_PURPOSES[key] += WEB_SERVICE_PURPOSES[key]; }
    });
  }
  // Names a key in a part of a section (CONTRACT_PARTS), after the key after (else last), when the section has that part.
  function addContractPartKey(section, partName, key, after) {
    var plan = CONTRACT_PARTS[section];
    var part = Array.isArray(plan) ? plan.filter(function (item) { return item[0] === partName; })[0] : null;
    if (!part || !Array.isArray(part[1]) || part[1].indexOf(key) >= 0) { return; }
    var keys = part[1].slice(0);
    var at = after ? keys.indexOf(after) : -1;
    keys.splice(at >= 0 ? at + 1 : keys.length, 0, key);
    part[1] = keys;
  }

  C8O.nocodeForms.contract = function (options) {
    var opts = options || {};
    var forms = formsRun("contract", {}, opts);
    forms.unwrittenSteps = unwrittenSteps(forms, opts);
    forms.unwrittenComponents = unwrittenComponents(forms, opts);
    forms.unwrittenSettings = unwrittenSettings(forms);
    useFormsSections(forms);
    withWebServiceStep(forms);
    var types = forms.types;
    var authoring = authoringContract(forms);
    var quickReference = quickReferenceContract(forms);
    var parts = { types: types, aliases: clone(forms.aliases, {}), reducedSample: forms.sections.reducedSample, quickReference: quickReference };
    Object.keys(authoring).forEach(function (key) { parts[key] = authoring[key]; });
    // The example application is a section: its nesting weighed 2 KB of the indented core.
    parts.example = forms.sections.example;
    // Asked alone, generationQuality (26 KB indented) would be spilled too: its style recipes are their own section.
    parts.generationQuality = {};
    Object.keys(authoring.generationQuality).forEach(function (key) { if (key !== "styles") { parts.generationQuality[key] = authoring.generationQuality[key]; } });
    parts.generationQuality.styles = "Ask sections:[\"styles\"] for the native style recipes.";
    parts.styles = authoring.generationQuality.styles;
    parts.generationSteps = { incrementalCreation: authoring.generationQuality.incrementalCreation, completion: authoring.generationQuality.completion };
    delete parts.generationQuality.incrementalCreation;
    delete parts.generationQuality.completion;
    parts.generationQuality.steps = "Ask sections:[\"generationSteps\"] for building in steps and the checks before delivery.";
    if (opts.includeAllTypes === true) {
      var catalog = formsRun("catalog", {}, opts);
      return allTypesPage(catalog.catalog, authoring.contractVersion, opts.page);
    }
    var asked = contractSectionList(opts.sections);
    var whole = asked.indexOf("all") >= 0;
    // what the C8Oforms of the server renders: styleModel, the keys and objects marked styleModel in the contract
    var capabilities = clone(forms.capabilities || {}, {});
    var sectionIndex = {};
    Object.keys(parts).forEach(function (key) {
      if (CONTRACT_INLINE_PARTS.indexOf(key) < 0) {
        var partNames = contractPartNames(key);
        sectionIndex[key] = (CONTRACT_SECTION_PURPOSES[key] || key) + " (" + Math.max(1, Math.round(JSON.stringify(parts[key]).length / 1000)) + " KB" +
          (partNames.length ? ", parts " + partNames.map(function (partName) { return partName.substring(key.length); }).join(" ") : "") + ")";
      }
    });
    if (asked.length && !whole) {
      var units = [];
      var unknown = [];
      var seen = {};
      var addUnit = function (unit) {
        if (!seen[unit.name]) { seen[unit.name] = true; units.push(unit); }
      };
      asked.forEach(function (name) {
        if (hasOwn(parts, name)) {
          var split = contractPartsOf(name, parts[name]);
          if (split) { split.forEach(addUnit); } else { addUnit({ name: name, value: parts[name] }); }
          return;
        }
        var parent = name.indexOf(".") > 0 ? name.substring(0, name.indexOf(".")) : "";
        var found = parent.length && hasOwn(parts, parent) ? (contractPartsOf(parent, parts[parent]) || []).filter(function (part) { return part.name === name; })[0] : null;
        if (found) { addUnit(found); } else { unknown.push(name); }
      });
      var answer = { status: unknown.length && !units.length ? "invalid" : "ok", contractVersion: authoring.contractVersion, sections: {} };
      var remaining = [];
      units.forEach(function (unit) {
        if (remaining.length) { remaining.push(unit.name); return; }
        answer.sections[unit.name] = unit.value;
        if (Object.keys(answer.sections).length > 1 && contractAnswerSize(answer) > CONTRACT_ANSWER_ROOM) {
          delete answer.sections[unit.name];
          remaining.push(unit.name);
        }
      });
      if (remaining.length) {
        answer.remaining = remaining;
        answer.next = "Ask nocode-form-contract-get with sections:" + JSON.stringify(remaining) + " for the rest, in its own call: one answer stays under " +
          CONTRACT_ANSWER_ROOM + " characters.";
      }
      if (unknown.length) {
        answer.unknownSections = unknown;
        answer.availableSections = [];
        Object.keys(parts).forEach(function (key) {
          answer.availableSections.push(key);
          contractPartNames(key).forEach(function (partName) { answer.availableSections.push(partName); });
        });
      }
      return answer;
    }
    if (!whole) {
      return {
        status: "ok",
        contractVersion: authoring.contractVersion,
        capabilities: capabilities,
        quickReference: parts.quickReference,
        types: types,
        aliases: parts.aliases,
        sectionIndex: sectionIndex,
        moreSections: "Ask nocode-form-contract-get with sections:[...] for what the task needs: generationQuality before generating an application, example for a small complete one, styles for style recipes, componentAuthoring or editTool for what this core omits. A section comes whole when asked by its name, a part by its dotted name (flowAuthoring.steps); what does not fit one answer is named in remaining: ask it next."
      };
    }
    var all = clone(authoring, {});
    all.quickReference = quickReferenceContract(forms);
    all.quickReference.example = forms.sections.example;
    return {
      status: "ok",
      project: opts.project || opts.projectName || "C8Oforms",
      allTypesPath: forms.allTypesPath,
      capabilities: capabilities,
      sectionIndex: sectionIndex,
      types: types,
      aliases: parts.aliases,
      authoringContract: all,
      reducedSample: parts.reducedSample,
      allTypes: null
    };
  };

  // nocode-form-compile: the reduced JSON compiled by the C8Oforms of the server, the tables named by path or id found in
  // the catalog of the user's no-code database.
  function compileReduced(reduced, options) {
    var opts = options || {};
    // a compilation writes a new form: nothing saved (stored null)
    var styleRepairs = [];
    repairStyleWords(reduced, styleRepairs, "reduced");
    writeSaveReferences(reduced, styleRepairs, "reduced");
    var compiled = withRepairs(formsRun("compile", { reduced: reduced, options: formsOptions(hasOwn(opts, "stored") ? opts : withOption(opts, "stored", null)) }, opts), reduced);
    if (styleRepairs.length && compiled && typeof compiled === "object") { compiled.repairs = ensureArray(compiled.repairs).concat(styleRepairs); }
    // a step only No Code Studio writes, in a creation or a compilation: the refusal says where the user adds it
    if (compiled && compiled.validation && compiled.form) { keepEditorFlowElements(compiled.validation, compiled.form, null, opts); }
    return compiled;
  }
  C8O.nocodeForms.compile = compileReduced;
  // nocode-form-validate (baserowLinks): the static checks, then, with the authenticated No Code account, the selects
  // written into a link_row column (read only: the fields of the written tables). A select the respondents of the
  // published form cannot read is an issue there, whoever wrote it; a save only reports one it leaves alone.
  C8O.nocodeForms.validate = function (form, options) {
    var answer = withRepairs(validateWithLinks(form, options), form);
    if (answer && answer.validation) { groupWarnings(answer.validation, form); }
    return answer;
  };
  function validateWithLinks(form, options) {
    var opts = options || {};
    if (opts.baserowLinks !== true || !form || typeof form !== "object") { return validateForm(form, opts); }
    var authentication = null;
    try { authentication = validateToken(opts); } catch (_authenticationError) { authentication = null; }
    var user = authentication && authentication.authenticated === true ? trimmed(authentication.user) : "";
    return withStructureWarnings(formsRun("validate", { form: form, options: formsOptions(opts, { baserowLinks: true, user: user }) }, opts,
      user ? { fieldsOf: tableFieldsReader(authentication) } : null), form);
  }
  C8O.nocodeForms.save = saveForm;
  C8O.nocodeForms.get = getForm;
  // the No Code user of the call: {authenticated, user} (nocode-form-preview-capture names the user of its request)
  C8O.nocodeForms.authentication = validateToken;
  // An object without one key, for the options cloned as JSON (the form read before an edit is not cloned with them).
  function withoutKey(value, key) {
    if (!value || typeof value !== "object" || !hasOwn(value, key)) { return value || {}; }
    var out = {};
    Object.keys(value).forEach(function (name) { if (name !== key) { out[name] = value[name]; } });
    return out;
  }

  // ---- CSS words in a box style (usage feedback 11/12) ---------------------------------------------------------------
  // verticalAlign takes start, center, end or stretch. An agent asked to put a button on the line of the field beside it
  // wrote the CSS word "bottom" on their row, was refused in an answer it did not read to the end, concluded that the
  // property did nothing and removed labels instead. The CSS words that mean one of the four values are written as that
  // value, in a box style only (boxStyle, its parts, layoutChildrenStyle, their screens and states), and the answer
  // says so (repairs); any other value is still refused, with the way to align the components of a row.
  var VERTICAL_ALIGN_WORDS = { top: "start", "flex-start": "start", bottom: "end", "flex-end": "end", middle: "center" };
  var BOX_STYLE_HOLDERS = { boxStyle: true, questionBoxStyle: true, componentBoxStyle: true, titleBoxStyle: true, layoutChildrenStyle: true };
  function repairStyleWords(value, repairs, at, inStyle, depth) {
    if (!value || typeof value !== "object" || (depth || 0) > 60) { return value; }
    if (Array.isArray(value)) {
      value.forEach(function (item, index) { repairStyleWords(item, repairs, at + "[" + index + "]", inStyle, (depth || 0) + 1); });
      return value;
    }
    Object.keys(value).forEach(function (key) {
      var item = value[key];
      if (inStyle && key === "verticalAlign" && typeof item === "string") {
        var word = VERTICAL_ALIGN_WORDS[trimmed(item).toLowerCase()];
        if (word) {
          value[key] = word;
          repairs.push({ code: "style_word_replaced", at: at + "." + key, message: "verticalAlign " + JSON.stringify(item) + " was written " + JSON.stringify(word) + ": it takes start, center, end or stretch, not the CSS words" });
        }
        return;
      }
      repairStyleWords(item, repairs, at + "." + key, inStyle || BOX_STYLE_HOLDERS[key] === true, (depth || 0) + 1);
    });
    return value;
  }
  C8O.nocodeForms.repairStyleWords = repairStyleWords;
  // saveTo.values { formula: "<name>", path } and { step: "<name>", path }: the value a formula or a step of the flow gave,
  // written as the reference No Code Studio resolves at run time, { value: "$$START<name>{...c8opath...}END<name>$$" },
  // whose name the tools then write as its id. The C8Oforms compiler takes a component, { field, path }, { user } or
  // { value } only: an agent wrote nine hidden fields and nine set_value steps to save the answer of a call (11/12).
  // path is read under the value, as in a {{ }} text: { step: "lookup", path: "document.object.title" }. Measured in the
  // viewer (C8Oforms 2.4, contract v122): both are read from their entry, c8opath value.<path>.
  var SAVE_VALUE_NAME = /^[A-Za-z_$][\w$]*$/;
  var SAVE_VALUE_PATH = /^[^"\\{}$]*$/;
  function saveValueReference(entry) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) { return null; }
    var kind = hasOwn(entry, "formula") ? "formula" : hasOwn(entry, "step") ? "step" : null;
    if (!kind) { return null; }
    var keys = Object.keys(entry).filter(function (key) { return key !== kind && key !== "path"; });
    var name = trimmed(entry[kind]);
    var path = Array.isArray(entry.path) ? entry.path.map(String).join(".") : trimmed(entry.path);
    if (keys.length || !SAVE_VALUE_NAME.test(name) || !SAVE_VALUE_PATH.test(path)) {
      return { error: "saveTo.values { " + kind + ", path } takes the name of a " + kind + " (letters, digits, _) and a path of keys under its value " +
        "(\"document.object.title\"), nothing else" };
    }
    // measured: a formula's key reads at value.<key> (c8opath "<key>" alone gives its whole value), "" its whole value;
    // a step at value.<path> (document.object.title alone gives "")
    var c8opath = path.length ? "value." + path : kind === "step" ? "value" : "";
    return { value: "$$START" + name + "{\"c8otype\":\"path\",\"c8opath\":\"" + c8opath + "\"}END" + name + "$$" };
  }
  function writeSaveReferences(value, repairs, at, depth) {
    if (!value || typeof value !== "object" || (depth || 0) > 60) { return value; }
    if (Array.isArray(value)) {
      value.forEach(function (item, index) { writeSaveReferences(item, repairs, at + "[" + index + "]", (depth || 0) + 1); });
      return value;
    }
    var save = value.saveTo;
    if (save && typeof save === "object" && save.values && typeof save.values === "object" && !Array.isArray(save.values)) {
      Object.keys(save.values).forEach(function (column) {
        var written = saveValueReference(save.values[column]);
        if (!written) { return; }
        if (written.error) { throw new Error(at + ".saveTo.values." + column + ": " + written.error); }
        save.values[column] = written;
      });
    }
    Object.keys(value).forEach(function (key) { writeSaveReferences(value[key], repairs, at + "." + key, (depth || 0) + 1); });
    return value;
  }
  C8O.nocodeForms.writeSaveReferences = writeSaveReferences;
  // The refusal of a vertical alignment says where the alignment of a row is written.
  var ROW_ALIGNMENT_WAY = "To put the components of a row on one line (a button beside an input), set boxStyle.verticalAlign on their layout, not on each of them: " +
    "\"end\" aligns their bottom edges, \"center\" their middles (generationQuality.actionBar.inlineField of nocode-form-contract-get).";
  function explainStyleIssues(validation) {
    ensureArray(validation && validation.issues).forEach(function (issue) {
      if (!issue || issue.code !== "invalid_style_value" || !/\/verticalAlign$/.test(String(issue.path || "")) || issue.way != null) { return; }
      issue.way = ROW_ALIGNMENT_WAY;
    });
    return validation;
  }

  // ---- a flow that exists is completed, never added again (usage feedback 11/12) -------------------------------------
  // The user had made an empty flow with its trigger in No Code Studio and asked the agent to wire it. add_flow with the
  // id of that flow answered "Duplicate flow id: <id>" and nothing else: the agent concluded that the tools cannot
  // complete a flow, added one of its own under another id and removed the user's. The refusal now names the flow the
  // form has and the operation that completes it.
  function flowTriggerWords(flow) {
    var types = [];
    ensureArray(flow && flow.triggers).forEach(function (trigger) {
      var type = trimmed(typeof trigger === "string" ? trigger : trigger && (trigger.type || trigger.on));
      if (type.length && types.indexOf(type) < 0) { types.push(type); }
    });
    return types;
  }
  function explainDuplicateFlows(validation, form, current) {
    ensureArray(validation && validation.issues).forEach(function (issue) {
      if (!issue || issue.code !== "duplicate_flow_id" || issue.way != null) { return; }
      var at = /^\/flows\/(\d+)$/.exec(String(issue.path || ""));
      var added = at ? ensureArray(form && form.flows)[Number(at[1])] : null;
      var id = added && added.id != null ? trimmed(added.id) : trimmed(String(issue.message || "").replace(/^Duplicate flow id:\s*/, ""));
      var existing = ensureArray(current && current.flows).filter(function (flow) { return flow && id.length && trimmed(flow.id) === id; })[0];
      if (!existing) { return; }
      var steps = flowSteps(existing.elements, [], 0).length;
      var triggers = flowTriggerWords(existing);
      issue.way = "The form already has the flow " + JSON.stringify(trimmed(existing.name) || id) + " with this id (" +
        (steps ? steps + " step" + (steps > 1 ? "s" : "") : "no step yet") + (triggers.length ? ", triggers: " + triggers.join(", ") : ", no trigger") +
        "): add_flow never replaces a flow. Complete that flow where it is: update_flow { flowId: " + JSON.stringify(id) +
        ", patch: { triggers: [...], elements: [...], name } } (patch.triggers is the whole list of its triggers, patch.elements the whole list of its steps), " +
        "or add_flow_element { flowId, element } for one more step. Never remove it to add another one in its place: its id and its name stay.";
    });
    return validation;
  }

  // update_flow merges its patch as C8Oforms stores it: steps written in the reduced shape ({ type: "push_page",
  // targetPage: "<page name>" }) were stored as given, then refused (invalid_flow_element_id, a navigation to ""). On a
  // flow without steps (the one a user just made in No Code Studio) the reduced steps of patch.elements are added
  // with add_flow_element, which compiles them; on a flow that has steps they are refused before anything is saved,
  // with the operations that change one step, since patch.elements replaces them all.
  function flowOfOperation(form, op) {
    var asked = [trimmed(op.flowId || op.id || (typeof op.flow === "string" ? op.flow : "")), trimmed(op.flowName || op.name)].filter(function (text) { return text.length > 0; });
    if (!asked.length) { return null; }
    var flows = ensureArray(form && form.flows).filter(function (flow) { return flow && typeof flow === "object"; });
    return flows.filter(function (flow) { return flow.id != null && asked.indexOf(trimmed(flow.id)) >= 0; })[0] ||
      flows.filter(function (flow) { return flow.name != null && asked.indexOf(trimmed(flow.name)) >= 0; })[0] || null;
  }
  function isSavedStep(step) {
    return isPlainObject(step) && step.id != null && isPlainObject(step.config);
  }
  // Tester feedback 2026-12-14-2 M4: the steps of a flow rewritten in one call were refused while the flow had steps, even
  // when the same call removed them first (remove_flow_element, then update_flow): the steps the earlier operations of the
  // call remove are no longer counted. update_flow { replace: true } removes the steps of the flow and adds the new ones in
  // the same call (one save, nothing saved if any is refused).
  function flowStepsLeft(flow, removed) {
    var byId = {};
    ensureArray(flow && flow.elements).forEach(function (element) { if (element && element.id != null) { byId[String(element.id)] = element; } });
    function gone(element, depth) {
      for (var at = element; at && depth < 30; depth++) {
        if (removed[String(at.id)] === true) { return true; }
        at = at.parentRef == null ? null : byId[String(at.parentRef)];
      }
      return false;
    }
    return ensureArray(flow && flow.elements).filter(function (element) { return element && element.id != null && !gone(element, 0); });
  }
  function removedStepId(flow, op) {
    var asked = [op.elementId, op.id, op.element, op.elementName, op.name].filter(function (value) { return value != null && (typeof value === "string" || typeof value === "number"); }).map(function (value) { return trimmed(value); });
    var steps = ensureArray(flow && flow.elements).filter(function (element) { return element && element.id != null; });
    var found = steps.filter(function (element) { return asked.indexOf(trimmed(element.id)) >= 0; })[0] ||
      steps.filter(function (element) { return element.name != null && asked.indexOf(trimmed(element.name)) >= 0; })[0];
    return found ? String(found.id) : null;
  }
  function expandFlowUpdates(operations, current, repairs) {
    var out = [];
    var removedByFlow = {};
    ensureArray(operations).forEach(function (op, index) {
      var action = isPlainObject(op) ? operationActionOf(op) : null;
      if (action === "remove_flow_element" || action === "delete_flow_element") {
        var fromFlow = flowOfOperation(current, op);
        var removedId = fromFlow ? removedStepId(fromFlow, op) : null;
        if (removedId) { (removedByFlow[String(fromFlow.id)] = removedByFlow[String(fromFlow.id)] || {})[removedId] = true; }
        out.push(op);
        return;
      }
      if (action !== "update_flow") { out.push(op); return; }
      var carrier = isPlainObject(op.patch) ? "patch" : isPlainObject(op.flowData) ? "flowData" : isPlainObject(op.flow) ? "flow" : null;
      var steps = carrier && Array.isArray(op[carrier].elements) ? op[carrier].elements : null;
      // #2227: replace is read at the root of the operation, and in the patch where an agent may put it
      var replace = op.replace === true || op[carrier] && op[carrier].replace === true;
      // #2227: steps as saved (id, config, parentRef, childrenRefs, as nocode-form-get flow shows them) are the whole new list
      // of the flow: C8Oforms stores them as given, in place of its steps. With replace: true they were refused, and the
      // refusal said to add replace: true. replace is taken out of the operation, as C8Oforms does not read it.
      if (steps && steps.length && steps.every(isSavedStep)) {
        if (replace) {
          var saved = clone(op, {});
          delete saved.replace;
          delete saved[carrier].replace;
          out.push(saved);
        } else {
          out.push(op);
        }
        return;
      }
      if (!steps || (!steps.length && !replace)) { out.push(op); return; }
      var flow = flowOfOperation(current, op);
      if (!flow) { out.push(op); return; }
      var at = "operations[" + index + "] (update_flow)";
      var label = JSON.stringify(trimmed(flow.name) || trimmed(flow.id));
      var left = flowStepsLeft(flow, removedByFlow[String(flow.id)] || {});
      var savedCount = steps.filter(isSavedStep).length;
      if (savedCount && savedCount < steps.length) {
        throw formsError("reduced_flow_elements", "Nothing was saved: " + at + ": " + carrier + ".elements mixes " + savedCount + " step" + (savedCount > 1 ? "s" : "") + " as saved (with id and config) and " +
          (steps.length - savedCount) + " in the reduced shape (type and its settings, without config). Write them all in one shape: all as saved, as nocode-form-get flow shows them " +
          "(they replace the steps of the flow " + label + " as given), or all in the reduced shape" + (left.length ? " with replace: true at the root of the operation (update_flow { flowId, replace: true, " + carrier + ": { elements: [...] } } removes its steps, then adds these)" : "") + ".");
      }
      if (!steps.every(isPlainObject) || (left.length && !replace)) {
        throw formsError("reduced_flow_elements", "Nothing was saved: " + at + ": " + carrier + ".elements replaces every step of the flow " + label +
          (left.length ? ", which has " + flowSteps(left, [], 0).length + " of them," : "") + " and takes steps as saved (with id and config, as nocode-form-get flow shows them). " +
          "To write all its steps again in this call, add replace: true (update_flow { flowId, replace: true, " + carrier + ": { elements: [...] } } removes its steps, then adds these, written in the reduced shape), or remove its steps first in the same call (remove_flow_element). " +
          "Else keep its steps and change one at a time: add_flow_element { flowId, element } adds a step written in the reduced shape, update_flow_element changes one, remove_flow_element removes one. " +
          "update_flow still takes " + carrier + ".triggers and " + carrier + ".name.");
      }
      var rest = clone(op, {});
      delete rest.replace;
      delete rest[carrier].replace;
      delete rest[carrier].elements;
      if (Object.keys(rest[carrier]).length) { out.push(rest); }
      // replace: the steps left, top-level ones (a block takes its own steps with it)
      var leftIds = {};
      left.forEach(function (step) { leftIds[String(step.id)] = true; });
      var removedNow = left.filter(function (step) { return step.parentRef == null || !leftIds[String(step.parentRef)]; });
      removedNow.forEach(function (step) { out.push({ action: "remove_flow_element", flowId: String(flow.id), elementId: String(step.id) }); });
      if (left.length) {
        var removedMap = removedByFlow[String(flow.id)] = removedByFlow[String(flow.id)] || {};
        removedNow.forEach(function (step) { removedMap[String(step.id)] = true; });
      }
      steps.forEach(function (step) { out.push({ action: "add_flow_element", flowId: String(flow.id), element: step }); });
      repairs.push({ code: "operation_rewritten", at: "operations[" + index + "]", message: "update_flow: the " + steps.length + " reduced step" + (steps.length > 1 ? "s" : "") + " of " + carrier +
        ".elements " + (steps.length > 1 ? "were" : "was") + " added to the flow " + label + (removedNow.length ? " after its " + left.length + " step" + (left.length > 1 ? "s were" : " was") + " removed (replace: true)" : ", which had none left,") +
        " with add_flow_element (update_flow stores steps as saved, add_flow_element compiles them)" });
    });
    return out;
  }
  C8O.nocodeForms.expandFlowUpdates = expandFlowUpdates;

  // ---- flow steps written in No Code Studio (usage feedback 18/11 and 24/11) -----------------------------------------
  // C8Oforms answers unsupported_flow_element for the steps its reduced contract does not write (unwrittenSteps: properties
  // set at run time; before contract v32, a modal or a side panel opened or closed), wherever they come from: one such step, added in No Code Studio,
  // made every later edit by the tools invalid, and the user had to take the steps out, edit, and put them back by hand.
  // A step the saved form already had, with the same type, is kept as the editor wrote it: its issue becomes a warning.
  // A new step of such a type, or a step whose type changed, is still refused.
  // unwritten_component and unwritten_setting: the codes of C8Oforms 2.3 for a component or a setting its contract does
  // not write (its section unwritten; a listed setting is refused, never dropped), on the model of unsupported_flow_element.
  var EDITOR_ONLY_ISSUE_CODES = ["unsupported_flow_element", "unwritten_component", "unwritten_setting"];
  function flowElementsById(form) {
    var byId = {};
    ensureArray(form && form.flows).forEach(function (flow) {
      ensureArray(flow && flow.elements).forEach(function (element) { if (element && element.id != null) { byId[String(element.id)] = element; } });
    });
    return byId;
  }
  // The flow steps of No Code Studio: the actions of its palette (AllTypes.json, cat "action"), read from the C8Oforms of
  // the server once per call that needs them; null when the catalog cannot be read.
  function editorStepTypes(options) {
    try {
      var types = {};
      ensureArray((formsRun("catalog", {}, options || {}) || {}).catalog).forEach(function (item) {
        if (item && item.cat === "action" && item.type) { types[String(item.type)] = true; }
      });
      return types;
    } catch (_noCatalog) {
      return null;
    }
  }
  // A step by its name, or by its type when its name is the one the editor generates (toast1800000000011).
  function stepLabel(element) {
    var name = element && element.name != null ? String(element.name) : "";
    if (!name.length || name === String(element.type) + String(element.id) || /^[a-z_]+\d{9,}$/.test(name)) { return "the " + element.type + " step"; }
    return "«" + name + "»";
  }
  // A new step of a type No Code Studio has and the C8Oforms of the server does not write (unwrittenSteps): on test-nocode
  // (26/11) an agent refused close_overlay put a push_page __c8o_back instead and called it the supported way, which leaves
  // the page (the modal closes only as a side effect, without its closing flow) and does nothing without a previous page.
  // C8Oforms words the refusal, with its reason when it gives one (quoted as it is, never reworded); the MCP adds what
  // it does not say: ask the user to add the step in No Code Studio, where, and never replace it.
  // The steps the C8Oforms of the server writes (flowAuthoring.elementTypes of its contract); null when it does not say.
  function writtenStepTypes(options) {
    try {
      var forms = formsRun("contract", {}, options || {});
      var flow = forms && forms.sections && forms.sections.flowAuthoring;
      var types = ensureArray(flow && flow.elementTypes).map(function (type) { return String(type); });
      return types.length ? types : null;
    } catch (_noContract) {
      return null;
    }
  }
  var SERVER_CALL_WAY = "A call to a server (a row of the no-code database, an e-mail, an HTTP API, a sequence of a library) is a submit step with actions, " +
    "never a step type of its own: generationQuality.data.serverCalls.";
  function explainEditorOnlySteps(refused, options) {
    if (!refused.length) { return; }
    var editorTypes = editorStepTypes(options);
    refused.forEach(function (entry) {
      var element = entry.element;
      var type = String(element.type);
      if (editorTypes && !editorTypes[type]) {
        // a name No Code Studio does not have either: the steps there are, and how a flow calls a server (11/12: an agent
        // asked for a call to an HTTP API tried fifteen names, http_call, api_call, fetch..., one refusal each)
        var known = writtenStepTypes(options);
        if (known) {
          entry.issue.message = "Unsupported flow element: " + type + ". " + type + " is not a step of a flow: the steps are " + known.join(", ") +
            " (flowAuthoring of nocode-form-contract-get). " + SERVER_CALL_WAY;
          entry.issue.knownSteps = known;
        }
        return;
      }
      var flow = entry.flow;
      var flowLabel = flow.name ? "«" + flow.name + "» (" + flow.id + ")" : String(flow.id);
      var previous = entry.elementIndex > 0 ? ensureArray(flow.elements)[entry.elementIndex - 1] : null;
      var where = "flow " + flowLabel + ", step " + (entry.elementIndex + 1) + (previous ? ", after " + stepLabel(previous) : ", first step");
      var said = trimmed(entry.issue.message);
      var reason = trimmed(entry.issue.reason);
      var why = reason.length ? (said.indexOf(reason) >= 0 ? "" : " Reason: " + reason + (/[.!?]$/.test(reason) ? "" : ".")) :
        " " + type + " is a step of No Code Studio that the tools of this C8Oforms do not write.";
      entry.issue.message = (said.length ? said.replace(/([^.!?])$/, "$1.") : "Unsupported flow element: " + type + ".") + why +
        " Ask the user to add it" + (/No Code Studio/.test(reason) || /No Code Studio/.test(said) ? "" : " in No Code Studio") + ", in " + where +
        ". Never replace it with a navigation (push_page, __c8o_back included) or another step: " +
        "they do not do what it does (a page change, for one, closes a modal or a side panel only as a side effect, without its closing flow, and does nothing without a previous page).";
      entry.issue.addInNoCodeStudio = { type: type, flow: flow.name || String(flow.id), flowId: flow.id, position: entry.elementIndex + 1,
        after: previous ? stepLabel(previous).replace(/^«|»$/g, "") : null };
    });
  }
  // ---- a component or a setting only No Code Studio writes (C8Oforms 2.3, table unwritten) --------------------------
  // The value at a dotted path of a component (config.iconGap), undefined when it has none.
  function valueAtPath(item, path) {
    var value = item;
    String(path || "").split(".").filter(function (key) { return key.length; }).forEach(function (key) {
      value = value != null && typeof value === "object" ? value[key] : undefined;
    });
    return value;
  }
  // What an unwritten_component or unwritten_setting issue is about, from its path: a component (/formulaire/<i>), a page
  // (/pages/<i>) or the form itself (its root: /i18n, /config/anonym_resp_auth, type "form"), with the matching part of
  // the form as saved (by id, by pageTechName, the form); null when the path names none of them.
  function unwrittenOwner(issue, form, current) {
    var path = String(issue.path || "");
    var at = /^\/formulaire\/(\d+)(\/(.*))?$/.exec(path);
    if (at) {
      var item = ensureArray(form && form.formulaire)[Number(at[1])];
      if (!item) { return null; }
      return { kind: "component", item: item, saved: current && item.id != null ? componentsById(current)[String(item.id)] || null : null, rest: at[3] || "" };
    }
    at = /^\/pages\/(\d+)(\/(.*))?$/.exec(path);
    if (at) {
      var page = ensureArray(form && form.pages)[Number(at[1])];
      if (!page) { return null; }
      var savedPage = current ? ensureArray(current.pages).filter(function (candidate) { return candidate && String(candidate.pageTechName) === String(page.pageTechName); })[0] || null : null;
      return { kind: "page", item: page, saved: savedPage, rest: at[3] || "" };
    }
    if (issue.code === "unwritten_setting" && /^\/[^/]/.test(path)) { return { kind: "form", item: form || {}, saved: current || null, rest: path.substring(1) }; }
    return null;
  }
  // The dotted path of a setting: the one the issue gives, else the rest of its JSON pointer (config/iconGap: config.iconGap).
  function settingPathOf(issue, owner) {
    var given = trimmed(issue.setting);
    if (given.length) { return given; }
    return owner && owner.rest ? owner.rest.split("/").join(".") : "";
  }
  function pageNameOf(form, item) {
    var tech = rootPageOf(componentsById(form), item);
    var page = ensureArray(form && form.pages).filter(function (candidate) { return candidate && String(candidate.pageTechName) === String(tech); })[0];
    return page ? String(page.name || page.pageTechName) : (tech != null ? String(tech) : "");
  }
  // Where the user does it, in words and in fields: the page and the component, the page alone, or the form's settings.
  function unwrittenPlace(owner, form, setting, type) {
    // the type C8Oforms names (modal), else the type as saved (layout), else page or form
    var place = { type: trimmed(type) || (owner.kind === "component" ? String(owner.item.type) : owner.kind) };
    var words;
    if (owner.kind === "component") {
      place.page = pageNameOf(form, owner.item);
      place.component = owner.item.name;
      // "as component" names the component the user adds; one the form already has is named as it is
      words = "on page «" + place.page + "», " + (setting.length || owner.saved ? "component «" + owner.item.name + "»" : "as component «" + owner.item.name + "»");
    } else if (owner.kind === "page") {
      place.page = String(owner.item.name || owner.item.pageTechName);
      words = "in the settings of page «" + place.page + "»";
    } else {
      words = "in the settings of the form";
    }
    if (setting.length) { place.setting = setting; words += ", setting " + setting; }
    return { fields: place, words: words };
  }
  var NO_APPROXIMATION = "Never replace it with an approximation: another component, a style or HTML, or a navigation.";
  // What the user does in No Code Studio: change what the form as saved already has, else add a component or set a setting.
  function unwrittenVerb(owner, setting) {
    if (setting.length) { return owner.saved && valueAtPath(owner.saved, setting) !== undefined ? "change it" : "set it"; }
    return owner.saved ? "change it" : "add it";
  }
  // "Ask the user to add it in No Code Studio", without "in No Code Studio" when the reason of C8Oforms already says it.
  function askTheUser(verb, reason, said, where) {
    var named = /No Code Studio/.test(reason) || /No Code Studio/.test(said);
    return " Ask the user to " + verb + (named ? "" : " in No Code Studio") + ", " + where + ". " + NO_APPROXIMATION;
  }
  // A new component, or a new or changed setting, the C8Oforms of the server does not write: its refusal first, as it
  // gives it, its reason quoted once as it is; then whom to ask, where (page, component, setting), and no approximation.
  function explainEditorOnlyComponents(refused, form) {
    refused.forEach(function (entry) {
      var issue = entry.issue;
      var owner = entry.owner;
      var setting = issue.code === "unwritten_setting" ? settingPathOf(issue, owner) : "";
      var place = unwrittenPlace(owner, form, setting, issue.type);
      var said = trimmed(issue.message);
      var reason = trimmed(issue.reason);
      var subject = owner.kind === "component" ? "a " + owner.item.type : "the " + owner.kind;
      var why = reason.length ? (said.indexOf(reason) >= 0 ? "" : " Reason: " + reason + (/[.!?]$/.test(reason) ? "" : ".")) :
        " It is " + (setting.length ? "the setting " + setting + " of " + subject : subject) + ", which No Code Studio writes and the tools of this C8Oforms do not.";
      issue.message = (said.length ? said.replace(/([^.!?])$/, "$1.") : (setting.length ? "Unwritten setting: " + setting : "Unwritten component: " + owner.item.type) + ".") + why +
        askTheUser(unwrittenVerb(owner, setting), reason, said, place.words);
      issue.addInNoCodeStudio = place.fields;
    });
  }
  function keepEditorFlowElements(validation, form, current, options) {
    if (!validation || !Array.isArray(validation.issues) || !validation.issues.length) { return validation; }
    // every validation a tool answers passes here: the refusal of a style value gets its way too
    explainStyleIssues(validation);
    explainDuplicateFlows(validation, form, current);
    var before = current ? flowElementsById(current) : {};
    var kept = [];
    var refused = [];
    var refusedComponents = [];
    validation.issues = validation.issues.filter(function (issue) {
      if (!issue || EDITOR_ONLY_ISSUE_CODES.indexOf(issue.code) < 0) { return true; }
      if (issue.code === "unwritten_component" || issue.code === "unwritten_setting") {
        var owner = unwrittenOwner(issue, form, current);
        if (!owner) { return true; }
        var setting = issue.code === "unwritten_setting" ? settingPathOf(issue, owner) : "";
        var saved = owner.saved;
        var same = !!saved && (owner.kind !== "component" || saved.type === owner.item.type) && (setting.length ?
          valueAtPath(saved, setting) !== undefined && JSON.stringify(valueAtPath(saved, setting)) === JSON.stringify(valueAtPath(owner.item, setting)) :
          JSON.stringify(saved.config || null) === JSON.stringify(owner.item.config || null));
        if (!same) {
          refusedComponents.push({ issue: issue, owner: owner });
          return true;
        }
        var where = owner.kind === "component" ? "Page " + pageNameOf(form, owner.item) + ": " : owner.kind === "page" ? "Page " + (owner.item.name || owner.item.pageTechName) + ": " : "Form: ";
        var whose = owner.kind === "component" ? " of " + owner.item.name + " (" + owner.item.type + ")" : owner.kind === "page" ? " of the page" : " of the form";
        kept.push(setting.length ? {
          code: "editor_setting_kept",
          message: where + "the setting " + setting + whose + " was set in No Code Studio and the tools of this C8Oforms do not write it: kept as it is, not checked. Change it in No Code Studio.",
          path: String(issue.path)
        } : {
          code: "editor_component_kept",
          message: where + "the component " + owner.item.name + " (" + owner.item.type + ") was written in No Code Studio and the tools of this C8Oforms do not write it: kept as it is, not checked. Change it in No Code Studio.",
          path: String(issue.path)
        });
        return false;
      }
      var at = /^\/flows\/(\d+)\/elements\/(\d+)(\/|$)/.exec(String(issue.path || ""));
      var flow = at ? ensureArray(form && form.flows)[Number(at[1])] : null;
      var element = flow ? ensureArray(flow.elements)[Number(at[2])] : null;
      var saved = element && element.id != null ? before[String(element.id)] : null;
      if (!saved || saved.type !== element.type) {
        if (flow && element && element.type) { refused.push({ issue: issue, flow: flow, element: element, elementIndex: Number(at[2]) }); }
        return true;
      }
      kept.push({
        code: "editor_flow_element_kept",
        message: "Flow " + (flow.name || flow.id) + ": the step " + (element.name || element.id) + " (" + element.type + ") was written in No Code Studio and the tools do not write this type: kept as it is, not checked. Change it in No Code Studio.",
        path: String(issue.path).replace(/\/type$/, "")
      });
      return false;
    });
    explainEditorOnlySteps(refused, options);
    explainEditorOnlyComponents(refusedComponents, form);
    if (kept.length) {
      validation.warnings = ensureArray(validation.warnings).concat(kept);
      validation.issueCount = validation.issues.length;
      validation.warningCount = validation.warnings.length;
      validation.valid = validation.issueCount === 0;
    }
    return validation;
  }
  C8O.nocodeForms.keepEditorFlowElements = keepEditorFlowElements;

  // ---- the warnings of an edit (usage feedback 18/11 and 24/11) -------------------------------------------------------
  // Each edit of a large application answered its 69 to 95 warnings, nearly all the same (a runtime check of each computed
  // field, a submit without a required check on each button): the one the edit had just brought was lost among them. An
  // edit answers the warnings it brought and those of what it changed, with the count of the others by code.
  // Whatever their number (11/12): under 10 warnings an edit still answered them all, and each of 7 edits of one turn
  // repeated the same 8 warnings of buttons and fields it had not touched (test-nocode).
  var WARNING_GROUP_FROM = 6;
  // A warning's place by the id of its component, flow or page, the same in the form before and after the edit (an
  // index moves when a component is added before it).
  function warningAnchor(form, path) {
    var p = String(path || "");
    var m = /^\/formulaire\/(\d+)(.*)$/.exec(p);
    if (m) { var item = ensureArray(form && form.formulaire)[Number(m[1])]; return item && item.id != null ? { owner: "c:" + item.id, at: "c:" + item.id + m[2] } : { owner: p, at: p }; }
    m = /^\/flows\/(\d+)(.*)$/.exec(p);
    if (m) { var flow = ensureArray(form && form.flows)[Number(m[1])]; return flow && flow.id != null ? { owner: "f:" + flow.id, at: "f:" + flow.id + m[2] } : { owner: p, at: p }; }
    m = /^\/pages\/(\d+)(.*)$/.exec(p);
    if (m) { var page = ensureArray(form && form.pages)[Number(m[1])]; return page && page.pageTechName != null ? { owner: "p:" + page.pageTechName, at: "p:" + page.pageTechName + m[2] } : { owner: p, at: p }; }
    return { owner: p, at: p };
  }
  function warningKey(form, warning) {
    return String(warning.code) + "|" + warningAnchor(form, warning.path).at + "|" + String(warning.message);
  }
  // The components, flows and pages the edit added or changed, by anchor owner.
  function changedOwners(before, after) {
    var changed = {};
    function compare(list, oldList, prefix, idKey) {
      var old = {};
      ensureArray(oldList).forEach(function (item) { if (item && item[idKey] != null) { old[String(item[idKey])] = JSON.stringify(item); } });
      ensureArray(list).forEach(function (item) {
        if (item && item[idKey] != null && old[String(item[idKey])] !== JSON.stringify(item)) { changed[prefix + item[idKey]] = true; }
      });
    }
    compare(after && after.formulaire, before && before.formulaire, "c:", "id");
    compare(after && after.flows, before && before.flows, "f:", "id");
    compare(after && after.pages, before && before.pages, "p:", "pageTechName");
    return changed;
  }
  function focusWarnings(saved, before, options) {
    var validation = saved && saved.validation;
    var after = saved && saved.form;
    if (!validation || !Array.isArray(validation.warnings) || !validation.warnings.length || !before || !after) { return saved; }
    var changed = changedOwners(before, after);
    // every warning is on what the write changed, or about the save itself: nothing to compare with
    if (validation.warnings.every(function (item) { return !item || changed[warningAnchor(after, item.path).owner] || SAVE_TIME_WARNING_CODES.indexOf(item.code) >= 0; })) { return saved; }
    var previous = {};
    try {
      ensureArray(validateForm(before, withOption(withoutKey(options, "currentForm"), "stored", before)).validation.warnings).forEach(function (item) { if (item) { previous[warningKey(before, item)] = true; } });
    } catch (_noPreviousWarnings) {
      return saved;
    }
    var shown = [];
    var others = {};
    var otherCount = 0;
    validation.warnings.forEach(function (item) {
      if (!item) { return; }
      if (!previous[warningKey(after, item)] || changed[warningAnchor(after, item.path).owner] || SAVE_TIME_WARNING_CODES.indexOf(item.code) >= 0) {
        shown.push(item);
        return;
      }
      otherCount++;
      others[item.code] = (others[item.code] || 0) + 1;
    });
    if (!otherCount) { return saved; }
    validation.warnings = shown;
    validation.warningCount = shown.length;
    validation.otherWarnings = {
      count: otherCount,
      byCode: others,
      note: "Warnings the form already had, on components, flows and pages this write did not change: not listed, nothing to do about them for this write. nocode-form-get warnings:true lists them all (with component, page or flow: those of these parts)."
    };
    return saved;
  }

  // The same warning on many components (a runtime check of each computed field): its first occurrences, then one entry
  // with the count and the components, flows or pages of the others.
  function groupWarnings(validation, form) {
    if (!validation || !Array.isArray(validation.warnings) || validation.warnings.length < WARNING_GROUP_FROM) { return validation; }
    var byCode = {};
    validation.warnings.forEach(function (item) { if (item && item.code) { byCode[item.code] = (byCode[item.code] || 0) + 1; } });
    var seen = {};
    var groups = {};
    var out = [];
    var byId = componentsById(form);
    var flows = {};
    ensureArray(form && form.flows).forEach(function (flow) { if (flow && flow.id != null) { flows[String(flow.id)] = flow; } });
    validation.warnings.forEach(function (item) {
      if (!item || !item.code || byCode[item.code] < WARNING_GROUP_FROM) { out.push(item); return; }
      seen[item.code] = (seen[item.code] || 0) + 1;
      if (seen[item.code] <= 2) { out.push(item); return; }
      if (!groups[item.code]) {
        groups[item.code] = { code: item.code, count: 0, message: "The same warning on " + (byCode[item.code] - 2) + " more: the first ones above say what it is.", on: [] };
        out.push(groups[item.code]);
      }
      var group = groups[item.code];
      group.count++;
      var owner = warningAnchor(form, item.path).owner;
      var name = /^c:/.test(owner) && byId[owner.substring(2)] ? byId[owner.substring(2)].name : /^f:/.test(owner) && flows[owner.substring(2)] ? flows[owner.substring(2)].name || owner.substring(2) : owner.replace(/^[cfp]:/, "");
      if (group.on.length < 40 && group.on.indexOf(name) < 0) { group.on.push(name); }
    });
    validation.warnings = out;
    return validation;
  }
  C8O.nocodeForms.groupWarnings = groupWarnings;

  function attachSavedForm(saved, candidate, options) {
    if (saved.saved !== true) { saved.form = candidate; return saved; }
    var result = saved.response || {};
    var id = result.id || candidate._id;
    // The persisted API document can differ from the compiled one (ids, media,
    // page flags). Never report an unsaved snapshot as a verified saved form.
    var currentForm = options && options.currentForm;
    var readOptions = clone(withoutKey(options, "currentForm"), {});
    delete readOptions.rev;
    try {
      var actual = id ? getForm(String(id), readOptions) : null;
      if (actual && String(actual._id) === String(id)) {
        saved.form = actual;
        saved.readbackVerified = true;
        var savedWarnings = saveTimeWarnings(saved.validation);
        saved.validation = keepEditorFlowElements(validateForm(actual, currentForm ? withOption(readOptions, "stored", currentForm) : readOptions).validation, actual, currentForm, readOptions);
        keepSaveTimeWarnings(saved.validation, savedWarnings);
        return saved;
      }
    } catch (_readbackError) {}
    saved.form = clone(candidate, {});
    if (id) { saved.form._id = id; }
    if (result.rev) { saved.form._rev = result.rev; }
    saved.readbackVerified = false;
    saved.validation.warnings.push({ code: "saved_form_readback_unavailable", message: "Save succeeded but readback could not be verified. Re-read this id; do not retry create.", path: "" });
    saved.validation.warningCount = saved.validation.warnings.length;
    return saved;
  }

  // The warnings of a save about what it changed or read from Baserow (the link_row selects it rewrote or reports, the
  // columns it added to a select): the static validation of the read-back form cannot find them again.
  var SAVE_TIME_WARNING_CODES = ["link_row_select_value_rewritten", "link_row_select_value", "link_row_select_table", "select_columns_completed", "plain_labels_converted", "primary_field_not_filled", "inputs_not_saved", "map_marker_column_type", "column_left_save"];
  function saveTimeWarnings(validation) {
    return (validation && Array.isArray(validation.warnings) ? validation.warnings : []).filter(function (item) { return item && SAVE_TIME_WARNING_CODES.indexOf(item.code) >= 0; });
  }
  function keepSaveTimeWarnings(validation, warnings) {
    if (!validation || !warnings.length) { return; }
    var seen = {};
    validation.warnings = Array.isArray(validation.warnings) ? validation.warnings : [];
    validation.warnings.forEach(function (item) { if (item) { seen[item.code + "|" + item.path] = true; } });
    warnings.forEach(function (item) { if (!seen[item.code + "|" + item.path]) { validation.warnings.push(item); } });
    validation.warningCount = validation.warnings.length;
  }


  function finalizeBaserowBindings(saved, options, expectedCount, newForm) {
    var id = saved.form && saved.form._id || saved.response && saved.response.id;
    function pending(code) {
      saved.status = "partial";
      saved.bindingFinalization = {
        status: "pending", code: code, bindingCount: expectedCount,
        message: "The form is already saved but Baserow identity finalization is not verified. Do not call create again. Resume finalization on this same id.",
        recovery: id ? { tool: "nocode-form-edit", id: String(id), operations: [{ action: "finalize_baserow_bindings" }] } : null
      };
      return saved;
    }
    if (!expectedCount) {
      saved.bindingFinalization = { status: "not_required", bindingCount: 0 };
      return saved;
    }
    if (!id || saved.readbackVerified !== true) { return pending("saved_form_readback_unavailable"); }
    var authentication = saved.authentication || {};
    var user = authentication.authenticated === true ? trimmed(authentication.user) : "";
    // This recovery operation is limited to the creator: never reassign a
    // collaborator's Baserow account to the current caller.
    if (!user || trimmed(saved.form.creator) !== user) { return pending("binding_owner_not_verified"); }
    var rewritten = formsRun("finalizeBindings", { form: saved.form, id: String(id), user: user, newForm: newForm === true, expectedCount: expectedCount }, options);
    if (rewritten.code) { return pending(rewritten.code); }
    var candidate = rewritten.form;
    var changed = rewritten.changed === true;
    if (changed) {
      var finalOptions = clone(options || {}, {});
      delete finalOptions.thumbnailImage;
      delete finalOptions.rev;
      finalOptions.keptReferenceTokens = rewritten.keptReferenceTokens;
      try {
        // A fresh revision check prevents knowingly overwriting an intervening
        // editor save. The existing Forms API remains the only write path.
        var latest = getForm(String(id), finalOptions);
        if (!latest || String(latest._id) !== String(id) || latest._rev !== candidate._rev) { return pending("form_changed_before_finalization"); }
        // the second save of a creation writes over the first one: the form as saved is that one
        finalOptions.stored = latest;
        var finalized = saveForm(candidate, finalOptions);
        if (!finalized || finalized.saved !== true) { return pending(finalized && finalized.status === "conflict" ? "form_changed_before_finalization" : "binding_save_failed"); }
        // Keep the successful second revision even if its readback fails.
        saved.response = finalized.response;
        // What the first save rewrote is no longer there to see in the second one.
        var firstSaveWarnings = saveTimeWarnings(saved.validation);
        saved.validation = finalized.validation;
        keepSaveTimeWarnings(saved.validation, firstSaveWarnings);
        attachSavedForm(saved, candidate, finalOptions);
      } catch (_finalizationError) {
        return pending("binding_finalization_failed");
      }
    }
    if (saved.readbackVerified !== true || String(saved.form._id) !== String(id)) { return pending("binding_readback_unavailable"); }
    if (formsRun("verifyBindings", { form: saved.form, id: String(id), user: user, expectedCount: expectedCount }, options).verified !== true) { return pending("binding_verification_failed"); }
    saved.status = "ok";
    saved.bindingFinalization = { status: "ready", bindingCount: expectedCount };
    return saved;
  }

  function resumeBaserowFinalization(id, options) {
    var opts = clone(options || {}, {});
    delete opts.rev;
    var authentication = validateToken(opts);
    if (!authentication || authentication.authenticated !== true) { return { status: "auth_required", saved: false, authentication: authentication }; }
    var form = getForm(id, opts);
    if (!form || !form._id) { return form; }
    var bindingCount = formBindingCount(form, opts);
    if (!bindingCount) { return { status: "invalid", saved: false, error: { code: "no_baserow_bindings", message: "No Baserow bindings remain on this form. Inspect the saved form; finalization cannot reconstruct missing business connections." } }; }
    var saved = { status: "ok", saved: true, form: form, response: { id: form._id, rev: form._rev }, authentication: authentication, readbackVerified: true, validation: validateForm(form, opts).validation };
    return finalizeBaserowBindings(saved, opts, bindingCount, false);
  }

  function saveEditedForm(current, edited, options) {
    var opts = clone(options || {}, {});
    var authentication = validateToken(opts);
    if (!authentication || authentication.authenticated !== true) { return { status: "auth_required", saved: false, authentication: authentication }; }
    // C8Oforms gives the new or changed Baserow connections their identities and says what the checks need.
    var prepared = formsRun("prepareEdit", { current: current, edited: edited, user: trimmed(authentication.user) }, opts);
    edited = prepared.form;
    opts.keptReferenceTokens = prepared.keptReferenceTokens;
    opts.strictBindingPaths = prepared.strictBindingPaths;
    opts.removedInputNames = prepared.removedInputNames;
    var expected = prepared.expected;
    // the steps No Code Studio wrote that the saved form already had do not block the save (keepEditorFlowElements)
    opts.currentForm = current;
    var saved = saveForm(edited, opts);
    attachSavedForm(saved, prepared.candidate, opts);
    if (saved.saved === true && opts.strictBindingPaths.length) {
      var verified = saved.readbackVerified === true &&
        formsRun("verifyEditedBindings", { form: saved.form, expected: expected, formId: String(current._id) }, opts).verified === true;
      saved.bindingFinalization = { status: verified ? "ready" : "pending", bindingCount: expected.length };
      if (!verified) {
        saved.status = "partial";
        saved.bindingFinalization.code = "edited_binding_readback_unverified";
        saved.bindingFinalization.recovery = { tool: "nocode-form-get", id: String(current._id) };
      }
    }
    return saved;
  }

  function attachmentFailure(error) {
    return { status: "invalid", saved: false, error: { code: error && error.code ? error.code : "thumbnail_attachment_unreadable", message: String(error && error.message ? error.message : error) } };
  }
  C8O.nocodeForms.create = function (reduced, options) {
    try { resolveAttachmentImages(reduced, options); } catch (attachmentError) { return attachmentFailure(attachmentError); }
    var compiled = compileReduced(reduced, options);
    if (!compiled || compiled.status !== "ok") {
      if (compiled) {
        compiled.saved = false;
      }
      return compiled;
    }
    var createOptions = clone(options || {}, {});
    // a creation: nothing saved yet (C8Oforms 2.3 refuses what the contract does not write, as for any write)
    createOptions.stored = null;
    if (reduced && reduced.thumbnailImage) {
      createOptions.thumbnailImage = reduced.thumbnailImage;
    }
    var saved = saveForm(compiled.form, createOptions);
    if (compiled.referencesResolved) { saved.referencesResolved = compiled.referencesResolved; }
    withRepairs(saved, null, compiled);
    attachSavedForm(saved, compiled.form, createOptions);
    // The columns the compilation added to a native select source.
    if (saved.validation) { keepSaveTimeWarnings(saved.validation, saveTimeWarnings(compiled.validation)); }
    saved.allTypesPath = compiled.allTypesPath;
    if (saved.saved === true) { finalizeBaserowBindings(saved, createOptions, compiled.bindingFinalization.bindingCount, true); }
    return saved;
  };
  // Usage tests (29/10, test-nocode): an edit sent with operations [] by mistake went through the save and advanced the
  // revision; the agent then read a revision it had not written and wondered who had saved. Nothing to change: no save.
  function nothingToSave(code, message) {
    return { status: "error", saved: false, error: { code: code, message: message + ": nothing was saved. Read a form with nocode-form-get" } };
  }
  // The rev an edit or an update is given is the revision the agent read: the form is read as it is now, and a form at
  // another revision now is refused before anything is changed (2026-12-10 B1: the rev was lost, an older one ignored).
  // A conflict says how to go on (a Tigo that stopped on it left the change undone): read again, apply, call again.
  function latestForWrite(id, options, tool) {
    var expected = trimmed(options && options.rev);
    var current = getForm(id, withoutKey(options || {}, "rev"));
    if (current && current.fetched === false) {
      current.saved = false;
      return current;
    }
    if (expected.length && current && current._rev != null && !sameRevision(expected, current._rev)) {
      var latest = String(current._rev);
      return {
        status: "conflict",
        saved: false,
        id: String(current._id),
        rev: latest,
        error: {
          code: "revision_changed",
          message: "Nothing was saved: the form is at revision " + latest + " now, not " + expected + " (the rev given): it was saved since you read it."
        },
        next: "Read the form again with nocode-form-get {id: \"" + String(current._id) + "\"} (no rev), apply your change to what it answers (it may already hold part of it, " +
          "or no longer have what the change names), then call " + tool + " again with rev \"" + latest + "\". Do not stop on this conflict, and do not send the same call again unread."
      };
    }
    return current;
  }

  // ---- what a write changed (usage feedback 11/12) --------------------------------------------------------------------
  // nocode-form-edit and nocode-form-update answered the whole saved form with each write, since their first version
  // (0.2.8). Once answers came in pages (0.3.0-beta.34), a one-line edit of a 105,000-character application (test-nocode,
  // 11/12) answered 11 pages with the words "read pages 2 to 11", and the agent did, after each of its 7 edits: 71 of the
  // 92 calls of one turn, to read raw components the edit had not touched. A write answers what an agent reads of it:
  // saved, the revision, what it added, moved, changed and removed with the ids and names the next call needs (changed),
  // the validation, and of the form its id, revision and name (what the Tigo panel reads to show the form). The saved
  // form whole is answered when the call asks for it (whole: true).
  var CHANGED_LIST_MAX = 30;
  var CHANGED_LIST_SHORT = 8;
  var CHANGED_KEYS_MAX = 12;
  var CHANGED_ROOM = 7000;
  function sameValue(a, b) {
    if (a === b) { return true; }
    if (a == null || b == null || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) { return false; }
    var i;
    if (Array.isArray(a)) {
      if (a.length !== b.length) { return false; }
      for (i = 0; i < a.length; i++) { if (!sameValue(a[i], b[i])) { return false; } }
      return true;
    }
    var keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) { return false; }
    for (i = 0; i < keys.length; i++) { if (!hasOwn(b, keys[i]) || !sameValue(a[keys[i]], b[keys[i]])) { return false; } }
    return true;
  }
  // The keys that differ between two values, as paths (config.boxStyle.color), down to depth levels.
  function changedKeys(before, after, prefix, depth, skipped, out) {
    if (sameValue(before, after)) { return out; }
    if (depth > 0 && isPlainObjectValue(before) && isPlainObjectValue(after)) {
      var seen = {};
      Object.keys(before).concat(Object.keys(after)).forEach(function (key) {
        var path = prefix ? prefix + "." + key : key;
        if (seen[key] || (skipped && skipped[path] === true)) { return; }
        seen[key] = true;
        changedKeys(before[key], after[key], path, depth - 1, skipped, out);
      });
      return out;
    }
    out.push(prefix);
    return out;
  }
  function shortKeys(keys) {
    return keys.length > CHANGED_KEYS_MAX ? keys.slice(0, CHANGED_KEYS_MAX).concat(["… " + (keys.length - CHANGED_KEYS_MAX) + " more"]) : keys;
  }
  // The steps of a flow, nested ones included (the branches of a condition): each object with a type and an id.
  function flowSteps(value, out, depth) {
    if (!value || typeof value !== "object" || depth > 8) { return out; }
    if (Array.isArray(value)) { value.forEach(function (item) { flowSteps(item, out, depth + 1); }); return out; }
    if (value.id != null && typeof value.type === "string") { out.push(value); }
    Object.keys(value).forEach(function (key) { if (value[key] && typeof value[key] === "object") { flowSteps(value[key], out, depth + 1); } });
    return out;
  }
  function stepView(step) {
    var view = { id: String(step.id), type: step.type };
    // a name of its own, not the one C8Oforms gives a new step (toast1797000000001)
    if (step.name != null && String(step.name).length && String(step.name).indexOf(String(step.id)) < 0) { view.name = String(step.name); }
    return view;
  }
  // The siblings of a component, in the order shown: the children of its container, else the components at the root of
  // its page.
  function siblingIds(form, byId, item) {
    var parent = item.parentRef != null ? byId[String(item.parentRef)] : null;
    if (parent) { return ensureArray(parent.childrenRefs).map(function (ref) { return String(ref); }); }
    var page = item.config ? String(item.config.page) : "";
    return ensureArray(form.formulaire).filter(function (other) { return other && other.id != null && other.parentRef == null && other.config && String(other.config.page) === page; })
      .map(function (other) { return String(other.id); });
  }
  function changeSummary(before, after) {
    var oldById = componentsById(before);
    var newById = componentsById(after);
    var pageNames = {};
    ensureArray(after && after.pages).forEach(function (page) { if (page) { pageNames[String(page.pageTechName)] = page.name; } });
    function entry(form, byId, item, placed) {
      var view = { id: String(item.id), name: item.name, type: item.type };
      var tech = rootPageOf(byId, item);
      if (tech != null) { view.page = form === after && pageNames[String(tech)] != null ? pageNames[String(tech)] : String(tech); }
      var parent = item.parentRef != null ? byId[String(item.parentRef)] : null;
      if (parent) { view.container = partName(parent); }
      if (placed) {
        var siblings = siblingIds(form, byId, item);
        var at = siblings.indexOf(String(item.id));
        if (at >= 0) {
          view.position = (at + 1) + " of " + siblings.length;
          if (at > 0 && byId[siblings[at - 1]]) { view.after = partName(byId[siblings[at - 1]]); }
        }
      }
      return view;
    }
    // the place of each component among those the form had before and has now: its container or page, and its neighbours
    function neighbours(form, byId, otherById) {
      var places = {};
      var lists = {};
      ensureArray(form && form.formulaire).forEach(function (item) {
        if (!item || item.id == null) { return; }
        var parent = item.parentRef != null && byId[String(item.parentRef)] ? "c:" + item.parentRef : "p:" + (item.config ? item.config.page : "");
        places[String(item.id)] = { where: parent };
        if (!lists[parent]) { lists[parent] = siblingIds(form, byId, item).filter(function (id) { return !!otherById[id] && !!byId[id]; }); }
      });
      Object.keys(lists).forEach(function (where) {
        lists[where].forEach(function (id, index) {
          if (!places[id]) { return; }
          places[id].previous = index > 0 ? lists[where][index - 1] : "";
          places[id].next = index + 1 < lists[where].length ? lists[where][index + 1] : "";
        });
      });
      return places;
    }
    var components = { added: [], moved: [], updated: [], removed: [] };
    var placesBefore = neighbours(before, oldById, newById);
    var placesAfter = neighbours(after, newById, oldById);
    var skippedKeys = { id: true, parentRef: true, childrenRefs: true, "config.page": true };
    ensureArray(after && after.formulaire).forEach(function (item) {
      if (!item || item.id == null) { return; }
      var id = String(item.id);
      var old = oldById[id];
      if (!old) { components.added.push(entry(after, newById, item, true)); return; }
      var was = placesBefore[id] || {};
      var is = placesAfter[id] || {};
      var moved = was.where !== is.where || String(rootPageOf(oldById, old)) !== String(rootPageOf(newById, item)) ||
        (was.previous !== is.previous && was.next !== is.next);
      var keys = changedKeys(old, item, "", 3, skippedKeys, []);
      if (!moved && !keys.length) { return; }
      var view = entry(after, newById, item, moved);
      if (keys.length) { view.keys = shortKeys(keys); }
      components[moved ? "moved" : "updated"].push(view);
    });
    ensureArray(before && before.formulaire).forEach(function (item) {
      if (item && item.id != null && !newById[String(item.id)]) { components.removed.push({ id: String(item.id), name: item.name, type: item.type }); }
    });
    function listed(oldList, newList, idKey, view, depth) {
      var out = { added: [], updated: [], removed: [] };
      var old = {};
      var kept = {};
      ensureArray(oldList).forEach(function (item) { if (item && item[idKey] != null) { old[String(item[idKey])] = item; } });
      ensureArray(newList).forEach(function (item) {
        if (!item || item[idKey] == null) { return; }
        var id = String(item[idKey]);
        kept[id] = true;
        if (!old[id]) { out.added.push(view(item, null)); return; }
        if (!sameValue(old[id], item)) { out.updated.push(view(item, old[id], shortKeys(changedKeys(old[id], item, "", depth, null, [])))); }
      });
      ensureArray(oldList).forEach(function (item) { if (item && item[idKey] != null && !kept[String(item[idKey])]) { out.removed.push(view(item, null, null, true)); } });
      return out;
    }
    var pages = listed(before && before.pages, after && after.pages, "pageTechName", function (page, old, keys) {
      var view = { pageTechName: String(page.pageTechName), name: page.name };
      if (keys) { view.keys = keys; }
      return view;
    }, 2);
    var flows = listed(before && before.flows, after && after.flows, "id", function (flow, old, keys, removed) {
      var view = { id: String(flow.id), name: flow.name };
      if (removed) { return view; }
      var steps = flowSteps(flow.elements, [], 0);
      if (!old) { view.steps = steps.slice(0, CHANGED_LIST_MAX).map(stepView); return view; }
      var had = {};
      var has = {};
      flowSteps(old.elements, [], 0).forEach(function (step) { had[String(step.id)] = step; });
      steps.forEach(function (step) { has[String(step.id)] = step; });
      var added = steps.filter(function (step) { return !had[String(step.id)]; }).map(stepView);
      var changed = steps.filter(function (step) { return had[String(step.id)] && !sameValue(had[String(step.id)], step); }).map(stepView);
      var gone = Object.keys(had).filter(function (id) { return !has[id]; }).map(function (id) { return stepView(had[id]); });
      if (added.length) { view.stepsAdded = added.slice(0, CHANGED_LIST_MAX); }
      if (changed.length) { view.stepsUpdated = changed.slice(0, CHANGED_LIST_MAX); }
      if (gone.length) { view.stepsRemoved = gone.slice(0, CHANGED_LIST_MAX); }
      var other = ensureArray(keys).filter(function (key) { return key !== "elements"; });
      if (other.length) { view.keys = other; }
      return view;
    }, 1);
    // the bookkeeping of a save and of the history (C8Oforms js/form_content_change.js): never a change of the application
    var rootKeys = changedKeys(before || {}, after || {}, "", 2, { formulaire: true, pages: true, flows: true, _id: true, _rev: true, _c8oMeta: true, __c8oUser: true, __c8oRevision: true,
      _attachments: true, lastMofification: true, lastEdit: true, historyCheckpointAt: true, historyNextOrigin: true, historyAutoVersions: true }, []);
    var changed = {};
    function put(name, group) {
      var out = {};
      Object.keys(group).forEach(function (kind) { if (group[kind].length) { out[kind] = group[kind]; } });
      if (Object.keys(out).length) { changed[name] = out; }
    }
    put("components", components);
    put("pages", pages);
    put("flows", flows);
    if (rootKeys.length) { changed.form = shortKeys(rootKeys); }
    if (!Object.keys(changed).length) { changed.nothing = "The saved form is the same as before this write."; }
    // a write that changes hundreds of components (a restyle of every card) still answers in one page: the first of each
    // list and the count of the others
    [CHANGED_LIST_MAX, CHANGED_LIST_SHORT, 3].some(function (max) {
      ["components", "pages", "flows"].forEach(function (name) {
        Object.keys(changed[name] || {}).forEach(function (kind) {
          var list = changed[name][kind];
          var more = list.length && list[list.length - 1] && list[list.length - 1].more != null ? list.pop().more : 0;
          if (list.length > max) { more += list.length - max; list.length = max; }
          if (more) { list.push({ more: more, note: "not listed: read them with nocode-form-get outline:true" }); }
        });
      });
      return JSON.stringify(changed, null, 2).length <= CHANGED_ROOM;
    });
    return changed;
  }
  C8O.nocodeForms.changeSummary = changeSummary;

  // ---- what a write removed, apart (usage feedback 11/12) --------------------------------------------------------------
  // An edit removed the flow a user had made and five buttons; changed listed them among what it added and updated, by
  // technical name, and the agent's answer to the user buried them. removed lists what left the application, by the names
  // No Code Studio shows (the label of a component, the title of a page, the name of a flow), with the revision that
  // still holds them, and says what to tell the user. A container counts once, with what it held; the components of a
  // removed page come with their page; a step removed from a flow that stays is named with its flow.
  var REMOVED_LIST_MAX = 12;
  var REMOVED_INSIDE_MAX = 6;
  var REMOVED_SAY = "This write took these out of the application. Name each one to the user, by these names, at the start of your answer, apart from the other changes. " +
    "One the user did not ask in so many words to remove: say so and offer to put it back";
  function shownLabel(item) {
    var config = item && isPlainObjectValue(item.config) ? item.config : {};
    var label = trimmed(typeof config.label === "string" ? config.label : "").replace(/\s+/g, " ");
    if (!label.length) { return partName(item); }
    return label.length > 60 ? label.substring(0, 59) + "…" : label;
  }
  function shortList(list, max, what) {
    if (list.length <= max) { return list; }
    var kept = list.slice(0, max);
    kept.push({ more: list.length - max, note: what + " removed too: changed lists them" });
    return kept;
  }
  function removalSummary(before, after) {
    if (!before || !after) { return null; }
    var oldById = componentsById(before);
    var newById = componentsById(after);
    var oldPages = {};
    var newPages = {};
    ensureArray(before.pages).forEach(function (page) { if (page && page.pageTechName != null) { oldPages[String(page.pageTechName)] = page; } });
    ensureArray(after.pages).forEach(function (page) { if (page && page.pageTechName != null) { newPages[String(page.pageTechName)] = page; } });
    function gone(id) { return id != null && !!oldById[String(id)] && !newById[String(id)]; }
    function pageOf(item) { var tech = rootPageOf(oldById, item); return tech == null ? null : String(tech); }
    function heldBy(item, out, depth) {
      if (depth > 12) { return out; }
      ensureArray(item.childrenRefs).forEach(function (ref) {
        var child = oldById[String(ref)];
        if (!child || !gone(child.id)) { return; }
        // a layout without a label of its own is named by what it holds
        if (isPlainObjectValue(child.config) && trimmed(child.config.label).length) { out.push(shownLabel(child)); }
        heldBy(child, out, depth + 1);
      });
      return out;
    }
    var removed = {};
    var pages = [];
    Object.keys(oldPages).forEach(function (tech) {
      if (newPages[tech]) { return; }
      var count = ensureArray(before.formulaire).filter(function (item) { return item && gone(item.id) && pageOf(item) === tech; }).length;
      var view = { name: trimmed(oldPages[tech].name) || tech };
      if (count) { view.components = count; }
      pages.push(view);
    });
    var components = [];
    ensureArray(before.formulaire).forEach(function (item) {
      if (!item || !gone(item.id)) { return; }
      // with its container or its page: named there
      if (item.parentRef != null && gone(item.parentRef)) { return; }
      var tech = pageOf(item);
      if (tech != null && oldPages[tech] && !newPages[tech]) { return; }
      var view = { label: shownLabel(item), type: item.type };
      if (tech != null && oldPages[tech]) { view.page = trimmed(oldPages[tech].name) || tech; }
      var inside = heldBy(item, [], 0);
      if (inside.length) { view.held = inside.length > REMOVED_INSIDE_MAX ? inside.slice(0, REMOVED_INSIDE_MAX).concat(["… " + (inside.length - REMOVED_INSIDE_MAX) + " more"]) : inside; }
      components.push(view);
    });
    var flows = [];
    var steps = [];
    var newFlows = {};
    ensureArray(after.flows).forEach(function (flow) { if (flow && flow.id != null) { newFlows[String(flow.id)] = flow; } });
    ensureArray(before.flows).forEach(function (flow) {
      if (!flow || flow.id == null) { return; }
      var had = flowSteps(flow.elements, [], 0);
      var kept = newFlows[String(flow.id)];
      if (!kept) {
        var view = { name: trimmed(flow.name) || String(flow.id), steps: had.length };
        var triggers = flowTriggerWords(flow);
        if (triggers.length) { view.triggers = triggers; }
        flows.push(view);
        return;
      }
      var has = {};
      flowSteps(kept.elements, [], 0).forEach(function (step) { has[String(step.id)] = true; });
      had.forEach(function (step) {
        if (has[String(step.id)]) { return; }
        var named = stepView(step);
        steps.push({ flow: trimmed(kept.name) || String(kept.id), step: named.name ? named.name + " (" + named.type + ")" : named.type });
      });
    });
    if (components.length) { removed.components = shortList(components, REMOVED_LIST_MAX, "components"); }
    if (flows.length) { removed.flows = shortList(flows, REMOVED_LIST_MAX, "flows"); }
    if (pages.length) { removed.pages = shortList(pages, REMOVED_LIST_MAX, "pages"); }
    if (steps.length) { removed.steps = shortList(steps, REMOVED_LIST_MAX, "steps"); }
    if (!Object.keys(removed).length) { return null; }
    var previous = trimmed(before._rev);
    removed.say = REMOVED_SAY + (previous.length ? " (nocode-form-get with rev \"" + previous + "\" still reads it, by component, page or flow)." : ".");
    return removed;
  }
  C8O.nocodeForms.removalSummary = removalSummary;

  // The component, flow or page of each issue and warning, by name: its path (/formulaire/12/...) is a place in a form
  // the answer no longer carries.
  function nameValidationOwners(validation, form) {
    if (!validation || !form) { return validation; }
    var byId = componentsById(form);
    var flows = {};
    var pages = {};
    ensureArray(form.flows).forEach(function (flow) { if (flow && flow.id != null) { flows[String(flow.id)] = flow; } });
    ensureArray(form.pages).forEach(function (page) { if (page && page.pageTechName != null) { pages[String(page.pageTechName)] = page; } });
    ["issues", "warnings"].forEach(function (list) {
      ensureArray(validation[list]).forEach(function (item) {
        if (!item || typeof item !== "object" || !item.path || item.component != null || item.flow != null || item.page != null) { return; }
        var owner = warningAnchor(form, item.path).owner;
        var ref = owner.substring(2);
        if (/^c:/.test(owner) && byId[ref]) { item.component = partName(byId[ref]); }
        else if (/^f:/.test(owner) && flows[ref]) { item.flow = String(flows[ref].name || ref); }
        else if (/^p:/.test(owner) && pages[ref]) { item.page = String(pages[ref].name || ref); }
      });
    });
    return validation;
  }

  // ---- a column that leaves a save by name (usage feedback 10/12) ----------------------------------------------------
  // forms_AddRow (saveTo without values) writes the inputs named like the columns of its table. A write that removes,
  // renames or turns off such an input takes its column out of the save, and nothing said so: the edit was valid and the
  // rows came without the column. The fields of the table are read (with the user's account) only when an input name
  // went away and the form has such a save.
  var BY_NAME_SAVE = "lib_BaseRow.forms_AddRow";
  function byNameSaves(form) {
    var saves = [];
    ensureArray(form && form.flows).forEach(function (flow, flowIndex) {
      if (!flow || (flow.config && flag(flow.config.componentDisabled))) { return; }
      ensureArray(flow.elements).forEach(function (element, elementIndex) {
        var action = element && element.type === "submit" && !(element.config && flag(element.config.componentDisabled)) && element.actions ? element.actions[BY_NAME_SAVE] : null;
        if (!action || !flag(action.enabled) || !action.vars) { return; }
        saves.push({ flow: flow, element: element, path: "/flows/" + flowIndex + "/elements/" + elementIndex, config: action.vars.forms_config });
      });
    });
    return saves;
  }
  function columnsLeavingSaves(before, after, authentication) {
    var saves = byNameSaves(after);
    if (!saves.length || !before) { return []; }
    var outline = appOutlineModule();
    if (!outline || typeof outline.savedByName !== "function") { return []; }
    var is = {};
    ensureArray(after.formulaire).forEach(function (item) { if (outline.savedByName(item)) { is[trimmed(item.name)] = true; } });
    var afterById = componentsById(after);
    var gone = [];
    ensureArray(before.formulaire).forEach(function (item) {
      if (!outline.savedByName(item) || is[trimmed(item.name)]) { return; }
      var now = item.id != null ? afterById[String(item.id)] : null;
      gone.push({ name: trimmed(item.name), how: !now ? "removed" : (trimmed(now.name) !== trimmed(item.name) ? "renamed " + JSON.stringify(trimmed(now.name)) :
        (now.config && flag(now.config.componentDisabled) ? "turned off (componentDisabled)" : "no longer an input (" + now.type + ")")) });
    });
    if (!gone.length) { return []; }
    var fieldsOf = null;
    try { fieldsOf = tableFieldsReader(authentication); } catch (_noReader) { fieldsOf = null; }
    var warnings = [];
    saves.forEach(function (save) {
      var tableId = outline.tableIdOf(save.config);
      var fields = null;
      try { fields = tableId != null && fieldsOf ? fieldsOf(tableId) : null; } catch (_noFields) { fields = null; }
      var columns = Array.isArray(fields) && fields.length ? fields.map(function (field) { return trimmed(field && field.name); }) : null;
      var lost = gone.filter(function (input) { return columns ? columns.indexOf(input.name) >= 0 : true; });
      if (!lost.length) { return; }
      var names = lost.map(function (input) { return JSON.stringify(input.name) + " (" + input.how + ")"; }).join(", ");
      var first = lost[0].name;
      warnings.push({
        code: "column_left_save",
        message: "The save " + stepLabel(save.element) + " of flow «" + (save.flow.name || save.flow.id) + "» writes the inputs named like the columns of its table" + (tableId != null ? " " + tableId : "") +
          " (forms_AddRow). After this write no input has the name " + names + ": " + (columns ? (lost.length === 1 ? "that column is" : "those columns are") + " no longer written" :
          "a column of that name is no longer written (the columns of the table could not be read)") + ". Give an input that name again, or map the column in the save: saveTo: { table, values: { " +
          JSON.stringify(first) + ": \"<input name>\" } } (forms_AddRowFromData writes the columns it lists). A read-only input (disabled: true) is still saved; componentDisabled is not.",
        path: save.path,
        columns: lost.map(function (input) { return input.name; })
      });
    });
    return warnings;
  }
  // The warnings of a saved write that only the comparison with the form before it gives.
  function addWriteWarnings(saved, before) {
    if (!saved || saved.saved !== true || !saved.form || !before || !saved.validation) { return saved; }
    var added = [];
    try { added = columnsLeavingSaves(before, saved.form, saved.authentication); } catch (_noComparison) { added = []; }
    if (added.length) {
      saved.validation.warnings = ensureArray(saved.validation.warnings).concat(added);
      saved.validation.warningCount = saved.validation.warnings.length;
    }
    return saved;
  }

  // The operations C8Oforms applied, as it reports them (ids, places, notes): all of a usual edit, else the first ones
  // and those with a note, since changed lists what the write did.
  var OPERATIONS_ANSWERED = 12;
  function shortOperations(list) {
    if (!Array.isArray(list) || list.length <= OPERATIONS_ANSWERED) { return list; }
    var kept = [];
    var noted = 0;
    list.forEach(function (item, index) {
      var hasNote = item && (item.note != null || item.message != null);
      if (index < OPERATIONS_ANSWERED - 4 || (hasNote && noted++ < OPERATIONS_ANSWERED)) { kept.push(item); }
    });
    kept.push({ more: list.length - kept.length, note: "operations applied too, not listed: changed says what the write did" });
    return kept;
  }

  // The answer of an edit or an update: what it changed, and the saved form whole only when asked (options.whole).
  function describeWrite(saved, before, options) {
    if (!saved || typeof saved !== "object") { return saved; }
    // what left the application is answered with the form whole too
    if (saved.saved === true && saved.form && before) {
      try {
        var removed = removalSummary(before, saved.form);
        if (removed) { saved.removed = removed; }
      } catch (_noRemovals) {}
    }
    if (flag(options && options.whole)) { return saved; }
    saved.__lightAnswer = true;
    if (saved.operations) { saved.operations = shortOperations(saved.operations); }
    if (saved.saved === true && saved.form && before) {
      try { saved.changed = changeSummary(before, saved.form); } catch (_noSummary) {}
    }
    thumbnailChanged(saved);
    return saved;
  }
  // 2026-12-15-2 B2: a set_media that replaced the image of the thumbnail (480 x 480 by 128 x 128) was answered « The saved form
  // is the same as before this write », changed.nothing: the image is an attachment of the form (thumbnailImage, sent to
  // APIV2_updateFormulaireDocument as a file), the form it compares is the same. changed.form says thumbnail.image.
  function thumbnailChanged(saved) {
    if (!saved || saved.saved !== true || !saved.thumbnailSent) { return saved; }
    var changed = saved.changed && typeof saved.changed === "object" ? saved.changed : {};
    delete changed.nothing;
    changed.form = ensureArray(changed.form).filter(function (key) { return key !== "thumbnail.image"; }).concat(["thumbnail.image"]);
    saved.changed = changed;
    return saved;
  }

  C8O.nocodeForms.update = function (id, patch, options) {
    if (!patch || typeof patch !== "object" || Array.isArray(patch) || !Object.keys(patch).length) { return nothingToSave("empty_patch", "The patch changes nothing"); }
    try { resolveAttachmentImages(patch, options); } catch (attachmentError) { return attachmentFailure(attachmentError); }
    var current = latestForWrite(id, options, "nocode-form-update");
    if (current && (current.fetched === false || current.status === "conflict")) {
      return current;
    }
    var currentForm = current && current.res ? current.res : current;
    var styleRepairs = [];
    repairStyleWords(patch, styleRepairs, "patch");
    writeSaveReferences(patch, styleRepairs, "patch");
    var merged = formsRun("update", { form: currentForm, patch: patch }, options);
    var patched = merged.form;
    var referencesResolved = merged.referencesResolved;
    var saved = saveEditedForm(currentForm, patched, options);
    if (referencesResolved.length) { saved.referencesResolved = referencesResolved; }
    withRepairs(saved, patch, merged);
    if (styleRepairs.length) { saved.repairs = ensureArray(saved.repairs).concat(styleRepairs); }
    addWriteWarnings(saved, currentForm);
    focusWarnings(saved, currentForm, options);
    return describeWrite(saved, currentForm, options);
  };
  // ---- what an edit operation reads (usage feedback 18/11 and 24/11) ------------------------------------------------
  // update_field read only its patch: a defaultFrom given beside it was dropped and the edit answered saved. The keys the
  // C8Oforms edit operations read at the level of an operation, when the operation also carries the object they apply
  // (a patch, a fieldObject, an element, a pageObject): any other key there is refused before anything is saved, with
  // the place it belongs. An operation without that object is itself the object (add_field, add_flow_element): not
  // checked here.
  var EDIT_ACTION_ALIASES = {
    add_component: "add_field", update_component: "update_field", remove_component: "remove_field", delete_component: "delete_field",
    move_component: "move_field", add_element: "add_field", update_element: "update_field", remove_element: "remove_field",
    delete_element: "delete_field", move_element: "move_field"
  };
  var EDIT_SELECTOR_KEYS = ["action", "op", "type"];
  var EDIT_OPERATION_KEYS = {
    update_field: { carrier: ["patch", "fieldObject", "field"], keys: ["fieldId", "id", "field", "fieldName", "name", "patch", "fieldObject"] },
    update_page: { carrier: ["patch", "pageObject", "pageData"], keys: ["pageTechName", "pageId", "page", "pageName", "name", "patch", "pageObject", "pageData", "description"] },
    update_flow: { carrier: ["patch", "flowData"], keys: ["flowId", "id", "flow", "flowName", "name", "patch", "flowData"] },
    update_flow_element: { carrier: ["patch", "element"], keys: ["flowId", "id", "flow", "flowName", "name", "elementId", "elementName", "element", "patch"] },
    add_field: { carrier: ["fieldObject", "field"], keys: ["fieldObject", "field", "pageName", "pageTechName", "pageId", "page", "parentFieldId", "parentId", "parent",
      "index", "before", "beforeFieldName", "beforeFieldId", "after", "afterFieldName", "afterFieldId", "styleDefaults"] },
    add_flow_element: { carrier: ["element"], keys: ["flowId", "id", "flow", "flowName", "name", "element", "index", "parentId", "parent", "parentElementId", "refKey", "targetCardChild"] }
  };
  // add_page with a pageObject builds the page from it alone: name, iconName, header or description beside it were dropped
  // (a page named "Page 4" instead of the name given, then "page not found" for the rest of the edit).
  var ADD_PAGE_OPERATION_KEYS = ["action", "op", "type", "index", "navigationMode", "pageObject", "pageData", "page"];

  function isPlainObjectValue(value) { return !!value && typeof value === "object" && !Array.isArray(value); }

  function operationActionOf(op) {
    var action = trimmed(op.action || op.op || op.type).toLowerCase();
    return EDIT_ACTION_ALIASES[action] || action;
  }

  // The operations as C8Oforms will read them (add_page keys moved into its pageObject), or an error naming each key an
  // operation would drop and where it goes. repairs: the moves made, answered to the agent.
  // ---- the patch of a step written in the reduced shape (C8Oforms 2.4.0-beta26, 11/12) -------------------------------
  // update_flow_element merges its patch into the step as C8Oforms stores it (its contract: « reduced shapes except
  // update_flow_element (native) »). A patch in the reduced shape of add_flow_element ({ value }, { message },
  // { targetField }) was merged beside the step, read by nothing, and answered saved: an agent that corrected the value
  // a validation warned of (text_value_looks_like_code) with patch { value: "{{ api.event.value }}" } believed it done
  // (test-nocode, 11/12). The keys of a patch that the step as saved does not have are read as add_flow_element reads
  // them: C8Oforms compiles the step, in the application, without them and with them, and what they change is merged as
  // stored. A key that changes nothing, or that adds steps (cases, then, else), is refused before anything is saved.
  var STEP_NATIVE_KEYS = ["cat", "type", "id", "name", "sources", "config", "actions", "parentRef", "childrenRefs", "childrenRefsElse", "enabled"];
  // the reduced keys C8Oforms itself reads in the patch of a step (update_flow_element of its contract)
  var STEP_PATCH_READ_BY_FORMS = { for_loop: ["list", "steps"] };
  var STEP_STRUCTURE_KEYS = { id: true, name: true, parentRef: true, childrenRefs: true, childrenRefsElse: true };
  // what C8Oforms needs to compile a step of a type alone (a switch without a case is refused), given to every compile of
  // the comparison, so that it never shows in what the patch changes
  var STEP_COMPILE_SKELETON = { "switch": { cases: [{ equals: "0", then: [] }] } };
  function reducedProbe(type, keys) {
    var probe = clone(STEP_COMPILE_SKELETON[type] || {}, {});
    Object.keys(keys || {}).forEach(function (key) { probe[key] = keys[key]; });
    probe.type = type;
    return probe;
  }
  function stepOfOperation(flow, op) {
    var steps = flowSteps(flow && flow.elements, [], 0);
    var asked = [op.elementId, op.id, typeof op.element === "string" ? op.element : null].filter(function (value) { return value != null && trimmed(value).length; }).map(trimmed);
    var named = [op.elementName, op.name, op.elementId].filter(function (value) { return value != null && trimmed(value).length; }).map(trimmed);
    return steps.filter(function (step) { return asked.indexOf(trimmed(step.id)) >= 0; })[0] ||
      steps.filter(function (step) { return step.name != null && named.indexOf(trimmed(step.name)) >= 0; })[0] || null;
  }
  // The steps add_flow_element compiles from a reduced step in the application (the first, then those it adds under it).
  function compiledSteps(current, flowId, element, options) {
    var form = clone(current, {});
    var flow = ensureArray(form.flows).filter(function (item) { return item && trimmed(item.id) === trimmed(flowId); })[0];
    var had = {};
    flowSteps(flow && flow.elements, [], 0).forEach(function (step) { had[String(step.id)] = true; });
    var applied = formsRun("edit", { form: form, operations: [{ action: "add_flow_element", flowId: String(flowId), element: element }], options: formsOptions(options) }, options);
    var after = ensureArray(applied && applied.form && applied.form.flows).filter(function (item) { return item && trimmed(item.id) === trimmed(flowId); })[0];
    return flowSteps(after && after.elements, [], 0).filter(function (step) { return !had[String(step.id)]; });
  }
  // What turns the step from into the step to, as a JSON merge patch, its own ids and links left out.
  function stepMergePatch(from, to, top) {
    var patch = {};
    Object.keys(to || {}).forEach(function (key) {
      if (top && STEP_STRUCTURE_KEYS[key]) { return; }
      if (isPlainObjectValue(to[key]) && isPlainObjectValue(from && from[key])) {
        var inner = stepMergePatch(from[key], to[key], false);
        if (Object.keys(inner).length) { patch[key] = inner; }
      } else if (!sameValue(from ? from[key] : undefined, to[key])) {
        patch[key] = clone(to[key], to[key]);
      }
    });
    Object.keys(from || {}).forEach(function (key) {
      if (!(top && STEP_STRUCTURE_KEYS[key]) && !hasOwn(to || {}, key)) { patch[key] = null; }
    });
    return patch;
  }
  function mergeInto(target, patch) {
    Object.keys(patch).forEach(function (key) {
      if (isPlainObjectValue(patch[key]) && isPlainObjectValue(target[key])) { mergeInto(target[key], patch[key]); } else { target[key] = patch[key]; }
    });
    return target;
  }
  function patchPaths(patch, prefix, out) {
    Object.keys(patch).forEach(function (key) {
      if (isPlainObjectValue(patch[key]) && Object.keys(patch[key]).length) { patchPaths(patch[key], prefix + key + ".", out); } else { out.push(prefix + key); }
    });
    return out;
  }
  function expandStepPatches(operations, current, repairs, options) {
    return ensureArray(operations).map(function (op, index) {
      if (!isPlainObjectValue(op) || operationActionOf(op) !== "update_flow_element") { return op; }
      var carrier = isPlainObjectValue(op.patch) ? "patch" : isPlainObjectValue(op.element) ? "element" : null;
      if (!carrier) { return op; }
      var flow = flowOfOperation(current, op.flowId != null || op.flowName != null || typeof op.flow === "string" ? { flowId: op.flowId, flowName: op.flowName, flow: op.flow } : {});
      var flows = flow ? [flow] : ensureArray(current && current.flows).filter(function (item) { return item && stepOfOperation(item, op); });
      if (flows.length !== 1) { return op; }
      flow = flows[0];
      var step = stepOfOperation(flow, op);
      if (!step) { return op; }
      var patch = op[carrier];
      // #2203: a patch of another type replaces the step; C8Oforms compiles it whole as add_flow_element compiles a step
      // (c8oforms-v140), and probing its keys on the old type would refuse what the new type reads
      var patchType = hasOwn(patch, "type") && patch.type != null ? trimmed(patch.type) : "";
      if (patchType.length && (patchType === "confirm" ? "if_else" : patchType) !== step.type) { return op; }
      var readByForms = STEP_PATCH_READ_BY_FORMS[step.type] || [];
      var reduced = Object.keys(patch).filter(function (key) { return !hasOwn(step, key) && STEP_NATIVE_KEYS.indexOf(key) < 0 && readByForms.indexOf(key) < 0; });
      if (!reduced.length) { return op; }
      var at = "operations[" + index + "] (update_flow_element)";
      var label = "the " + step.type + " step " + JSON.stringify(trimmed(step.name) || trimmed(step.id));
      var base = compiledSteps(current, flow.id, reducedProbe(step.type, {}), options);
      var problems = [];
      reduced.forEach(function (key) {
        var one = {};
        one[key] = patch[key];
        var compiled;
        try { compiled = compiledSteps(current, flow.id, reducedProbe(step.type, one), options); } catch (e) {
          problems.push("patch." + key + " is not read by " + label + ": " + String(e && e.message ? e.message : e));
          return;
        }
        if (compiled.length > base.length) {
          problems.push("patch." + key + " adds steps under " + label + ": change them one at a time (add_flow_element { flowId, parentId, element }, update_flow_element, remove_flow_element)");
        } else if (!compiled.length || !Object.keys(stepMergePatch(base[0], compiled[0], true)).length) {
          problems.push("patch." + key + " changes nothing on " + label + ": it is neither a key of the step as saved (" +
            Object.keys(step).filter(function (name) { return !STEP_STRUCTURE_KEYS[name]; }).join(", ") +
            ") nor a key of the reduced " + step.type + " step that add_flow_element takes (flowAuthoring of nocode-form-contract-get)");
        }
      });
      if (problems.length) {
        var error = formsError("unread_operation_key", "Nothing was saved: " + at + ": " + problems.join("; ") + ".");
        error.keys = reduced;
        throw error;
      }
      var all = {};
      reduced.forEach(function (key) { all[key] = patch[key]; });
      var translated = stepMergePatch(base[0], compiledSteps(current, flow.id, reducedProbe(step.type, all), options)[0], true);
      var native = clone(patch, {});
      reduced.forEach(function (key) { delete native[key]; });
      var written = patchPaths(translated, "", []);
      var rewritten = clone(op, {});
      rewritten[carrier] = mergeInto(translated, native);
      repairs.push({ code: "step_patch_compiled", at: "operations[" + index + "]", message: "update_flow_element: " + reduced.map(function (key) { return "patch." + key; }).join(", ") +
        " of " + label + " written as add_flow_element compiles " + (reduced.length > 1 ? "them" : "it") + " and No Code Studio stores " + (reduced.length > 1 ? "them" : "it") +
        " (" + written.join(", ") + ")" });
      return rewritten;
    });
  }
  C8O.nocodeForms.expandStepPatches = expandStepPatches;

  function checkEditOperations(operations, repairs) {
    var problems = [];
    function visit(op, at) {
      if (!isPlainObjectValue(op)) { return op; }
      if (!op.action && !op.op && !op.type) {
        if (isPlainObjectValue(op.operation)) { var inner = clone(op, {}); inner.operation = visit(op.operation, at); return inner; }
        if (Array.isArray(op.operations)) { var outer = clone(op, {}); outer.operations = op.operations.map(function (item, i) { return visit(item, at + ".operations[" + i + "]"); }); return outer; }
        return op;
      }
      var action = operationActionOf(op);
      if (action === "add_page") {
        var pageKey = ["pageObject", "pageData"].filter(function (key) { return isPlainObjectValue(op[key]); })[0] || (isPlainObjectValue(op.page) ? "page" : null);
        if (!pageKey) { return op; }
        var moved = clone(op, {});
        Object.keys(op).forEach(function (key) {
          if (ADD_PAGE_OPERATION_KEYS.indexOf(key) >= 0 || key === pageKey) { return; }
          var into = moved[pageKey];
          if (hasOwn(into, key) && JSON.stringify(into[key]) !== JSON.stringify(op[key])) {
            problems.push(at + " (add_page): " + key + " is given twice, " + JSON.stringify(op[key]) + " beside " + pageKey + " and " + JSON.stringify(into[key]) + " in it: keep one");
            return;
          }
          into[key] = op[key];
          delete moved[key];
          repairs.push({ code: "operation_key_moved", at: at, message: "add_page: " + key + " given beside " + pageKey + " was moved into it (the page is built from " + pageKey + " alone)" });
        });
        return moved;
      }
      var spec = EDIT_OPERATION_KEYS[action];
      if (!spec || !spec.carrier.some(function (key) { return isPlainObjectValue(op[key]); })) { return op; }
      var carrier = spec.carrier.filter(function (key) { return isPlainObjectValue(op[key]); })[0];
      var dropped = Object.keys(op).filter(function (key) { return EDIT_SELECTOR_KEYS.indexOf(key) < 0 && spec.keys.indexOf(key) < 0; });
      if (dropped.length) {
        problems.push(at + " (" + action + "): " + dropped.join(", ") + (dropped.length > 1 ? " are" : " is") + " not read at the level of the operation, beside " + carrier +
          ": put " + (dropped.length > 1 ? "them" : "it") + " in " + carrier + " (" + dropped.map(function (key) { return carrier + "." + key; }).join(", ") + "). " +
          "This operation reads " + spec.keys.join(", "));
      }
      return op;
    }
    var checked = ensureArray(operations).map(function (op, index) { return visit(op, "operations[" + index + "]"); });
    if (problems.length) {
      var error = formsError("unread_operation_key", "Nothing was saved: " + problems.join("; ") + ".");
      error.keys = problems;
      throw error;
    }
    return checked;
  }
  C8O.nocodeForms.checkEditOperations = checkEditOperations;

  // ---- a part of an expression changed (usage feedback 24/11) ---------------------------------------------------------
  // A change of one line of a 6,000-character reactive expression sent the whole expression again, with the risk of a
  // slip each time. update_field patch.defaultFromEdit: [{ find, replace }] changes the declared expression
  // (config.contextDefault, what defaultFrom compiled) where find is, once each, and sends it as defaultFrom: C8Oforms
  // compiles it as any defaultFrom. Refused, nothing saved, when find is not in it or more than once, or when the
  // expression that runs is no longer the one declared (No Code Studio changed it): defaultFrom is then sent whole.
  function expandExpressionEdits(operations, current) {
    var byId = componentsById(current);
    return ensureArray(operations).map(function (op, index) {
      if (!isPlainObjectValue(op) || operationActionOf(op) !== "update_field" || !isPlainObjectValue(op.patch) || !hasOwn(op.patch, "defaultFromEdit")) { return op; }
      var at = "operations[" + index + "] (update_field)";
      var ref = trimmed(op.fieldId || op.id || (typeof op.field === "string" ? op.field : ""));
      var named = trimmed(op.fieldName || op.name);
      var item = (ref.length && byId[ref]) || ensureArray(current.formulaire).filter(function (candidate) { return candidate && named.length && candidate.name === named; })[0];
      if (!item) { throw formsError("unknown_field", "Nothing was saved: " + at + " names no component (" + (named || ref) + ")."); }
      if (hasOwn(op.patch, "defaultFrom")) { throw formsError("unread_operation_key", "Nothing was saved: " + at + ": give defaultFrom (the whole value) or defaultFromEdit (parts of its expression), not both."); }
      var declared = item.config && item.config.contextDefault;
      if (!isPlainObjectValue(declared) || declared.source !== "expression" || typeof declared.expression !== "string") {
        throw formsError("no_expression", "Nothing was saved: " + item.name + " has no declared defaultFrom expression to change (config.contextDefault): send defaultFrom whole.");
      }
      var running = item.sources && item.sources.self && item.sources.self.vars && item.sources.self.vars.selfVar;
      if (!running || typeof running.str !== "string" || running.str.indexOf(declared.expression) < 0) {
        throw formsError("expression_changed_in_editor", "Nothing was saved: the expression " + item.name + " runs (sources.self.vars.selfVar) is no longer the one declared in config.contextDefault: No Code Studio changed it. Read it with nocode-form-get component and send defaultFrom whole.");
      }
      var text = declared.expression;
      ensureArray(op.patch.defaultFromEdit).forEach(function (edit, e) {
        var find = edit && edit.find != null ? String(edit.find) : "";
        var by = edit && (edit.replace != null ? edit.replace : edit["with"] != null ? edit["with"] : edit.by);
        if (!find.length || by == null) { throw formsError("invalid_expression_edit", "Nothing was saved: " + at + " defaultFromEdit[" + e + "] is { find: \"<exact text of the expression>\", replace: \"<new text>\" }."); }
        var times = text.split(find).length - 1;
        if (times !== 1) {
          throw formsError("expression_edit_not_found", "Nothing was saved: " + at + " defaultFromEdit[" + e + "]: " + JSON.stringify(find.length > 80 ? find.substring(0, 79) + "…" : find) +
            (times ? " is " + times + " times in the expression of " + item.name + ": give a longer find, found once." : " is not in the expression of " + item.name + " (spaces and quotes count): read it with nocode-form-get component."));
        }
        text = text.split(find).join(String(by));
      });
      var changed = clone(op, {});
      changed.patch = clone(op.patch, {});
      delete changed.patch.defaultFromEdit;
      changed.patch.defaultFrom = clone(declared, {});
      changed.patch.defaultFrom.expression = text;
      return changed;
    });
  }
  C8O.nocodeForms.expandExpressionEdits = expandExpressionEdits;

  // A merge patch is stored as given: a key a component does not have (patch.cols for a layout, whose columns are
  // config.cols; patch.values for a select, whose choices are children) was saved at its root, where the viewer never
  // reads it, and the edit answered saved. Each component the edit changed is compared with what it had and with the
  // prototype of its type (C8Oforms catalog): a key that appears at its root and is in neither is refused, nothing saved.
  var ROOT_KEYS_ALWAYS = ["id", "type", "name", "config", "sources", "sourcesMarkers", "sourcesCircles", "sourcesPolygons", "sourcesCenter", "actions",
    "conditions", "childrenRefs", "parentRef", "children", "flow"];
  function unreadRootKeys(current, edited, options) {
    var before = componentsById(current);
    var found = [];
    ensureArray(edited && edited.formulaire).forEach(function (item) {
      if (!item || item.id == null || !before[String(item.id)]) { return; }
      var old = before[String(item.id)];
      Object.keys(item).forEach(function (key) {
        if (hasOwn(old, key) || ROOT_KEYS_ALWAYS.indexOf(key) >= 0 || /^__/.test(key) || key.charAt(0) === "_") { return; }
        found.push({ item: item, old: old, key: key });
      });
    });
    if (!found.length) { return []; }
    var prototypes = {};
    try {
      ensureArray(formsRun("catalog", {}, options).catalog).forEach(function (proto) { if (proto && proto.type && !prototypes[proto.type]) { prototypes[proto.type] = proto; } });
    } catch (_noCatalog) {
      prototypes = {};
    }
    // the settings the C8Oforms of the server does not write (its table unwritten), read only when a key is refused
    var unwrittenTable = {};
    try { unwrittenTable = unwrittenSettings(formsRun("contract", {}, options)); } catch (_noContract) { unwrittenTable = {}; }
    return found.filter(function (entry) {
      var proto = prototypes[entry.item.type];
      return !(proto && hasOwn(proto, entry.key));
    }).map(function (entry) {
      var unwritten = unwrittenSettingOf(unwrittenTable, entry.item, entry.key);
      if (unwritten) {
        var page = pageNameOf(edited, entry.item);
        return entry.item.name + " (" + entry.item.type + "): patch." + entry.key + " is the setting " + unwritten.path + ", which the tools of this C8Oforms do not write. Reason: " +
          unwritten.reason + (/[.!?]$/.test(unwritten.reason) ? "" : ".") + askTheUser("set it", unwritten.reason, "", "on page \u00ab" + page + "\u00bb, component \u00ab" +
          entry.item.name + "\u00bb, setting " + unwritten.path);
      }
      var proto = prototypes[entry.item.type];
      var configs = [entry.old.config, proto && proto.config].filter(isPlainObjectValue);
      var inConfig = configs.some(function (config) { return hasOwn(config, entry.key); });
      // a key one level down in config, as the title of a modal is config.overlay.title (C8Oforms contract v32): the
      // edit merges a nested object key by key
      var nested = inConfig ? "" : configs.map(function (config) {
        return Object.keys(config).filter(function (name) { return isPlainObjectValue(config[name]) && hasOwn(config[name], entry.key); })[0] || "";
      }).filter(function (name) { return name.length; })[0] || "";
      var keys = Object.keys(proto || entry.old).filter(function (key) { return key !== "id"; });
      return entry.item.name + " (" + entry.item.type + "): patch." + entry.key + " is not a key of a " + entry.item.type + " as saved" +
        (inConfig ? ", whose " + entry.key + " is config." + entry.key + ": write patch.config." + entry.key :
          nested ? ", whose " + entry.key + " is config." + nested + "." + entry.key + ": write patch.config." + nested + "." + entry.key + " (the other keys of config." + nested + " are kept)" :
          " (its keys: " + keys.join(", ") + "): update_field merges the native shape, as nocode-form-get component shows it; add_field and create take the reduced keys");
    });
  }

  C8O.nocodeForms.edit = function (id, operations, options) {
    try {
      var requestedOperations = ensureArray(operations);
      if (!requestedOperations.length) { return nothingToSave("no_operations", "No operation given"); }
      if (requestedOperations.some(function (op) { return op && op.action === "finalize_baserow_bindings"; })) {
        if (requestedOperations.length !== 1) { throw new Error("finalize_baserow_bindings must be the only operation; resume the saved creation before other edits"); }
        return resumeBaserowFinalization(id, options);
      }
      var current = latestForWrite(id, options, "nocode-form-edit");
      if (current && (current.fetched === false || current.status === "conflict")) {
        return current;
      }
      var currentForm = current && current.res ? current.res : current;
      resolveAttachmentImages(requestedOperations, options);
      var keyRepairs = [];
      repairStyleWords(requestedOperations, keyRepairs, "operations");
      writeSaveReferences(requestedOperations, keyRepairs, "operations");
      var checkedOperations = checkEditOperations(expandStepPatches(expandFlowUpdates(expandExpressionEdits(requestedOperations, currentForm), currentForm, keyRepairs), currentForm, keyRepairs, options), keyRepairs);
      var applied = formsRun("edit", { form: currentForm, operations: checkedOperations, options: formsOptions(options) }, options);
      // a write that leaves the application as it was is not saved, and never answered as a change
      var unchanged = changeSummary(currentForm, applied.form);
      if (unchanged.nothing) {
        var same = nothingToSave("no_change", "These operations leave the application as it was (each value they give is the one it already has)");
        if (keyRepairs.length) { same.repairs = keyRepairs; }
        return same;
      }
      var unread = unreadRootKeys(currentForm, applied.form, options);
      if (unread.length) {
        return { status: "error", saved: false, error: { code: "unread_patch_key", message: "Nothing was saved: " + unread.join("; ") + "." } };
      }
      var saved = saveEditedForm(currentForm, applied.form, options);
      withRepairs(saved, operations, applied);
      if (keyRepairs.length) { saved.repairs = ensureArray(saved.repairs).concat(keyRepairs); }
      saved.operations = applied.operations;
      if (applied.referencesResolved.length) { saved.referencesResolved = applied.referencesResolved; }
      saved.allTypesPath = applied.allTypesPath;
      addWriteWarnings(saved, currentForm);
      focusWarnings(saved, currentForm, options);
      return describeWrite(saved, currentForm, options);
    } catch (e) {
      var failure = {
        status: "error",
        saved: false,
        error: {
          code: e && e.code ? e.code : "edit_failed",
          message: String(e && e.message ? e.message : e)
        }
      };
      if (e && e.flowsInUse) { failure.error.flowsInUse = e.flowsInUse; }
      return failure;
    }
  };
  // What the form tools answer an agent: the form without its empty values and empty condition groups, the write
  // without the CouchDB transport details (internal host and headers) and the authentication without the token
  // payload. Sources and actions stay exactly as saved, since an agent copies them into its edits. A three-page
  // application went from 21 KB to 10 KB, for each create, edit and read. config.contextDefault stays as saved too:
  // nocode-form-validate compiles it again and compares with selfVar, and without its fallback "" every defaultFrom
  // read back looked stale (29/10).
  var AGENT_VIEW_VERBATIM_KEYS = { sources: true, sourcesMarkers: true, sourcesCircles: true, sourcesPolygons: true, sourcesCenter: true, actions: true, contextDefault: true };
  function agentView(value) {
    if (Array.isArray(value)) {
      return value.map(function (item) { return agentView(item); });
    }
    if (!value || typeof value !== "object") {
      return value;
    }
    var out = {};
    Object.keys(value).forEach(function (key) {
      var item = value[key];
      if (key === "_c8oMeta") { return; }
      if (AGENT_VIEW_VERBATIM_KEYS[key] === true) { out[key] = item; return; }
      if (key === "conditions" && item && typeof item === "object" && !Array.isArray(item)) {
        var kept = {};
        Object.keys(item).forEach(function (name) {
          var group = item[name];
          if (group && typeof group === "object" && (ensureArray(group.conds).length || ensureArray(group.groups).length)) { kept[name] = group; }
        });
        if (Object.keys(kept).length) { out[key] = kept; }
        return;
      }
      var compact = agentView(item);
      if (compact === "" || compact == null) { return; }
      if (typeof compact === "object" && !Array.isArray(compact) && !Object.keys(compact).length) { return; }
      out[key] = compact;
    });
    return out;
  }
  // A saved form whose view is larger than this is not answered whole: the 5.6 MB application of the Pilotage KPI import
  // (test-nocode, 23/11) answered nearly 3 million characters to each edit, cut to its first 14,000 for the agent and too
  // large to keep in pages, at the cost of converting it twice more on the server.
  var AGENT_FORM_MAX_CHARS = 200000;
  // What one answer holds, as the client weighs it (js/mcp_answer_pages.js: 14,000 characters of JSON indented by 2, less
  // the room of the other fields): a form over it is read by its outline, then by parts.
  var WHOLE_FORM_ONE_ANSWER = 12500;
  function formOutline(view, chars) {
    var components = Array.isArray(view.formulaire) ? view.formulaire.length : 0;
    var pages = (Array.isArray(view.pages) ? view.pages : []).map(function (page) { return page && (page.name || page.pageTechName); }).filter(function (name) { return name != null && String(name).length; });
    return {
      form: { _id: view._id, _rev: view._rev, name: view.name },
      formOmitted: {
        chars: chars,
        components: components,
        pages: pages.slice(0, 40),
        reason: "The saved form is " + chars + " characters: only its id, revision and name are answered.",
        read: "Read what you need to check with nocode-form-get component, page or flow (a name or an id), or find (a word), never the whole form."
      }
    };
  }
  function agentResult(result) {
    if (!result || typeof result !== "object" || Array.isArray(result)) {
      return result;
    }
    // The id and the revision first: an agent that cut a long answer to summarize it lost the id of its new form.
    var out = {};
    var savedId = (result.response && result.response.id) || (result.form && result.form._id);
    var savedRev = (result.response && result.response.rev) || (result.form && result.form._rev);
    if (savedId != null) { out.id = String(savedId); }
    if (savedRev != null) { out.rev = String(savedRev); }
    // then what the write took out of the application (describeWrite), before the rest: an agent that reads the start of
    // a long answer reads it
    ["status", "saved", "removed"].forEach(function (key) { if (hasOwn(result, key)) { out[key] = result[key]; } });
    Object.keys(result).forEach(function (key) { if (!hasOwn(out, key)) { out[key] = result[key]; } });
    if (out.validation && typeof out.validation === "object") { groupWarnings(out.validation, result.form); }
    // an edit or an update answers what it changed, not the form (describeWrite): its id, revision and name, as a form
    // too large to answer does, and each issue and warning with the name of its component, flow or page
    var light = out.__lightAnswer === true;
    delete out.__lightAnswer;
    if (light && out.form && typeof out.form === "object") {
      if (out.validation && typeof out.validation === "object") { nameValidationOwners(out.validation, result.form); }
      out.form = { _id: result.form._id, _rev: result.form._rev, name: result.form.name };
      out.formNotAnswered = out.saved === true
        ? "The saved form is not answered: changed lists what this write did, with the ids and names to use next. To check a part, read it with nocode-form-get component, page or flow; whole:true on this call answers the saved form whole (many answer pages)."
        : "Nothing was saved, and the form is not answered: each issue names its component, flow or page. Read a part with nocode-form-get component, page or flow.";
    }
    if (!light && out.form && typeof out.form === "object") {
      out.form = agentView(out.form);
      var formChars = JSON.stringify(out.form).length;
      if (formChars > AGENT_FORM_MAX_CHARS) {
        var outline = formOutline(out.form, formChars);
        out.form = outline.form;
        out.formOmitted = outline.formOmitted;
      }
    }
    if (out.response && typeof out.response === "object") { out.response = agentView(out.response); }
    if (out.authentication && typeof out.authentication === "object") {
      var auth = { status: out.authentication.status, authenticated: out.authentication.authenticated === true, user: out.authentication.user };
      if (out.authentication.error) { auth.error = out.authentication.error; }
      out.authentication = auth;
    }
    delete out.allTypesPath;
    delete out.thumbnailSent;
    return out;
  }
  ["create", "update", "edit"].forEach(function (name) {
    var raw = C8O.nocodeForms[name];
    C8O.nocodeForms[name] = function () { return agentResult(raw.apply(null, arguments)); };
  });
  // nocode-form-get find: every text of the form a user sees that holds a word, found by the C8Oforms of the server (it
  // knows where its components keep their texts), then the same word in what a user does not read but the application
  // runs: card templates, expressions, filters, the variables a save writes, conditions and sources (codeMatches).
  // Usage feedback (25/11): find only looked at visible texts, and the only way to read one card template or one
  // expression of a 615,000-character application was to read it whole.
  function findText(form, query, options) {
    var found = formsRun("findText", { form: form, query: query }, options);
    var seen = {};
    ensureArray(found && found.matches).forEach(function (match) { if (match && match.path) { seen[String(match.path)] = true; } });
    var code = codeFind(form, query, seen);
    found.codeMatches = code.matches;
    found.codeCount = code.count;
    return found;
  }
  C8O.nocodeForms.findText = findText;

  // ---- a part of a form: one component, page or flow, an outline, and the stored values that hold a word -------------

  function foldText(value) {
    var text = String(value == null ? "" : value).toLowerCase();
    try {
      if (typeof text.normalize === "function") { return text.normalize("NFD").replace(/[̀-ͯ]/g, ""); }
    } catch (_noNormalize) {}
    try {
      return String(Packages.java.text.Normalizer.normalize(text, Packages.java.text.Normalizer.Form.NFD)).replace(/[̀-ͯ]/g, "");
    } catch (_noJavaNormalizer) {}
    return text;
  }

  // The names or ids an agent gives: an array (a Java list from the engine too), a JSON array as text, the text of a list
  // the engine wrote ("[a, b]", as contractSectionList reads it), or one name, kept whole (a name may hold a comma).
  function partRefs(value) {
    if (value == null || value === "") { return []; }
    if (!Array.isArray(value) && typeof value === "object" && typeof value.size === "function" && typeof value.get === "function") {
      var listed = [];
      for (var i = 0; i < value.size(); i++) { listed.push(value.get(i)); }
      value = listed;
    }
    if (Array.isArray(value)) { return value.map(function (item) { return trimmed(item); }).filter(function (item) { return item.length > 0; }); }
    var text = trimmed(value);
    if (/^\[[\s\S]*\]$/.test(text)) {
      try { return partRefs(JSON.parse(text)); } catch (_notJsonList) {}
      return text.replace(/^\[|\]$/g, "").split(",").map(function (item) { return trimmed(item).replace(/^["']|["']$/g, ""); }).filter(function (item) { return item.length > 0; });
    }
    return text.length ? [text] : [];
  }

  // The page a component is shown on: the page of its root container (a nested component may name another page).
  function rootPageOf(byId, item) {
    var current = item;
    var seen = {};
    while (current && current.parentRef != null && byId[String(current.parentRef)] && !seen[String(current.parentRef)]) {
      seen[String(current.parentRef)] = true;
      current = byId[String(current.parentRef)];
    }
    return current && current.config ? current.config.page : null;
  }

  function componentsById(form) {
    var byId = {};
    ensureArray(form && form.formulaire).forEach(function (item) { if (item && item.id != null) { byId[String(item.id)] = item; } });
    return byId;
  }

  // One named thing among items: by id, by exact name, by name without case and accents, by number from 1 (pages).
  function resolvePart(items, ref, keys, byNumber) {
    var wanted = trimmed(ref);
    var folded = foldText(wanted);
    var i;
    for (i = 0; i < items.length; i++) {
      if (!items[i]) { continue; }
      for (var k = 0; k < keys.length; k++) {
        if (items[i][keys[k]] != null && String(items[i][keys[k]]) === wanted) { return items[i]; }
      }
    }
    var loose = items.filter(function (item) {
      return item && keys.some(function (key) { return item[key] != null && foldText(item[key]) === folded; });
    });
    if (loose.length === 1) { return loose[0]; }
    if (byNumber && /^[1-9][0-9]*$/.test(wanted) && Number(wanted) <= items.length) { return items[Number(wanted) - 1]; }
    return null;
  }

  // What to tell an agent when a name matches nothing: the names that hold it, else the first names of the form.
  function partSuggestions(items, ref, key) {
    var folded = foldText(ref);
    var names = items.map(function (item) { return item && item[key] != null ? String(item[key]) : null; }).filter(function (name) { return name != null && name.length; });
    var close = names.filter(function (name) { var f = foldText(name); return f.indexOf(folded) >= 0 || (f.length >= 3 && folded.indexOf(f) >= 0); });
    return (close.length ? close : names).slice(0, 15);
  }

  function partName(item) {
    return item ? (item.name != null && String(item.name).length ? String(item.name) : String(item.id)) : null;
  }

  // nocode-form-get component, page, flow: those parts of the saved form, each as the tools answer a form (agentView),
  // instead of the whole form. A container lists its children (id, name, type): ask them by name to read them.
  function formParts(form, ask) {
    var byId = componentsById(form);
    var pages = ensureArray(form.pages);
    var flows = ensureArray(form.flows);
    var formulaire = ensureArray(form.formulaire);
    var pageNames = {};
    pages.forEach(function (page) { if (page) { pageNames[String(page.pageTechName)] = page.name; } });
    var answer = { status: "ok", fetched: true, id: String(form._id), rev: String(form._rev), name: form.name };
    var notFound = [];
    function children(item) {
      return ensureArray(item.childrenRefs).map(function (ref) {
        var child = byId[String(ref)];
        return child ? { id: String(child.id), name: child.name, type: child.type } : { id: String(ref), missing: true };
      });
    }
    function componentView(item) {
      var view = agentView(item);
      var page = rootPageOf(byId, item);
      if (page != null) { view.shownOnPage = pageNames[String(page)] || page; }
      if (ensureArray(item.childrenRefs).length) { view.children = children(item); }
      return view;
    }
    var componentRefs = partRefs(ask.component);
    if (componentRefs.length) {
      answer.components = [];
      componentRefs.forEach(function (ref) {
        var item = resolvePart(formulaire, ref, ["id", "name"], false);
        if (!item) { notFound.push({ component: ref, known: partSuggestions(formulaire, ref, "name") }); return; }
        answer.components.push(componentView(item));
      });
    }
    var pageRefs = partRefs(ask.page);
    if (pageRefs.length) {
      answer.pages = [];
      pageRefs.forEach(function (ref) {
        var page = resolvePart(pages, ref, ["pageTechName", "name"], true);
        if (!page) { notFound.push({ page: ref, known: partSuggestions(pages, ref, "name") }); return; }
        var onPage = formulaire.filter(function (item) { return item && item.config && String(rootPageOf(byId, item)) === String(page.pageTechName); });
        answer.pages.push({ page: agentView(page), components: onPage.map(function (item) { return componentView(item); }) });
      });
    }
    var flowRefs = partRefs(ask.flow);
    if (flowRefs.length) {
      answer.flows = [];
      flowRefs.forEach(function (ref) {
        var flow = resolvePart(flows, ref, ["id", "name"], false);
        if (!flow) { notFound.push({ flow: ref, known: partSuggestions(flows, ref, "name") }); return; }
        var view = agentView(flow);
        var users = formulaire.filter(function (item) { return item && item.flow != null && String(item.flow) === String(flow.id); }).map(function (item) { return partName(item); });
        if (users.length) { view.usedBy = users; }
        answer.flows.push(view);
      });
    }
    if (notFound.length) {
      answer.notFound = notFound;
      answer.next = "Give the exact name or id of each part not found (known lists names of the form), or read the outline with nocode-form-get outline:true.";
    }
    return answer;
  }
  C8O.nocodeForms.formParts = formParts;

  // The map of a form: its pages with their components (name and type, nested ones under their container) and its flows,
  // to choose the parts to read. Answered by nocode-form-get outline:true, and in place of a form too large to answer whole.
  function formMap(form) {
    var byId = componentsById(form);
    var formulaire = ensureArray(form.formulaire);
    function entry(item, depth) {
      var text = partName(item) + ":" + item.type;
      var kids = ensureArray(item.childrenRefs).map(function (ref) { return byId[String(ref)]; }).filter(function (child) { return !!child; });
      if (!kids.length || depth > 6) { return text; }
      var out = {};
      out[text] = kids.map(function (child) { return entry(child, depth + 1); });
      return out;
    }
    var pages = ensureArray(form.pages).map(function (page, index) {
      var top = formulaire.filter(function (item) { return item && item.parentRef == null && item.config && String(item.config.page) === String(page.pageTechName); });
      return { number: index + 1, name: page.name, pageTechName: page.pageTechName, components: top.map(function (item) { return entry(item, 0); }) };
    });
    var flows = ensureArray(form.flows).map(function (flow) {
      var item = { id: flow.id, name: flow.name, steps: ensureArray(flow.elements).length };
      var triggers = ensureArray(flow.triggers).map(function (trigger) { return typeof trigger === "string" ? trigger : trigger && (trigger.on || trigger.type); }).filter(function (on) { return !!on; });
      if (triggers.length) { item.on = triggers; }
      return item;
    });
    return { pages: pages, flows: flows, components: formulaire.length };
  }
  C8O.nocodeForms.formMap = formMap;

  function flag(value) {
    return value === true || trimmed(value).toLowerCase() === "true";
  }

  // The shared style sheets of a form by name (C8Oforms operation sharedStyleSheets, contract v64 and later), since the
  // form keeps their keys in config.sharedStyleSheets: follows "default" or "chosen", its sheets, and the sheets of the
  // server sharedStyleSheets can name. null with an older C8Oforms, which has no such operation.
  function sharedStyleSheetsOf(form, options) {
    try {
      return formsRun("sharedStyleSheets", { form: { config: form && form.config } }, options);
    } catch (_olderForms) {
      return null;
    }
  }
  // An answer of nocode-form-get with the shared style sheets of the form, when C8Oforms gives them.
  function withStyleSheets(answer, form, options) {
    var sheets = sharedStyleSheetsOf(form, options);
    if (sheets && typeof sheets === "object") { answer.sharedStyleSheets = sheets; }
    return answer;
  }

  // nocode-form-get: the saved form, some of its parts (component, page, flow), its outline, or the texts that hold a
  // word (find). A form whose view is over AGENT_FORM_MAX_CHARS answers its outline unless whole:true is asked. The whole
  // form and the outline come with the shared style sheets of the application by name (sharedStyleSheets).
  // nocode-form-get: the form as saved, or the revision asked (2026-12-10 B1), whose answer says which revision it is.
  C8O.nocodeForms.read = function (id, ask, options) {
    var current = getForm(id, options);
    if (current && current.fetched === false) { return current; }
    var revision = current && current.__c8oRevision;
    if (revision && revision.unsupported) {
      return {
        status: "unavailable",
        fetched: false,
        error: {
          code: "revision_not_supported",
          message: "The C8Oforms of this server reads the latest revision of a form only (" + revision.latest + "): revision " + revision.asked +
            " was not read, and the latest is not answered instead. Read the latest without rev, or ask the user to look in the version history of No Code Studio."
        },
        revision: { asked: revision.asked, latest: revision.latest }
      };
    }
    return withRevision(readSaved(current, ask, options), revision);
  };

  // The revision a read answered, when one was asked or listed: an older one is said, never taken for the latest.
  function withRevision(answer, revision) {
    if (!revision || !answer || typeof answer !== "object") { return answer; }
    var out = { latest: String(revision.latest) };
    if (revision.asked != null) {
      out.asked = String(revision.asked);
      out.read = String(revision.read);
      out.current = revision.current === true;
      if (!out.current) {
        out.note = "This is revision " + out.read + ", not the latest (" + out.latest + "): what it holds is how the form was then, read only. " +
          "To change the form, read the latest without rev first; a write with this rev is refused (revision_changed).";
      }
    }
    if (revision.available != null) { out.available = revisionList(revision); }
    answer.revision = out;
    return answer;
  }

  function readSaved(current, ask, options) {
    var question = ask || {};
    var wanted = trimmed(question.find);
    var asksParts = partRefs(question.component).length + partRefs(question.page).length + partRefs(question.flow).length > 0;
    var answer;
    if (flag(question.warnings)) {
      // the warnings of the saved form, those of the parts asked when some are, the repeated ones grouped; the flow steps
      // No Code Studio wrote that the tools do not write are warnings, as an edit answers them (keepEditorFlowElements)
      var validation = keepEditorFlowElements(validateForm(current, withOption(options, "stored", current)).validation, current, current, options);
      answer = { status: "ok", fetched: true, id: String(current._id), rev: String(current._rev), name: current.name };
      if (asksParts) {
        var parts = formParts(current, question);
        var owners = {};
        ensureArray(parts.components).forEach(function (item) { owners["c:" + item.id] = true; });
        ensureArray(parts.flows).forEach(function (item) { owners["f:" + item.id] = true; });
        ensureArray(parts.pages).forEach(function (item) {
          owners["p:" + item.page.pageTechName] = true;
          ensureArray(item.components).forEach(function (component) { owners["c:" + component.id] = true; });
        });
        var keep = function (item) { return item && owners[warningAnchor(current, item.path).owner] === true; };
        validation.issues = ensureArray(validation.issues).filter(keep);
        validation.warnings = ensureArray(validation.warnings).filter(keep);
        validation.issueCount = validation.issues.length;
        validation.warningCount = validation.warnings.length;
        if (parts.notFound) { answer.notFound = parts.notFound; }
      }
      answer.validation = groupWarnings(validation, current);
      return answer;
    }
    if (wanted.length) {
      // only the texts that hold the word, not the whole form
      var found = findText(current, wanted, options);
      answer = { status: "ok", fetched: true, id: String(current._id), rev: String(current._rev), find: wanted, count: found.count, matches: found.matches,
        codeCount: found.codeCount, codeMatches: found.codeMatches };
      if (asksParts) {
        var withParts = formParts(current, question);
        ["components", "pages", "flows", "notFound", "next"].forEach(function (key) { if (hasOwn(withParts, key)) { answer[key] = withParts[key]; } });
      }
      return answer;
    }
    if (asksParts) { return formParts(current, question); }
    if (trimmed(question.outline).toLowerCase() === "app") {
      return { status: "ok", fetched: true, id: String(current._id), rev: String(current._rev), name: current.name, appOutline: appOutlineOf(current, options) };
    }
    if (flag(question.outline)) {
      return withStyleSheets({ status: "ok", fetched: true, id: String(current._id), rev: String(current._rev), name: current.name, outline: formMap(current) }, current, options);
    }
    // The same revision read whole again in a conversation answers its outline and how to read a part (test-nocode 10/12:
    // the first turn after Flash read « Suivi de projets » whole 6 times, 6 answer pages each, about 100 s).
    // per user and conversation: the conversation id comes from a header of the client
    var conversationId = trimmed(options && options.conversationId);
    if (conversationId.length) { conversationId = trimmed(current.__c8oUser) + "|" + conversationId; }
    var outlines = conversationId.length ? appOutlineModule() : null;
    if (outlines && !flag(question.whole)) {
      var before = outlines.wholeRead(conversationId, current._id);
      if (before && before.rev === String(current._rev)) {
        var minutes = Math.max(1, Math.round((outlines.now() - before.at) / 60000));
        return {
          status: "ok", fetched: true, id: String(current._id), rev: String(current._rev), name: current.name,
          alreadyRead: {
            rev: before.rev,
            message: "This conversation already read this form whole at this revision (" + before.rev + ", about " + minutes + " min ago): it has not changed since. " +
              "Its outline is below. Read only the part you need: component, page or flow (names from the outline), find for a word, warnings for the validation; " +
              "whole:true reads it whole again."
          },
          appOutline: appOutlineOf(current, options)
        };
      }
    }
    var view = agentView(current);
    if (!flag(question.whole)) {
      var chars = JSON.stringify(view).length;
      if (chars > AGENT_FORM_MAX_CHARS) {
        return withStyleSheets({
          status: "ok", fetched: true, id: String(current._id), rev: String(current._rev), name: current.name,
          formOmitted: {
            chars: chars,
            reason: "The saved form is " + chars + " characters: its outline is answered instead.",
            read: "Read the parts you need with component, page or flow (names or ids from the outline), a word with find, or the whole form with whole:true (" + Math.ceil(chars / 14000) + " answer pages)."
          },
          outline: formMap(current)
        }, current, options);
      }
    }
    // A form that does not fit one answer is not answered whole unless asked (whole:true): an application of 113,000
    // characters came in 11 answer pages, 210,000 characters as the client weighs them (JSON indented by 2, 4 characters
    // in 10 of indentation), of which an agent that changes a label or moves a button needs a few names (10/12). Its
    // outline (the pages, their inputs, buttons and what they do, the tables) says what to read next.
    if (!flag(question.whole)) {
      var weighed = JSON.stringify(view, null, 2).length;
      if (weighed > WHOLE_FORM_ONE_ANSWER) {
        var lines = appOutlineOf(current, options);
        // an answer page holds about 10,500 characters of the form as it is stored in pages (measured: 112,904 in 11)
        var answerPages = Math.ceil(JSON.stringify(view).length / 10500);
        var narrow = {
          status: "ok", fetched: true, id: String(current._id), rev: String(current._rev), name: current.name,
          formNotAnswered: {
            chars: weighed,
            pages: answerPages,
            reason: "The form is " + weighed + " characters, about " + answerPages + " answer pages: its outline is answered instead.",
            read: "Read only the part you need: component, page or flow (names from the outline), find for a word, warnings for the validation. " +
              "An edit (nocode-form-edit) takes these names and answers what it changed. whole:true answers the form whole (about " + answerPages + " answer pages): rarely needed."
          }
        };
        if (lines) { narrow.appOutline = lines; } else { narrow.outline = formMap(current); }
        return withStyleSheets(narrow, current, options);
      }
    }
    if (outlines) { outlines.rememberWholeRead(conversationId, current._id, current._rev); }
    return withStyleSheets({ status: "ok", fetched: true, form: view }, current, options);
  }

  // js/nocode_app_outline.js, loaded when first needed; null where it cannot be (the outline is then left out).
  function appOutlineModule() {
    try {
      if (typeof C8O.nocodeAppOutline === "undefined" || typeof C8O.nocodeAppOutline.lines !== "function") {
        include("js/nocode_app_outline.js");
      }
      return C8O.nocodeAppOutline;
    } catch (_noOutlineModule) {
      return null;
    }
  }

  // The outline of an application (js/nocode_app_outline.js), its tables read with the account of the user; the outline
  // without them when they cannot be read.
  function appOutlineOf(form, options) {
    var outlines = appOutlineModule();
    if (!outlines) { return null; }
    try {
      return outlines.read(form, form.__c8oUser, options && options.token).lines;
    } catch (_noTables) {
      try { return outlines.lines(form, []); } catch (_noOutline) { return null; }
    }
  }
  C8O.nocodeForms.appOutline = appOutlineOf;

  // Where a stored value is, in words, from its path (generic: the keys the components, steps and sources use).
  function codePlace(path) {
    if (/\/config\/galleryTemplate(\/|$)/.test(path)) { return "card template"; }
    if (/\/config\/contextDefault(\/|$)/.test(path)) { return "defaultFrom declaration"; }
    if (/\/sources\/self\/vars\/selfVar(\/|$)/.test(path)) { return "expression"; }
    if (/\/conditions\//.test(path)) { return "condition"; }
    if (/[Ff]ilter/.test(path)) { return "filter"; }
    if (/[Ss]ort/.test(path)) { return "sort"; }
    if (/\/actions\//.test(path) || /forms_freeVars|forms_id|forms_values/.test(path)) { return "record variables"; }
    if (/\/sources[A-Za-z]*\//.test(path)) { return "source"; }
    if (/[Ss]tyle|\/config\/html$|\/css/.test(path)) { return "style or html"; }
    return "value";
  }

  var CODE_FIND_MAX = 40;
  var CODE_SNIPPET = 80;
  var CODE_SKIPPED_KEYS = { _id: true, _rev: true, id: true, pageTechName: true, parentRef: true, childrenRefs: true, page: true, fakeId: true };
  // Every stored text that holds the word and is not a visible text C8Oforms already answered (seen: their paths).
  function codeFind(form, query, seen) {
    var wanted = foldText(trimmed(query));
    var matches = [];
    var total = 0;
    if (!wanted.length || !form || typeof form !== "object") { return { matches: matches, count: 0 }; }
    var byId = componentsById(form);
    var pageNames = {};
    ensureArray(form.pages).forEach(function (page) { if (page) { pageNames[String(page.pageTechName)] = page.name; } });
    function visit(value, path, owner, depth) {
      if (value == null || depth > 40) { return; }
      if (typeof value === "string") {
        if (seen[path]) { return; }
        var folded = foldText(value);
        var at = folded.indexOf(wanted);
        if (at < 0) { return; }
        var times = folded.split(wanted).length - 1;
        total++;
        if (matches.length < CODE_FIND_MAX) {
          var start = Math.max(0, at - CODE_SNIPPET);
          var end = Math.min(value.length, at + wanted.length + CODE_SNIPPET);
          var match = { where: codePlace(path), path: path, text: (start > 0 ? "…" : "") + value.substring(start, end) + (end < value.length ? "…" : "") };
          if (times > 1) { match.times = times; }
          if (value.length > end - start) { match.length = value.length; }
          Object.keys(owner).forEach(function (key) { if (owner[key] != null && owner[key] !== "") { match[key] = owner[key]; } });
          matches.push(match);
        }
        return;
      }
      if (typeof value !== "object") { return; }
      if (Array.isArray(value)) {
        value.forEach(function (item, index) { visit(item, path + "/" + index, owner, depth + 1); });
        return;
      }
      Object.keys(value).forEach(function (key) {
        if (CODE_SKIPPED_KEYS[key] === true || key === "_c8oMeta") { return; }
        visit(value[key], path + "/" + key, owner, depth + 1);
      });
    }
    ensureArray(form.pages).forEach(function (page, index) {
      if (page) { visit(page, "/pages/" + index, { page: page.name }, 0); }
    });
    ensureArray(form.formulaire).forEach(function (item, index) {
      if (!item || typeof item !== "object") { return; }
      var page = rootPageOf(byId, item);
      visit(item, "/formulaire/" + index, { component: item.name, type: item.type, page: page != null ? pageNames[String(page)] || page : null }, 0);
    });
    ensureArray(form.flows).forEach(function (flow, index) {
      if (!flow || typeof flow !== "object") { return; }
      Object.keys(flow).forEach(function (key) {
        if (key === "elements" || CODE_SKIPPED_KEYS[key] === true) { return; }
        visit(flow[key], "/flows/" + index + "/" + key, { flow: flow.id }, 1);
      });
      ensureArray(flow.elements).forEach(function (element, e) {
        if (element) { visit(element, "/flows/" + index + "/elements/" + e, { flow: flow.id, step: element.name || element.type }, 1); }
      });
    });
    if (form.config) { visit(form.config, "/config", {}, 0); }
    return { matches: matches, count: total };
  }
  C8O.nocodeForms.codeFind = codeFind;
  C8O.nocodeForms.agentView = agentView;
  C8O.nocodeForms.AGENT_FORM_MAX_CHARS = AGENT_FORM_MAX_CHARS;
  // The bearer of the call: the token given, else the Authorization header of the request.
  C8O.nocodeForms.callerToken = function (options) {
    return trimmed(options && options.token) || requestBearerToken();
  };
  C8O.nocodeForms.parseObject = parseObject;
  C8O.nocodeForms.assertStrictJsonText = assertStrictJsonText;
  C8O.nocodeForms.parseArray = parseArray;
  C8O.nocodeForms.parseOperations = parseOperations;
})();
