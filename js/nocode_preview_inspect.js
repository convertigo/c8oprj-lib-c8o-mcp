/*
 * nocode-form-preview-inspect for lib_ConvertigoMCP: what the preview of a No Code form shows and does in the user's
 * own browser, read by the Tigo panel, never by a browser of the server.
 *
 * Like nocode-form-preview-capture (js/nocode_preview_capture.js), the tool leaves a request in the store the server
 * shares between projects (context.server, lib_ConvertigoAssistant.hostRequests, under the Tigo conversation of the call)
 * and waits for its answer. The Tigo panel takes it while it reads the turn and runs it itself: it opens the viewer of the
 * form (the Preview of No Code Studio, the latest saved version, published or not) in a frame out of sight of the user's
 * tab, signed in as the user, at 1280 x 800 or 390 x 844, and reads its texts, its controls with their accessible names,
 * what is wrong with its layout (page wider than the screen, content past the edge or cut, overlapping controls, small
 * tap targets, broken images, low contrast), the errors of its scripts and its failed calls. It can then play a few steps
 * (fill a field, click a control, go to a page) and tell what each one changed. Nothing is written: a call a step would
 * send that the viewer did not make while it opened is held and named (it may write data). The report comes back through
 * lib_ConvertigoAssistant.AgentHostRequestResult; this tool turns it into a short answer for the agent.
 *
 * The tab must be in front: a tab in the background draws nothing, so the panel waits for the user to come back to it
 * and the answer says so. A request nobody took ends no_page after 60 s, one taken and never answered after 60 s more.
 * A call without a Tigo conversation (an outside MCP client) answers unavailable / no_conversation with the address of
 * the viewer of the form (previewUrl) for the client to open in its own browser.
 * Requires js/nocode_forms.js (form access, No Code token) and js/nocode_preview_capture.js (links, store, users).
 */

if (typeof C8O === "undefined") {
  var C8O = {};
}

C8O.nocodePreviewInspect = C8O.nocodePreviewInspect || {};

(function (api) {
  var WAIT_MS = 25000;
  var POLL_MS = 250;
  var EXPIRES_MS = 60000;
  var DEVICES = { desktop: true, mobile: true };
  var ACTIONS = { fill: true, click: true, run: true, page: true, wait: true };
  var MAX_STEPS = 10;
  var MAX_TREE = 80;
  var MAX_TEXT = 1500;
  var MAX_DETAIL = 3;
  var MAX_PARENTS = 5;
  var MAX_HTML = 8192;

  var REASONS = {
    no_page: "No No Code Studio page with this Tigo conversation took the request: the preview can only be inspected while the user has No Code Studio open with Tigo.",
    hidden_tab: "The user's No Code Studio tab stayed in the background: a tab in the background draws nothing, so the preview could not be inspected.",
    unsupported: "This Tigo panel cannot inspect a preview (it is not inside No Code Studio, or it is older than this tool).",
    inspect_failed: "The Tigo panel could not inspect the preview.",
    unknown_page: "The form has no such page: give its pageTechName, its name or its number from 1, as nocode-form-get lists its pages.",
    timeout: "The Tigo panel did not answer within 60 s (an older panel that cannot inspect does not answer).",
    no_conversation: "The call names no Tigo conversation, so no page can take the request."
  };

  function trimmed(value) {
    return value == null ? "" : String(value).trim();
  }

  function conversationIdOf(value) {
    var id = trimmed(value);
    return /^[A-Za-z0-9._-]{1,128}$/.test(id) ? id : "";
  }

  function unavailable(reason, inspectId) {
    return {
      status: "unavailable",
      reason: reason,
      inspectId: inspectId || "",
      message: (REASONS[reason] || REASONS.timeout) + " Tell the user in one sentence, do not inspect again in this turn, and rely on nocode-form-validate."
    };
  }

  // The steps of a short path, as the agent gives them (an array, or its JSON text: a client may send arrays as text).
  // Each is { action: fill|click|run|page|wait, target, value, ms }; null with an error when one is not. run plays the flow
  // of a button, or a flow by its name, as a dry run.
  api.steps = function (value) {
    var list = value;
    // on the engine a tool argument arrives as a Java string (typeof "object"): read every non-array as text
    if (list != null && !Array.isArray(list)) {
      list = String(list);
    }
    if (typeof list === "string") {
      if (!trimmed(list).length) {
        return { steps: [] };
      }
      try {
        list = JSON.parse(list);
      } catch (_notJson) {
        return { error: "steps is a list of { action, target, value }, as JSON." };
      }
    }
    if (list == null) {
      return { steps: [] };
    }
    if (!Array.isArray(list)) {
      return { error: "steps is a list of { action, target, value }." };
    }
    if (list.length > MAX_STEPS) {
      return { error: "At most " + MAX_STEPS + " steps per call: split the path into several calls." };
    }
    var steps = [];
    for (var i = 0; i < list.length; i++) {
      var step = list[i] || {};
      var action = trimmed(step.action).toLowerCase();
      if (!ACTIONS[action]) {
        return { error: "Step " + (i + 1) + ": action is fill, click, run, page or wait." };
      }
      var target = trimmed(step.target);
      if (action !== "wait" && !target.length) {
        return { error: "Step " + (i + 1) + ": target is the ref of a control (e12, from this tool's controls), its name as shown, for run a button or a flow name, or for page the page." };
      }
      if (target.length > 120) {
        return { error: "Step " + (i + 1) + ": target is 120 characters at most." };
      }
      var out = { action: action };
      if (target.length) {
        out.target = target;
      }
      if (action === "fill") {
        out.value = step.value == null ? "" : String(step.value).substring(0, 500);
      }
      if (action === "wait" || step.ms != null) {
        out.ms = Math.min(Math.max(Number(step.ms) || 1000, 100), 5000);
      }
      steps.push(out);
    }
    return { steps: steps };
  };

  // The elements to read in detail after the steps: refs of this tool's controls (e12) or names they show, as a list,
  // its JSON text or a text with commas; parents is how many boxes around each one (0 to 5).
  api.detail = function (value, parents) {
    var list = value;
    if (list != null && !Array.isArray(list)) {
      list = String(list);
    }
    if (typeof list === "string") {
      var text = trimmed(list);
      if (!text.length) {
        return { detail: null };
      }
      if (text.charAt(0) === "[") {
        try {
          list = JSON.parse(text);
        } catch (_notJson) {
          return { error: "detail is a list of refs (e12) or names, as JSON or separated by commas." };
        }
      } else {
        list = text.split(",");
      }
    }
    if (list == null) {
      return { detail: null };
    }
    if (!Array.isArray(list)) {
      return { error: "detail is a list of refs (e12) or names." };
    }
    var targets = [];
    for (var i = 0; i < list.length; i++) {
      var target = trimmed(list[i]);
      if (!target.length) {
        continue;
      }
      if (target.length > 120) {
        return { error: "A detail target is 120 characters at most." };
      }
      if (targets.indexOf(target) < 0) {
        targets.push(target);
      }
    }
    if (!targets.length) {
      return { detail: null };
    }
    if (targets.length > MAX_DETAIL) {
      return { error: "At most " + MAX_DETAIL + " elements in detail per call." };
    }
    var depth = parents == null || !trimmed(parents).length ? 0 : Number(trimmed(parents));
    if (!isFinite(depth) || depth < 0) {
      return { error: "parents is a number from 0 to " + MAX_PARENTS + "." };
    }
    return { detail: { targets: targets, parents: Math.min(Math.floor(depth), MAX_PARENTS) } };
  };

  // One element in detail, as the panel read it, within the limits of the answer.
  api.detailOf = function (item) {
    item = item && typeof item === "object" ? item : {};
    if (item.error) {
      return { target: trimmed(item.target), error: trimmed(item.error).substring(0, 300) };
    }
    var out = { target: trimmed(item.target) };
    ["ref", "tag", "masked"].forEach(function (key) {
      if (item[key] != null && trimmed(item[key]).length) {
        out[key] = item[key];
      }
    });
    var html = trimmed(item.html);
    out.html = html.length > MAX_HTML ? html.substring(0, MAX_HTML) + "…" : html;
    if (trimmed(item.shadowHtml).length) {
      out.shadowHtml = trimmed(item.shadowHtml).substring(0, 2000);
    }
    if (item.styles && typeof item.styles === "object") {
      out.styles = item.styles;
    }
    if (Array.isArray(item.parents) && item.parents.length) {
      out.parents = item.parents.slice(0, MAX_PARENTS);
    }
    return out;
  };

  // A control of the report as one line: e5 textbox "Full name" = "Ada" (required) [58,427 269x23]
  api.controlLine = function (node) {
    var flags = [];
    ["required", "disabled", "checked", "invalid"].forEach(function (flag) {
      if (node[flag] === true) {
        flags.push(flag);
      }
    });
    var box = Array.isArray(node.box) ? " [" + node.box[0] + "," + node.box[1] + " " + node.box[2] + "x" + node.box[3] + "]" : "";
    return trimmed(node.ref) + " " + trimmed(node.role) + (node.level ? " " + node.level : "") + " " + JSON.stringify(trimmed(node.name)) +
      (node.value != null && trimmed(node.value).length ? " = " + JSON.stringify(trimmed(node.value)) : "") + (flags.length ? " (" + flags.join(", ") + ")" : "") + box;
  };

  function quoted(issue) {
    var text = trimmed(issue.text);
    return (text.length ? JSON.stringify(text.length > 50 ? text.substring(0, 50) + "…" : text) : "An element") + (issue.ref ? " (" + issue.ref + ")" : "");
  }

  // One finding of the layout, said in a sentence; info: true for what is not a defect by itself.
  api.issue = function (issue, viewport) {
    var width = viewport && viewport.width ? viewport.width : 0;
    var kind = trimmed(issue && issue.kind);
    var said = { kind: kind };
    if (issue.ref) {
      said.ref = issue.ref;
    }
    switch (kind) {
      case "page_wider_than_screen":
        said.message = "The page is " + issue.scrollWidth + " px wide on a " + (issue.width || width) + " px screen: it scrolls sideways.";
        break;
      case "beyond_right_edge":
        said.message = quoted(issue) + " goes " + issue.overflowPx + " px past the right edge of the " + width + " px screen.";
        break;
      case "content_cut":
        said.message = quoted(issue) + " is cut: " + issue.hiddenPx + " px of its content are hidden (" + (issue.axis === "y" ? "height" : "width") + ").";
        break;
      case "text_shortened":
        said.message = quoted(issue) + " is shortened (ellipsis): check that the hidden part does not matter.";
        said.info = true;
        break;
      case "controls_overlap":
        said.message = quoted(issue) + " overlaps " + JSON.stringify(trimmed(issue.withName)) + (issue["with"] ? " (" + issue["with"] + ")" : "") + ".";
        break;
      case "small_tap_targets":
        said.message = issue.count + " buttons, links or tabs are smaller than 24 px on a phone" + (Array.isArray(issue.refs) && issue.refs.length ? " (" + issue.refs.join(", ") + ")" : "") + ".";
        said.info = true;
        break;
      case "broken_image":
        said.message = "An image does not load" + (trimmed(issue.src).length ? " (" + trimmed(issue.src) + ")" : "") + (issue.ref ? " (" + issue.ref + ")" : "") + ".";
        break;
      case "low_contrast":
        said.message = quoted(issue) + " has a contrast of " + issue.ratio + ":1 with its background (4.5:1 is the minimum for text, 3:1 for large text).";
        break;
      case "low_contrast_more":
        said.message = issue.count + " more texts have a low contrast.";
        break;
      default:
        said.message = kind + (issue.text ? ": " + quoted(issue) : "");
    }
    return said;
  };

  // The files of No Code Studio itself (its icons, scripts, styles, served under its DisplayObjects/mobile), never one
  // of the form (its images come from its data): a failure there is no defect the form can fix.
  api.studioFile = function (path) {
    var text = trimmed(path).replace(/[?#].*$/, "");
    return /\/DisplayObjects\/mobile\//.test(text) && /\.(svg|png|jpe?g|gif|webp|ico|js|mjs|css|woff2?|ttf|json|map)$/i.test(text);
  };

  // The failed calls, grouped by what failed: { call, status, count, studio }.
  api.failedCalls = function (list) {
    var groups = [];
    var byKey = {};
    (Array.isArray(list) ? list : []).forEach(function (failed) {
      var url = trimmed(failed && failed.url);
      var call = trimmed(failed && failed.method || "GET") + " " + url;
      var key = call + " " + (Number(failed && failed.status) || 0);
      if (!byKey[key]) {
        byKey[key] = { call: call.substring(0, 200), status: Number(failed && failed.status) || 0, count: 0 };
        if (api.studioFile(url)) {
          byKey[key].studio = true;
        }
        groups.push(byKey[key]);
      }
      byKey[key].count++;
    });
    // the files of No Code Studio in one line per folder: they are not the form's
    var studio = {};
    var out = [];
    groups.forEach(function (group) {
      if (group.studio) {
        var folder = group.call.replace(/\/[^\/]*$/, "/") + " " + group.status;
        if (!studio[folder]) {
          studio[folder] = { call: group.call.replace(/\/[^\/]*$/, "/*"), status: group.status, count: 0, studio: true, files: [] };
          out.push(studio[folder]);
        }
        studio[folder].count += group.count;
        if (studio[folder].files.length < 6) {
          studio[folder].files.push(group.call.replace(/^.*\//, ""));
        }
      } else {
        out.push(group);
      }
    });
    return out.slice(0, 20);
  };

  // The errors of the scripts of the viewer, the same message once with its count.
  api.errors = function (report) {
    var out = [];
    var byText = {};
    var push = function (text, where) {
      var key = trimmed(text).substring(0, 300);
      if (!key.length) {
        return;
      }
      if (!byText[key]) {
        byText[key] = { message: key, count: 0 };
        if (where) {
          byText[key].where = where;
        }
        out.push(byText[key]);
      }
      byText[key].count++;
    };
    (Array.isArray(report.errors) ? report.errors : []).forEach(function (error) {
      push(error.message, trimmed(error.source).length ? trimmed(error.source) + (error.line ? ":" + error.line : "") : "");
    });
    (Array.isArray(report.console) ? report.console : []).forEach(function (line) {
      if (trimmed(line.level) === "error") {
        push(line.text, "console");
      }
    });
    return out.slice(0, 15);
  };

  function warnings(report) {
    return (Array.isArray(report.console) ? report.console : []).filter(function (line) {
      return trimmed(line.level) === "warn";
    }).length;
  }

  function controls(tree) {
    var list = Array.isArray(tree) ? tree : [];
    var lines = list.slice(0, MAX_TREE).map(api.controlLine);
    if (list.length > MAX_TREE) {
      lines.push("… " + (list.length - MAX_TREE) + " more");
    }
    return lines;
  }

  function issuesOf(list, viewport) {
    return (Array.isArray(list) ? list : []).map(function (issue) {
      return api.issue(issue, viewport);
    });
  }

  // The report of the panel, as the agent reads it.
  api.answer = function (request, report) {
    report = report && typeof report === "object" ? report : {};
    var viewport = report.viewport || (request.device === "mobile" ? { width: 390, height: 844 } : { width: 1280, height: 800 });
    var answer = {
      status: "inspected",
      inspectId: request.id,
      formId: request.formId,
      device: request.device,
      viewport: viewport,
      ready: report.ready === true
    };
    if (report.page) {
      answer.page = report.page;
    }
    if (report.timings && report.timings.total) {
      answer.durationMs = Number(report.timings.total) || 0;
    }
    if (report.ready !== true) {
      answer.message = "The application did not finish opening in the user's browser within 20 s: read errors and failedCalls, " +
        "check the form with nocode-form-validate, and tell the user it does not open.";
    }
    var text = trimmed(report.text);
    answer.text = text.length > MAX_TEXT ? text.substring(0, MAX_TEXT) + "…" : text;
    answer.controls = controls(report.tree);
    answer.issues = issuesOf(report.issues, viewport);
    if (Number(report.scrollHeight) > Number(viewport.height) + 1) {
      answer.pageHeight = Number(report.scrollHeight);
    }
    answer.errors = api.errors(report);
    if (report.hookedLate === true) {
      answer.errorsNote = "The viewer had already started when the inspection reached it (from the browser cache): the errors of its first instant may be missing; the failed files are all there.";
    }
    var warned = warnings(report);
    if (warned) {
      answer.consoleWarnings = warned;
    }
    answer.failedCalls = api.failedCalls(report.failedCalls);
    if (Array.isArray(report.held) && report.held.length) {
      answer.held = report.held.map(function (held) { return trimmed(held.call); }).slice(0, 10);
    }
    if (Array.isArray(report.dialogs) && report.dialogs.length) {
      answer.dialogs = report.dialogs.slice(0, 5);
    }
    if (Array.isArray(report.popups) && report.popups.length) {
      answer.popups = report.popups.slice(0, 5);
    }
    if (Array.isArray(report.steps) && report.steps.length) {
      answer.steps = report.steps.map(function (step, index) {
        var out = { action: step.action };
        if (step.target) {
          out.target = step.target;
        }
        out.ok = step.ok === true;
        ["error", "left", "page", "overlays", "dialogs", "popups", "held", "newErrors", "newFailedCalls", "values", "flows", "flowSteps", "wouldOpen", "calls"].forEach(function (key) {
          if (step[key] != null && !(Array.isArray(step[key]) && !step[key].length)) {
            out[key] = step[key];
          }
        });
        if (Array.isArray(step.appeared) && step.appeared.length) {
          out.appeared = step.appeared.slice(0, 15);
        }
        if (Array.isArray(step.disappeared) && step.disappeared.length) {
          out.disappeared = step.disappeared.slice(0, 15);
        }
        // the controls and the layout after the last step only (the refs of the next call are those)
        if (index === report.steps.length - 1 && step.ok === true) {
          out.controls = controls(step.tree);
          out.issues = issuesOf(step.issues, viewport);
        }
        return out;
      });
    }
    if (report.left) {
      answer.left = report.left;
    }
    if (report.trace === "values") {
      answer.traceNote = "This viewer shows no flow steps (an older No Code Studio): values and held calls only.";
    }
    if (Array.isArray(report.details) && report.details.length) {
      answer.details = report.details.slice(0, MAX_DETAIL).map(api.detailOf);
    }
    var defects = answer.issues.filter(function (issue) { return !issue.info; }).length;
    answer.next = answer.ready
      ? (defects || answer.errors.length || answer.failedCalls.some(function (call) { return !call.studio; })
        ? "Fix in the form what issues, errors and failedCalls show (not the files of No Code Studio, studio: true), then inspect again (at most 2 rounds). "
        : "Nothing wrong was measured at this width. ") +
        "These are measures of the saved form in the user's browser at " + viewport.width + " px, as that user sees it. held: calls a step would " +
        "have sent and that may write data, never sent; a flow runs as a dry run: notSent is what it would have sent, flowSteps what each " +
        "step computed (skipped: a step that would send or leave the page; a page step goes to another page), values the fields a step changed. To test a real write, write announced test data with the no-code tools. The refs (e12) " +
        "of this page hold for the steps of your next call on it; controls lists what a screen reader reads."
      : answer.message;
    // the pages a dry run did not open (a skipped push_page): a page step goes there
    var opened = [];
    (answer.steps || []).forEach(function (step) {
      (Array.isArray(step.wouldOpen) ? step.wouldOpen : []).forEach(function (to) {
        if (to && to.page && opened.length < 3) {
          opened.push(to.page + (to.name ? " (" + to.name + ")" : ""));
        }
      });
    });
    if (answer.ready && opened.length) {
      answer.next += " A step the dry run skipped would have opened page " + opened.join(", ") + ": to inspect it, add a page step with that number.";
    }
    return answer;
  };

  // no_conversation: no page of the user can take the request. A client outside Tigo gets the viewer of the form to open
  // in its own browser.
  function noConversation(links, page) {
    var answer = unavailable("no_conversation");
    if (!links) {
      return answer;
    }
    answer.previewUrl = links.previewUrl;
    if (links.pageUrl) {
      answer.pageUrl = links.pageUrl;
    }
    answer.viewport = { width: links.viewport.width, height: links.viewport.height };
    answer.message = REASONS.no_conversation + " This server runs no browser. If you have one, open previewUrl in it, signed in to No Code " +
      "Studio as the user, at viewport.width x viewport.height px and at 390 x 844 px, and inspect it yourself: its texts, its accessibility " +
      "tree, its console errors and failed requests, horizontal overflow and clipped controls, then try its buttons" +
      (links.pageUrl ? "; pageUrl opens the page asked alone" : "") + "." + (trimmed(page).length && !links.pageUrl ? " " + REASONS.unknown_page : "") +
      " Without a browser, rely on nocode-form-validate.";
    return answer;
  }

  // host: as js/nocode_preview_capture.js (header, server, newMap, getForm, now, sleep, uuid, publicRoot).
  api.run = function (params, host) {
    params = params || {};
    var capture = C8O.nocodePreviewCapture;
    var store = capture.store;
    var formId = trimmed(params.formId || params.id);
    if (!formId.length) {
      return { status: "error", error: { code: "missing_form", message: "formId is required: the id of the form whose preview to inspect." } };
    }
    var device = trimmed(params.device).toLowerCase() || "desktop";
    if (!DEVICES[device]) {
      return { status: "error", error: { code: "invalid_device", message: "device is desktop (1280 px) or mobile (390 px)." } };
    }
    var parsed = api.steps(params.steps);
    if (parsed.error) {
      return { status: "error", error: { code: "invalid_steps", message: parsed.error } };
    }
    var detail = api.detail(params.detail, params.parents);
    if (detail.error) {
      return { status: "error", error: { code: "invalid_detail", message: detail.error } };
    }
    var read = host.getForm(formId, trimmed(params.project) || "C8Oforms", trimmed(params.token));
    if (!read || read.status === "auth_required") {
      return { status: "error", error: { code: "auth_required", message: "No Code assistant authentication is required." } };
    }
    if (read.status !== "ok" || !read.form) {
      return { status: "error", error: { code: "forbidden", message: "The form " + formId + " cannot be read with the user's rights: no inspection is requested." } };
    }
    var user = capture.owner(read.authentication && read.authentication.user);
    var conversationId = conversationIdOf(params.conversationId) || conversationIdOf(host.header("X-Convertigo-Conversation-Id"));
    if (!conversationId.length || !user.length) {
      var root = "";
      try {
        root = typeof host.publicRoot === "function" ? trimmed(host.publicRoot()) : "";
      } catch (_noRoot) {
        root = "";
      }
      return noConversation(capture.previewLinks(root, trimmed(params.project) || "C8Oforms", read.form, device, params.page), params.page);
    }
    if (trimmed(params.page).length && Array.isArray(read.form.pages) && read.form.pages.length && !capture.pageOf(read.form, params.page)) {
      return unavailable("unknown_page");
    }
    var server = host.server();
    if (server.get(store.STORE_KEY) == null) {
      server.set(store.STORE_KEY, host.newMap());
    }
    var conversations = server.get(store.STORE_KEY);
    conversations.putIfAbsent(conversationId, host.newMap());
    var map = conversations.get(conversationId);
    var now = host.now();
    store.sweep(map, now);
    var inspectId = trimmed(params.inspectId);
    var request;
    if (inspectId.length) {
      request = store.readRequest(map, inspectId);
      if (!request || request.kind !== "preview-inspect" || trimmed(request.user).toLowerCase() !== user.toLowerCase()) {
        return { status: "error", error: { code: "unknown_inspection", message: "No inspection " + inspectId + " waits in this conversation: request a new one without inspectId." } };
      }
    } else {
      var pageDef = capture.pageOf(read.form, params.page);
      request = {
        id: "insp-" + host.uuid(),
        kind: "preview-inspect",
        conversationId: conversationId,
        user: user,
        formId: formId,
        formName: trimmed(read.form.name),
        page: pageDef ? trimmed(pageDef.pageTechName) : trimmed(params.page),
        device: device,
        steps: parsed.steps,
        detail: detail.detail,
        createdAt: now,
        expiresAt: now + EXPIRES_MS,
        status: "pending",
        takenAt: 0,
        note: "",
        result: null,
        error: null
      };
      map.put(request.id, JSON.stringify(request));
    }
    var until = now + WAIT_MS;
    while (true) {
      now = host.now();
      request = store.readRequest(map, request.id);
      if (!request) {
        return unavailable("timeout", inspectId);
      }
      if (request.status === "done") {
        map.remove(request.id);
        return api.answer(request, request.result && request.result.report);
      }
      if (request.status === "failed") {
        map.remove(request.id);
        return unavailable(trimmed(request.error && request.error.reason) || "inspect_failed", request.id);
      }
      if (request.status === "pending" && now > Number(request.expiresAt || 0)) {
        if (store.update(map, request.id, request, { status: "failed", error: { reason: "no_page" } })) {
          map.remove(request.id);
          return unavailable("no_page", request.id);
        }
        continue;
      }
      if (request.status === "taken" && now - Number(request.takenAt || 0) > EXPIRES_MS) {
        var reason = trimmed(request.note) || "timeout";
        if (store.update(map, request.id, request, { status: "failed", error: { reason: reason } })) {
          map.remove(request.id);
          return unavailable(reason, request.id);
        }
        continue;
      }
      if (now >= until) {
        var left = store.secondsLeft(request, now);
        return {
          status: "pending",
          inspectId: request.id,
          secondsLeft: left,
          message: request.status === "taken" && request.note === "hidden_tab"
            ? "The user's No Code Studio tab is in the background, where nothing is drawn: the inspection starts when they come back to it " +
              "(else the answer is unavailable in about " + left + " s). " +
              "Call nocode-form-preview-inspect again once with this inspectId; if it is still pending, finish without it and say the check waits for that tab."
            : "The Tigo panel is still inspecting: the report, or unavailable with its reason, comes within about " + left + " s. " +
              "Call nocode-form-preview-inspect again with this inspectId to keep waiting."
        };
      }
      host.sleep(POLL_MS);
    }
  };

  api.javaHost = function () {
    return C8O.nocodePreviewCapture.javaHost();
  };
})(C8O.nocodePreviewInspect);
