// next-steps: the agent's own follow-ups at the end of a turn of the Tigo panel ("Prochaines étapes", 10/12).
//
// An agent often ends a turn on an offer in prose ("je peux supprimer les données d'exemple en une opération"): rules on
// the application's metadata cannot know that the rows are sample data or that the theme just changed, the agent does.
// It calls next-steps last, with one to three steps; the tool writes nothing and answers the steps it kept, cleaned. The
// Tigo panel (lib_ConvertigoAssistant, js/agent_bridge_client.js) reads them from the events of the turn and shows them
// as chips under the answer: a click puts the prompt in the composer and never sends it, the next message removes them.
//
// A step: {label, prompt, kind, target}.
// - label: what the chip shows, a few words (60 characters at most, cut beyond).
// - prompt: the whole request the click puts in the composer, in the user's language (350 characters at most).
// - kind: "prompt" (default), or "ui-action" for a screen of No Code Studio the user opens himself (the agent cannot):
//   target is then one of UI_TARGETS and the prompt says where to click; the panel shows it and never sends it.
// - target: optional, what the step acts on (publish, validate, database, sample-data, design, page:<name>,
//   table:<name>...): the panel drops its own suggestion of the same target.
//
// Listed only to a Tigo conversation (the X-Convertigo-Conversation-Id the Agent Bridge sends): no other client has a
// panel to show them. The argument steps reaches the sequence variable stepList (js/mcp_endpoint_router.js
// ARGUMENT_ALIASES): an engine drops a sequence variable named steps. Pure functions, so that the Node tests run the same
// code as the engine.
if (typeof C8O === "undefined") {
  var C8O = {};
}

C8O.nextSteps = C8O.nextSteps || {};

(function (api) {
  api.SEQUENCE = "tools_next_steps";
  api.TOOL = "next-steps";
  api.MAX_STEPS = 3;
  api.LABEL_MAX = 60;
  // A Claude Code session hands the panel the answer only, as text cut at 1,800 characters: three steps fit in it.
  api.PROMPT_MAX = 350;
  api.TARGET_MAX = 40;
  api.KINDS = ["prompt", "ui-action"];
  // The screens of No Code Studio a ui-action step names: the panel has no way to open them yet, its prompt says where.
  api.UI_TARGETS = ["share", "qr", "templates", "preview"];

  var LABEL_KEYS = ["label", "title", "text", "name"];
  var PROMPT_KEYS = ["prompt", "message", "request", "question", "body"];
  var KIND_KEYS = ["kind", "type"];
  var TARGET_KEYS = ["target", "on", "screen", "subject"];

  // A sequence variable reaches the engine's Rhino as a String object (typeof "object", no getClass): plain text first.
  function javaText(value) {
    return value != null && typeof value === "object" && !Array.isArray(value) &&
      (Object.prototype.toString.call(value) === "[object String]" || typeof value.getClass === "function") ? String(value) : value;
  }

  function text(value) {
    value = javaText(value);
    return value == null ? "" : String(value);
  }

  function isObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  // Control characters out, spaces collapsed; a label keeps one line, a prompt its line breaks.
  function clean(value, multiline) {
    var source = text(value).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, " ");
    if (!multiline) {
      return source.replace(/\s+/g, " ").trim();
    }
    return source.split("\n").map(function (line) { return line.replace(/\s+/g, " ").trim(); }).join("\n")
      .replace(/\n{3,}/g, "\n\n").trim();
  }

  // Cut at a word when one ends in the last fifth, with an ellipsis.
  function cut(value, max) {
    if (value.length <= max) {
      return value;
    }
    var head = value.substring(0, max - 1);
    var space = head.lastIndexOf(" ");
    if (space > max * 0.8) {
      head = head.substring(0, space);
    }
    return head.replace(/[\s.,;:!?-]+$/, "") + "…";
  }

  function first(item, keys) {
    for (var i = 0; i < keys.length; i++) {
      var value = javaText(item[keys[i]]);
      if (value != null && String(value).trim() !== "") {
        return value;
      }
    }
    return "";
  }

  // The steps as the agent gave them: an array, a JSON text of one (twice encoded too), one step alone, or {steps}.
  function listOf(value, depth) {
    value = javaText(value);
    depth = depth || 0;
    if (value == null || value === "") {
      return [];
    }
    if (typeof value === "string") {
      var source = value.trim();
      if (!source.length) {
        return [];
      }
      if (depth < 3 && /^["[{]/.test(source)) {
        try {
          return listOf(JSON.parse(source), depth + 1);
        } catch (_notJson) {}
      }
      return [{ label: source, prompt: source }];
    }
    if (Array.isArray(value)) {
      return value;
    }
    if (isObject(value) && depth < 3) {
      var inner = value.steps || value.nextSteps || value.items || value.suggestions;
      if (inner != null) {
        return listOf(inner, depth + 1);
      }
      return [value];
    }
    return [];
  }

  // A text alone stands for its label and its prompt.
  function stepOf(item) {
    item = javaText(item);
    if (typeof item === "string") {
      return { label: item, prompt: item };
    }
    return isObject(item) ? item : null;
  }

  function key(value) {
    return clean(value, false).toLowerCase().replace(/[’']/g, "'").replace(/[.!?…]+$/, "");
  }

  // The steps kept, cleaned, and the ones dropped with why: {steps, dropped: [{index, label, reason}]}.
  api.normalize = function (value) {
    var list = listOf(value, 0);
    var steps = [];
    var dropped = [];
    var seenLabels = {};
    var seenTargets = {};
    for (var i = 0; i < list.length; i++) {
      var item = stepOf(list[i]);
      var label = item ? cut(clean(first(item, LABEL_KEYS), false), api.LABEL_MAX) : "";
      var prompt = item ? cut(clean(first(item, PROMPT_KEYS), true), api.PROMPT_MAX) : "";
      var kind = item ? clean(first(item, KIND_KEYS), false).toLowerCase().replace(/[\s_]+/g, "-") : "";
      var target = item ? cut(clean(first(item, TARGET_KEYS), false), api.TARGET_MAX) : "";
      var drop = function (reason) { dropped.push({ index: i, label: label, reason: reason }); };
      if (!item || (!label.length && !prompt.length)) {
        drop("empty");
        continue;
      }
      if (!label.length) {
        label = cut(clean(prompt, false), api.LABEL_MAX);
      }
      if (!prompt.length) {
        prompt = label;
      }
      if (kind === "uiaction" || kind === "ui" || kind === "action") {
        kind = "ui-action";
      }
      if (api.KINDS.indexOf(kind) === -1) {
        kind = "prompt";
      }
      if (kind === "ui-action") {
        target = target.toLowerCase();
        if (api.UI_TARGETS.indexOf(target) === -1) {
          drop("unknown_screen");
          continue;
        }
      }
      var targetKey = key(target);
      if (seenLabels[key(label)] || (targetKey.length && seenTargets[targetKey])) {
        drop("duplicate");
        continue;
      }
      if (steps.length >= api.MAX_STEPS) {
        drop("over_limit");
        continue;
      }
      seenLabels[key(label)] = true;
      if (targetKey.length) {
        seenTargets[targetKey] = true;
      }
      var step = { label: label, prompt: prompt, kind: kind };
      if (target.length) {
        step.target = target;
      }
      steps.push(step);
    }
    return { steps: steps, dropped: dropped };
  };

  var REASONS = {
    empty: "no label and no prompt",
    unknown_screen: "kind ui-action names one of the screens " + api.UI_TARGETS.join(", ") + " as its target",
    duplicate: "the same label or target as a step kept",
    over_limit: api.MAX_STEPS + " steps at most"
  };

  function conversationOf(value) {
    var id = text(value).trim();
    return /^[A-Za-z0-9._-]{1,128}$/.test(id) ? id : "";
  }

  // Whether tools/list shows the tool: to a Tigo conversation only (the header the Agent Bridge sends to the MCP for
  // Vibe, Claude and Codex), whose panel shows the steps. requestObject: the HttpServletRequest of the call, or null.
  api.listed = function (requestObject) {
    try {
      return conversationOf(requestObject ? requestObject.getHeader("X-Convertigo-Conversation-Id") : "").length > 0;
    } catch (_noRequest) {
      return false;
    }
  };

  // The tool. args: {steps}; options: {conversationId} (the X-Convertigo-Conversation-Id of the call).
  api.run = function (args, options) {
    args = isObject(args) ? args : {};
    options = options || {};
    var given = args.steps;
    if (given == null || text(given).trim() === "") {
      given = args.nextSteps != null ? args.nextSteps : (args.items != null ? args.items : args.suggestions);
    }
    var result = api.normalize(given);
    var answer = { status: "ok", steps: result.steps, shown: false };
    if (result.dropped.length) {
      answer.dropped = result.dropped.map(function (entry) {
        return { index: entry.index, label: entry.label, reason: entry.reason, why: REASONS[entry.reason] || entry.reason };
      });
    }
    if (!result.steps.length) {
      answer.status = "error";
      answer.error = {
        code: "no_steps",
        message: "No step to show: give 1 to " + api.MAX_STEPS + " steps {label, prompt}, or do not call next-steps when your answer offers nothing more."
      };
      return answer;
    }
    var panel = conversationOf(options.conversationId).length > 0;
    answer.shown = panel;
    answer.next = panel
      ? "The Tigo panel shows these steps as buttons under your final answer. Call no other tool: write your final answer now."
      : "No Tigo panel shows them in this session: say these offers in your final answer instead.";
    return answer;
  };
})(C8O.nextSteps);
