// The tools of Tigo No Code as a project manager, stage 1 (10/12, contract ~/dev/test-assistant/tigo-chef-de-projet/
// contrat-outils.md v2): the agent keeps the list of what the user asks for an application (nocode-requests-update), asks
// a decision when the answer changes what it builds (nocode-decision-ask), has a visible change validated
// (nocode-validation-ask) and asks the go before publishing (nocode-publish-ask). The Tigo panel shows each one as a card;
// the Assistant keeps the list and the journal, per user and per application, outside the document of the application.
//
// Like next-steps (js/next_steps.js), the tools are declarative: they check what the agent declares, clean it and answer
// short. They write nothing. A card ends the turn: the user's answer is the next message, and the Assistant says in the
// context of that turn what it answers. Two of them read the application with the user's token, for facts the card shows:
// its pages and its version online (validation), its version, errors and access (publish).
//
// Listed like next-steps (a No Code token and X-Convertigo-Conversation-Id, js/mcp_tools_list); refused at the call when
// the panel did not declare the mode (panel_unsupported): the Assistant writes the declaration in the store the server
// shares between projects (context.server, PANEL_FEATURES_KEY), under the user and under the conversation, when the panel
// opens and at each message. A Vibe session taken from the user's reserve lists its tools before the first message, so
// the list cannot wait for the declaration; a call always comes after a message of its turn.
//
// Pure functions with a host for the engine (javaHost), so that the Node tests run the same code as the engine.
if (typeof C8O === "undefined") {
  var C8O = {};
}

C8O.nocodePmTools = C8O.nocodePmTools || {};

(function (api) {
  api.PANEL_FEATURES_KEY = "lib_ConvertigoAssistant.panelFeatures";
  api.FEATURE = "pm";
  // A declaration older than this does not count: the Assistant writes it again at each message.
  api.DECLARATION_TTL_MS = 24 * 3600 * 1000;
  api.TOOLS = {
    tools_nocode_requests_update: "nocode-requests-update",
    tools_nocode_decision_ask: "nocode-decision-ask",
    tools_nocode_validation_ask: "nocode-validation-ask",
    tools_nocode_publish_ask: "nocode-publish-ask"
  };
  api.STATUSES = ["not_started", "in_progress", "done", "dropped"];
  // set by the panel from its open cards, never declared by the agent
  api.DERIVED_STATUSES = ["to_decide", "to_validate"];
  api.MAX_REQUESTS = 4;
  api.MIN_OPTIONS = 2;
  api.MAX_OPTIONS = 4;
  api.MAX_CHECKS = 3;
  api.MAX_NAMES = 5;
  // The bounds keep every answer under the 1,800 characters a Claude Code session hands the panel (the third runtime
  // gives the panel the answer only, cut there): the panel reads the answer first.
  api.BOUNDS = {
    title: 70, page: 40, note: 100, attachment: 60,
    question: 140, why: 140, topic: 40, label: 80, detail: 110, short: 30,
    summary: 140, check: 60, publishNote: 90, who: 40,
    // the page a validation looks at, as the agent names it (its name, pageTechName or number)
    pageRef: 80
  };
  var ID_PATTERN = /^[rdvp][0-9a-z]{5}$/;
  var REQUEST_ID = /^r[0-9a-z]{5}$/;

  // ---- text -------------------------------------------------------------------------------------------------------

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

  // Control characters out, spaces collapsed, one line, cut at a word with an ellipsis (as next-steps).
  function line(value, max) {
    var source = text(value).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
    if (source.length <= max) {
      return source;
    }
    var head = source.substring(0, max - 1);
    var space = head.lastIndexOf(" ");
    if (space > max * 0.8) {
      head = head.substring(0, space);
    }
    return head.replace(/[\s.,;:!?-]+$/, "") + "…";
  }
  api.line = line;

  function key(value) {
    return line(value, 400).toLowerCase().replace(/[’']/g, "'").replace(/[.!?…]+$/, "");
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

  function isTrue(value) {
    value = javaText(value);
    return value === true || text(value).trim().toLowerCase() === "true";
  }

  // A list as the agent gave it: an array, its JSON text (twice encoded too), one object, or an object holding it.
  function listOf(value, holders, depth) {
    value = javaText(value);
    depth = depth || 0;
    if (value == null || value === "") {
      return [];
    }
    if (typeof value === "string") {
      var source = value.trim();
      if (depth < 3 && /^["[{]/.test(source)) {
        try {
          return listOf(JSON.parse(source), holders, depth + 1);
        } catch (_notJson) {}
      }
      return source.length ? [source] : [];
    }
    if (Array.isArray(value)) {
      return value;
    }
    if (isObject(value) && depth < 3) {
      for (var i = 0; i < holders.length; i++) {
        if (value[holders[i]] != null) {
          return listOf(value[holders[i]], holders, depth + 1);
        }
      }
      return [value];
    }
    return [];
  }
  api.listOf = listOf;

  function failed(code, message, extra) {
    var out = { status: "error", error: { code: code, message: message } };
    Object.keys(extra || {}).forEach(function (name) { out[name] = extra[name]; });
    return out;
  }

  // ---- identifiers ------------------------------------------------------------------------------------------------

  // A letter and five base-36 characters: short enough for the agent to copy from the context of the turn.
  api.newId = function (letter, random) {
    var draw = typeof random === "function" ? random : Math.random;
    var out = letter;
    for (var i = 0; i < 5; i++) {
      out += "0123456789abcdefghijklmnopqrstuvwxyz".charAt(Math.floor(draw() * 36) % 36);
    }
    return out;
  };

  // FNV-1a over a text, 32 bits as 8 hex digits (as js/guidance_version.js).
  function mul32(a, b) {
    var aLow = a & 0xffff;
    var aHigh = (a >>> 16) & 0xffff;
    return (((aLow * b) >>> 0) + ((((aHigh * b) & 0xffff) << 16) >>> 0)) >>> 0;
  }
  api.hash = function (source) {
    var hash = 0x811c9dc5;
    var value = text(source);
    for (var i = 0; i < value.length; i++) {
      hash = (hash ^ (value.charCodeAt(i) & 0xffff)) >>> 0;
      hash = mul32(hash, 0x01000193);
    }
    var hex = (hash >>> 0).toString(16);
    while (hex.length < 8) {
      hex = "0" + hex;
    }
    return hex;
  };

  // ---- the declaration of the panel ---------------------------------------------------------------------------------

  function conversationOf(value) {
    var id = text(value).trim();
    return /^[A-Za-z0-9._-]{1,128}$/.test(id) ? id : "";
  }

  // Whether the panel of this user or of this conversation declared the mode: store(name) gives the JSON text the
  // Assistant wrote under "user:<key>" or "conversation:<id>", or null.
  api.declared = function (store, user, conversationId, now) {
    var names = [];
    if (text(user).trim().length) {
      names.push("user:" + text(user).trim());
    }
    if (conversationOf(conversationId).length) {
      names.push("conversation:" + conversationOf(conversationId));
    }
    var at = typeof now === "number" ? now : new Date().getTime();
    for (var i = 0; i < names.length; i++) {
      var entry = null;
      try {
        var raw = javaText(store(names[i]));
        entry = raw == null ? null : (typeof raw === "string" ? JSON.parse(raw) : raw);
      } catch (_badEntry) {
        entry = null;
      }
      var features = entry && Array.isArray(entry.features) ? entry.features : [];
      if (features.indexOf(api.FEATURE) !== -1 && (!(Number(entry.at) > 0) || at - Number(entry.at) <= api.DECLARATION_TTL_MS)) {
        return true;
      }
    }
    return false;
  };

  api.PANEL_UNSUPPORTED = "This panel does not show this card. Ask your question in the text of your answer instead: one question, with its choices, " +
    "without speaking of a card or a button, and do not say you recorded a request or a decision.";

  function unsupported() {
    return failed("panel_unsupported", api.PANEL_UNSUPPORTED);
  }

  // ---- nocode-requests-update -------------------------------------------------------------------------------------

  var REQUEST_HOLDERS = ["requests", "items", "list"];

  // The last segment of what the agent gave for an attachment: a name, never a path.
  function attachmentName(value) {
    var name = text(value).replace(/\\/g, "/");
    name = name.substring(name.lastIndexOf("/") + 1);
    return line(name, api.BOUNDS.attachment);
  }

  api.requestsUpdate = function (args, ctx) {
    args = isObject(args) ? args : {};
    ctx = ctx || {};
    if (!ctx.declared) {
      return unsupported();
    }
    var draw = ctx.random;
    var list = listOf(args.requests, REQUEST_HOLDERS);
    var requests = [];
    var created = [];
    var dropped = [];
    var seen = {};
    for (var i = 0; i < list.length; i++) {
      var item = javaText(list[i]);
      if (typeof item === "string") {
        item = { title: item };
      }
      var drop = function (reason, why) { dropped.push({ index: i, reason: reason, why: why }); };
      if (!isObject(item)) {
        drop("empty", "a request is an object {id?, title, status, page?, note?, after?, attachment?}");
        continue;
      }
      if (requests.length >= api.MAX_REQUESTS) {
        drop("over_limit", api.MAX_REQUESTS + " requests at most per call: call again for the others");
        continue;
      }
      var id = text(first(item, ["id", "requestId", "request"])).trim().toLowerCase();
      var title = line(first(item, ["title", "label", "name", "text"]), api.BOUNDS.title);
      var status = text(first(item, ["status", "state"])).trim().toLowerCase().replace(/[\s-]+/g, "_");
      if (id.length && !REQUEST_ID.test(id)) {
        drop("bad_id", "an id of a request is r and five letters or digits, as the context of the turn lists it; leave it out for a new request");
        continue;
      }
      if (!title.length && !id.length) {
        drop("empty", "a new request needs its title");
        continue;
      }
      if (api.DERIVED_STATUSES.indexOf(status) !== -1) {
        drop("derived_status", "to_decide and to_validate come from the cards: ask the decision (nocode-decision-ask) or the validation (nocode-validation-ask) with its requestId");
        continue;
      }
      if (!status.length) {
        status = id.length ? "" : "not_started";
      }
      if (status.length && api.STATUSES.indexOf(status) === -1) {
        drop("bad_status", "status is one of " + api.STATUSES.join(", "));
        continue;
      }
      if (!id.length && status === "dropped") {
        drop("dropped_new", "a new request cannot be dropped: leave it out");
        continue;
      }
      var after = text(first(item, ["after", "waitsFor", "dependsOn"])).trim().toLowerCase();
      if (after.length && (!REQUEST_ID.test(after) || after === id)) {
        drop("bad_after", "after is the id of another request (r and five letters or digits)");
        continue;
      }
      if (id.length && seen[id]) {
        drop("duplicate", "the same request twice in one call");
        continue;
      }
      var isNew = !id.length;
      if (isNew) {
        do {
          id = api.newId("r", draw);
        } while (seen[id]);
        created.push(id);
      }
      seen[id] = true;
      var out = { id: id };
      if (title.length) { out.title = title; }
      if (status.length) { out.status = status; }
      var page = line(first(item, ["page", "pageName"]), api.BOUNDS.page);
      if (page.length) { out.page = page; }
      var note = line(first(item, ["note", "detail", "description"]), api.BOUNDS.note);
      if (note.length) { out.note = note; }
      if (after.length) { out.after = after; }
      var attachment = attachmentName(first(item, ["attachment", "file", "source"]));
      if (attachment.length) { out.attachment = attachment; }
      requests.push(out);
    }
    if (!requests.length) {
      return failed("no_requests", "No request to keep: give 1 to " + api.MAX_REQUESTS + " requests {id?, title, status}.", dropped.length ? { dropped: dropped } : null);
    }
    var answer = { status: "ok", requests: requests, created: created };
    if (dropped.length) {
      answer.dropped = dropped;
    }
    answer.next = "The panel shows them in the list of requests. Use these ids in your next calls.";
    return answer;
  };

  // ---- nocode-decision-ask ----------------------------------------------------------------------------------------

  var OPTION_HOLDERS = ["options", "choices"];

  api.decisionAsk = function (args, ctx) {
    args = isObject(args) ? args : {};
    ctx = ctx || {};
    if (!ctx.declared) {
      return unsupported();
    }
    var question = line(first(args, ["question", "title", "text"]), api.BOUNDS.question);
    if (!question.length) {
      return failed("empty_question", "Give the question the user answers, in their language.");
    }
    var requestId = text(first(args, ["requestId", "request"])).trim().toLowerCase();
    if (requestId.length && !REQUEST_ID.test(requestId)) {
      return failed("bad_request_id", "requestId is the id of a request (r and five letters or digits), as the context of the turn lists it.");
    }
    var list = listOf(args.options, OPTION_HOLDERS);
    var options = [];
    var labels = {};
    var recommended = 0;
    for (var i = 0; i < list.length; i++) {
      var item = javaText(list[i]);
      if (typeof item === "string") {
        item = { label: item };
      }
      if (!isObject(item)) {
        continue;
      }
      var label = line(first(item, ["label", "title", "text"]), api.BOUNDS.label);
      if (!label.length) {
        continue;
      }
      if (labels[key(label)]) {
        return failed("duplicate_option", "Two options read the same (" + label + "): give each choice once.");
      }
      labels[key(label)] = true;
      var option = { label: label };
      var detail = line(first(item, ["detail", "description", "why"]), api.BOUNDS.detail);
      if (detail.length) { option.detail = detail; }
      var short = line(first(item, ["short", "shortLabel"]), api.BOUNDS.short);
      if (short.length) { option.short = short; }
      if (isTrue(item.recommended)) {
        option.recommended = true;
        recommended++;
      }
      options.push(option);
    }
    if (options.length < api.MIN_OPTIONS) {
      return failed("too_few_options", "A decision has 2 to 4 options; with one, there is nothing to decide: do it, or ask in your answer.");
    }
    if (options.length > api.MAX_OPTIONS) {
      return failed("too_many_options", "A decision has 4 options at most: keep the ones that change what you build. The panel adds Other answer and Decide later itself.");
    }
    if (recommended > 1) {
      return failed("two_recommended", "Recommend one option at most.");
    }
    // the recommended option first, the others in their order
    options.sort(function (a, b) { return (b.recommended ? 1 : 0) - (a.recommended ? 1 : 0); });
    var answer = { status: "ok", id: api.newId("d", ctx.random), question: question };
    var why = line(first(args, ["why", "impact", "reason"]), api.BOUNDS.why);
    if (why.length) { answer.why = why; }
    var topic = line(first(args, ["topic", "subject"]), api.BOUNDS.topic);
    if (topic.length) { answer.topic = topic; }
    if (requestId.length) { answer.requestId = requestId; }
    answer.options = options;
    answer.next = "The panel shows the question as a card with its choices. Write one sentence that announces it, then end your turn: the answer comes as the next message.";
    return answer;
  };

  // ---- the application, read with the user's token -------------------------------------------------------------------

  function formIdOf(args) {
    return text(first(args, ["id", "formId", "applicationId", "appId"])).trim();
  }

  // The page of the form the agent names: its pageTechName, its name (case ignored) or its number from 1.
  api.pageOf = function (form, page) {
    var wanted = text(page).trim();
    var pages = form && Array.isArray(form.pages) ? form.pages.filter(function (each) { return each && text(each.pageTechName).trim().length; }) : [];
    if (!wanted.length || !pages.length) {
      return null;
    }
    var found = pages.filter(function (each) { return text(each.pageTechName).trim() === wanted; })[0] ||
      pages.filter(function (each) { return text(each.name).trim().toLowerCase() === wanted.toLowerCase(); })[0] || null;
    if (!found && /^[0-9]{1,4}$/.test(wanted)) {
      found = pages[Number(wanted) - 1] || null;
    }
    return found;
  };

  // The frame of the viewer that the preview capture already opens (C8Oforms viewerPage, previewFrame=1), relative to the
  // engine (the panel is served by the same server): the draft, or the version online (published_<id>).
  api.viewerPath = function (project, documentId, pageTechName) {
    return "/convertigo/projects/" + encodeURIComponent(text(project) || "C8Oforms") + "/DisplayObjects/mobile/viewer/" +
      encodeURIComponent(documentId) + "/:edit/:i?previewFrame=1&previewPage=" + encodeURIComponent(pageTechName);
  };

  function readForm(host, args) {
    var formId = formIdOf(args);
    if (!formId.length) {
      return { error: failed("missing_id", "id is the open application, as the context of the turn names it (Current form/application id).") };
    }
    if (formId.indexOf("published_") === 0) {
      return { error: failed("published_id", "Pass the id of the application, without the published_ prefix.") };
    }
    var form = host.getForm(formId);
    if (!form || form.fetched === false || form.status === "auth_required") {
      var status = form && form.status === "auth_required" ? "auth_required" : "form_unavailable";
      return { error: failed(status, status === "auth_required" ? "The No Code session of the user is not ready: ask them to reconnect." :
        "The application could not be read with the rights of the user.") };
    }
    return { formId: formId, form: form };
  }

  // The version online: the published document (published_<id>), its version, and the revision of the draft it copies.
  function onlineOf(host, formId) {
    var published = host.readDocument("published_" + formId);
    if (!published || published.error) {
      return null;
    }
    return {
      doc: published,
      version: published.version != null ? text(published.version).trim() : "",
      parentRev: text(published.parentRev).trim(),
      access: isTrue(published.sharedAnonymous) ? "anonymous" : "authenticated"
    };
  }

  // ---- nocode-validation-ask --------------------------------------------------------------------------------------

  api.validationAsk = function (args, ctx, host) {
    args = isObject(args) ? args : {};
    ctx = ctx || {};
    if (!ctx.declared) {
      return unsupported();
    }
    var requestId = text(first(args, ["requestId", "request"])).trim().toLowerCase();
    if (!REQUEST_ID.test(requestId)) {
      return failed("bad_request_id", "requestId is the id of the request to validate (r and five letters or digits), as the context of the turn lists it.");
    }
    var read = readForm(host, args);
    if (read.error) {
      return read.error;
    }
    var page = api.pageOf(read.form, first(args, ["page", "pageName", "pageTechName"]));
    if (!page) {
      var names = (Array.isArray(read.form.pages) ? read.form.pages : []).map(function (each) { return line(each && each.name, 40); }).filter(function (name) { return name.length; });
      return failed("unknown_page", "The application has no such page: give the name it shows, its pageTechName or its number from 1.", { pages: names.slice(0, 20) });
    }
    var project = text(ctx.project) || "C8Oforms";
    var pageTechName = text(page.pageTechName).trim();
    var online = onlineOf(host, read.formId);
    var answer = { status: "ok", id: api.newId("v", ctx.random), requestId: requestId };
    var title = line(first(args, ["title", "label"]), api.BOUNDS.title);
    if (title.length) { answer.title = title; }
    var summary = line(first(args, ["summary", "detail", "note"]), api.BOUNDS.summary);
    if (summary.length) { answer.summary = summary; }
    answer.page = { name: line(page.name, api.BOUNDS.page), pageTechName: pageTechName };
    answer.after = { url: api.viewerPath(project, read.formId, pageTechName) };
    if (online) {
      answer.before = { url: api.viewerPath(project, "published_" + read.formId, pageTechName), version: online.version };
    } else {
      answer.before = null;
      answer.neverPublished = true;
    }
    answer.next = "The panel shows the page before and after, with Validate and Retouch. Write one sentence, then end your turn: the answer comes as the next message.";
    return answer;
  };

  // ---- who a publication reaches -------------------------------------------------------------------------------------

  // An account as No Code Studio shows it before publishing (popOverPublishDoc): the login (after the last ":" of an
  // outside login), a group by its name, anyone with the link for "*".
  function accountOf(entry) {
    var who = text(entry && entry.who).trim();
    var roles = Array.isArray(entry && entry.roles) ? entry.roles.map(function (role) { return text(role).trim(); }).filter(function (role) { return role.length; }) : [];
    if (who === "*") {
      return { who: "*", kind: "anyone", roles: roles };
    }
    if (who.indexOf("C8Oreserved_") === 0) {
      var login = who.substring("C8Oreserved_".length);
      return { who: line(login.substring(login.lastIndexOf(":") + 1), api.BOUNDS.who), kind: "user", roles: roles };
    }
    return { who: line(who, api.BOUNDS.who), kind: "group", roles: roles };
  }

  function sortedWho(list) {
    return (Array.isArray(list) ? list : []).map(function (entry) {
      return text(entry && entry.who) + "=" + (Array.isArray(entry && entry.roles) ? entry.roles.map(text).sort().join("+") : "");
    }).sort();
  }

  // The fingerprint of what the card showed: the whole lists, not only the names it shows.
  api.accessKey = function (sharing) {
    sharing = sharing || {};
    return api.hash(JSON.stringify({
      losing: sortedWho(sharing.losing),
      gaining: sortedWho(sharing.gaining),
      changed: sortedWho(sharing.changed),
      first: sharing.firstPublication === true
    }));
  };

  // The access part of the go card from the answer of C8Oforms.APIV2_PublishAccessPreview ({sharing} or {error}).
  api.accessFromPreview = function (preview) {
    if (!preview || preview.unsupported) {
      return { status: "unavailable", reason: "unsupported" };
    }
    var error = text(preview.error).trim();
    if (error === "unauthorized") {
      return { status: "unavailable", reason: "unauthorized" };
    }
    var sharing = preview.sharing;
    if (error.length || !isObject(sharing)) {
      return { status: "unavailable", reason: "preview_failed" };
    }
    var losing = Array.isArray(sharing.losing) ? sharing.losing : [];
    var gaining = Array.isArray(sharing.gaining) ? sharing.gaining : [];
    var accounts = Array.isArray(sharing.accounts) ? sharing.accounts.map(accountOf) : [];
    var out = {
      status: "computed",
      key: api.accessKey(sharing),
      losing: losing.slice(0, api.MAX_NAMES).map(accountOf),
      losingCount: losing.length,
      gaining: gaining.slice(0, api.MAX_NAMES).map(accountOf),
      gainingCount: gaining.length,
      reach: {
        users: accounts.filter(function (a) { return a.kind === "user"; }).length,
        groups: accounts.filter(function (a) { return a.kind === "group"; }).length,
        anyone: accounts.some(function (a) { return a.kind === "anyone"; })
      }
    };
    if (sharing.firstPublication === true) {
      // as No Code Studio before publishing (popOverPublishDoc): a first publication shows whom it reaches, not who gains
      // the access (everyone does); the key still covers the whole lists
      out.firstPublication = true;
      delete out.gaining;
      delete out.gainingCount;
    }
    return out;
  };

  // Whether the settings that decide the access of a publication differ between the draft and the version online, read
  // from the two documents only. true is all it says: never who gains or loses the access.
  var HIDDEN = "_C8O_HIDDEN_";
  function grantedKeys(grp) {
    if (Array.isArray(grp)) {
      return grp.map(text);
    }
    if (!isObject(grp)) {
      return [];
    }
    return Object.keys(grp).filter(function (name) { return isTrue(grp[name]); });
  }
  function accessSettings(doc) {
    var values = function (list) {
      return (Array.isArray(list) ? list : (list == null || list === "" ? [] : [list])).map(text).filter(function (who) { return who.length && who.indexOf(HIDDEN) !== 0; }).sort();
    };
    return JSON.stringify({
      collabs: values(doc.collabs),
      collabsResponse: values(doc.collabsResponse),
      shared: values(doc.shared),
      invited: values(doc.invited),
      anonymous: isTrue(doc.sharedAnonymous),
      grp: values(grantedKeys(doc.c8oGrp))
    });
  }
  api.settingsDiffer = function (draft, published) {
    if (!isObject(draft) || !isObject(published)) {
      return false;
    }
    return accessSettings(draft) !== accessSettings(published);
  };

  // ---- nocode-publish-ask -----------------------------------------------------------------------------------------

  // The next version: the one online plus one when it is a number.
  function nextVersion(online) {
    if (!online) {
      return "1";
    }
    return /^[0-9]{1,6}$/.test(online.version) ? String(Number(online.version) + 1) : "";
  }

  api.publishAsk = function (args, ctx, host) {
    args = isObject(args) ? args : {};
    ctx = ctx || {};
    if (!ctx.declared) {
      return unsupported();
    }
    var read = readForm(host, args);
    if (read.error) {
      return read.error;
    }
    var draft = read.form;
    var rev = text(draft._rev).trim();
    var online = onlineOf(host, read.formId);
    if (online && online.parentRev.length && online.parentRev === rev) {
      return failed("nothing_to_publish", "The version online is this revision of the application: there is nothing new to publish.", { version: online.version });
    }
    var validation = host.validate(draft) || {};
    var errorCount = Number(validation.issueCount != null ? validation.issueCount : (Array.isArray(validation.issues) ? validation.issues.length : 0)) || 0;
    if (validation.valid === false || errorCount > 0) {
      return failed("invalid", "The application has " + errorCount + " blocking issue(s): fix them (nocode-form-validate lists them) before asking the go.", { errorCount: errorCount });
    }
    var access = api.accessFromPreview(host.accessPreview(read.formId));
    if (access.status !== "computed" && online && api.settingsDiffer(host.readDocument(read.formId) || draft, online.doc)) {
      access.settingsChanged = true;
    }
    var answer = { status: "ok", id: api.newId("p", ctx.random), rev: rev, access: access };
    answer.version = nextVersion(online);
    answer.current = online ? { version: online.version, access: online.access } : null;
    answer.validation = { errorCount: 0, warningCount: Number(validation.warningCount) || 0 };
    var checks = listOf(args.checks, ["checks", "items"]).map(function (check) { return line(check, api.BOUNDS.check); }).filter(function (check) { return check.length; }).slice(0, api.MAX_CHECKS);
    if (checks.length) { answer.checks = checks; }
    var note = line(first(args, ["note", "summary"]), api.BOUNDS.publishNote);
    if (note.length) { answer.note = note; }
    answer.next = "The panel shows this go with Publish and Not now. Write one sentence, then end your turn: never publish before the user's go.";
    // a new go card: the pass of an earlier click for this application is lost (contract 3.7)
    if (ctx.pm === true && host.passes) {
      try {
        host.passes.drop(api.passKey(ctx.user, read.formId));
      } catch (_noPasses) {}
    }
    return answer;
  };

  // ---- the go bound to the access shown (nocode-form-publish accessKey) -------------------------------------------------

  // null when the access is as the card showed it, else the refusal access_moved with the new access.
  api.checkAccessKey = function (accessKey, preview) {
    var wanted = text(accessKey).trim();
    if (!wanted.length) {
      return null;
    }
    var access = api.accessFromPreview(preview);
    if (access.status === "computed" && access.key === wanted) {
      return null;
    }
    return failed("access_moved", access.status === "computed"
      ? "Who this publication reaches changed since the user's go: nothing was published. Ask the go again (nocode-publish-ask) with the new access."
      : "Who this publication reaches could not be read again: nothing was published. Ask the go again (nocode-publish-ask).", { published: false, access: access });
  };

  // ---- the lock of the go (contract 3.7) --------------------------------------------------------------------------------

  // In the project mode, nocode-form-publish publishes only with the pass that the click of the user on « Publier la vN »
  // wrote. lib_ConvertigoAssistant writes it (AgentProjectAction, action go) in the store the server shares, under
  // PUBLISH_PASSES_KEY: a map of JSON texts keyed "<user>|<formId>", {user, formId, rev, goId, at, accessKey?}. The MCP
  // only reads a pass and takes it off: used once (the remove of that very text), lost when the draft changed, after
  // GO_PASS_TTL_MS, or when a new go card is asked for the application. No tool ever puts, replaces or extends a pass.
  api.PUBLISH_PASSES_KEY = "lib_ConvertigoMCP.publishPasses";
  api.GO_PASS_TTL_MS = 10 * 60 * 1000;
  api.GO_PASS_SKEW_MS = 60 * 1000;
  // A message asking to publish (« publie ») while the go card is open is not the go: only the click is (the user's
  // decision of 11/12; both models of the second real trial took it for the go).
  api.GO_REQUIRED = "Ask the go with nocode-publish-ask, end your turn, and publish only after the user clicks Publish: a message asking to publish is not the go.";
  api.GO_CARD_SHOWN = "The new go card is shown: say it waits for the user's click and end your turn. A message asking to publish is not the go.";

  api.passKey = function (user, formId) {
    return text(user).trim() + "|" + text(formId).trim();
  };

  // reason: no_pass (no go, or already taken), expired, draft_changed, other_revision (the pass stays for the clicked one)
  function goRequired(reason, why, extra) {
    var out = { status: "refused", published: false, error: { code: "go_required", message: why + " " + api.GO_REQUIRED, reason: reason, why: why } };
    Object.keys(extra || {}).forEach(function (key) { out[key] = extra[key]; });
    return out;
  }

  // input {pm, user, formId, rev, draftRev, now}; passes {get(key), remove(key, value), drop(key)}. Answers {applies:
  // false} outside the project mode, {applies: true, accessKey, goId} for a pass taken, {applies: true, refusal} else.
  api.goGate = function (input, passes) {
    input = input || {};
    if (input.pm !== true) {
      return { applies: false };
    }
    var user = text(input.user).trim();
    var formId = text(input.formId).trim();
    var key = api.passKey(user, formId);
    var none = "No go of the user was found for this application.";
    if (!user.length || !formId.length || !passes) {
      return { applies: true, refusal: goRequired("no_pass", none) };
    }
    var drop = function () {
      try { passes.drop(key); } catch (_noDrop) {}
    };
    var raw = null;
    try {
      raw = javaText(passes.get(key));
    } catch (_noRead) {
      raw = null;
    }
    if (raw == null || !String(raw).length) {
      return { applies: true, refusal: goRequired("no_pass", none) };
    }
    raw = String(raw);
    var pass = null;
    try {
      pass = JSON.parse(raw);
    } catch (_badPass) {
      pass = null;
    }
    if (!isObject(pass) || text(pass.user).trim() !== user || text(pass.formId).trim() !== formId) {
      drop();
      return { applies: true, refusal: goRequired("no_pass", none) };
    }
    var now = Number(input.now) > 0 ? Number(input.now) : new Date().getTime();
    var at = Number(pass.at);
    if (!(at > 0) || now - at > api.GO_PASS_TTL_MS || at - now > api.GO_PASS_SKEW_MS) {
      drop();
      return { applies: true, refusal: goRequired("expired", "The go of the user is older than 10 minutes.") };
    }
    var passRev = text(pass.rev).trim();
    var draftRev = text(input.draftRev).trim();
    if (draftRev.length && passRev !== draftRev) {
      drop();
      return { applies: true, refusal: goRequired("draft_changed", "The application changed since the go of the user: that go is lost.", { rev: draftRev }) };
    }
    if (text(input.rev).trim() !== passRev) {
      return { applies: true, refusal: goRequired("other_revision", "The go of the user is for revision " + passRev + ": publish that revision.", { rev: passRev }) };
    }
    var taken = false;
    try {
      var removed = passes.remove(key, raw);
      taken = removed === true || String(removed) === "true";
    } catch (_noRemove) {
      taken = false;
    }
    if (!taken) {
      return { applies: true, refusal: goRequired("no_pass", "The go of the user was already used.") };
    }
    return { applies: true, accessKey: text(pass.accessKey).trim(), goId: text(pass.goId).trim() };
  };

  // A refusal of the project mode carries the new go card for the draft as it is (the answer of nocode-publish-ask, without
  // checks or note, after error), so the panel always shows a go to click again: go_required (except other_revision,
  // whose pass stays valid) and access_moved. Without a card (nothing new, a blocking issue, an unreadable application),
  // the message says why none could be posed. The answer stays under 1,800 characters: the card carries the access.
  api.withGoCard = function (refusal, formId, ctx, host) {
    if (!isObject(refusal) || !isObject(refusal.error)) {
      return refusal;
    }
    var card = null;
    try {
      card = api.publishAsk({ id: formId }, ctx, host);
    } catch (_noCard) {
      card = null;
    }
    var why = text(refusal.error.why || refusal.error.message).trim();
    var error = { code: refusal.error.code, message: "", reason: refusal.error.reason };
    if (error.reason == null) {
      delete error.reason;
    }
    var out = { status: refusal.status, published: false, error: error };
    Object.keys(refusal).forEach(function (key) {
      if (["status", "published", "error", "card"].indexOf(key) === -1 && !(key === "access" && card && card.status === "ok")) {
        out[key] = refusal[key];
      }
    });
    if (card && card.status === "ok") {
      card.next = "Go card shown by the panel.";
      error.message = why + " " + api.GO_CARD_SHOWN;
      out.card = card;
    } else {
      var cardWhy = card && card.error ? text(card.error.message).trim() : "The application could not be read.";
      error.message = why + " No new go card could be posed: " + cardWhy;
    }
    return out;
  };

  // The project mode of a call: a Tigo conversation whose panel declared it ({pm, user}).
  function projectModeOf(options, host) {
    var conversation = conversationOf(options.conversationId);
    if (!conversation.length) {
      return { pm: false, user: "" };
    }
    var user = text(host.user()).trim();
    return { pm: api.declared(host.store, user, conversation, options.now), user: user };
  }

  // A refusal of nocode-form-publish in the project mode (access_moved, from the publication itself) gets its new go card.
  api.publishRefusalCard = function (result, args, options, host) {
    if (!isObject(result) || result.status !== "refused" || !isObject(result.error) || result.card ||
        (result.error.code !== "access_moved" && result.error.code !== "go_required") || result.error.reason === "other_revision") {
      return result;
    }
    args = isObject(args) ? args : {};
    options = options || {};
    var id = text(args.id).trim();
    if (!id.length || id.indexOf("published_") === 0 || !conversationOf(options.conversationId).length) {
      return result;
    }
    host = host || api.javaHost(options);
    var mode = projectModeOf(options, host);
    if (!mode.pm) {
      return result;
    }
    return api.withGoCard(result, id, { declared: true, pm: true, user: mode.user, random: options.random }, host);
  };

  // The answer of nocode-form-publish when the version online is already the revision asked: no refusal, nothing
  // published, the version online and its link to give to the user. The pass of a go, if any, is left as it is.
  api.ALREADY_ONLINE_NEXT = "Nothing was published: this revision is already the version online. Tell the user it is already online, " +
    "with its version and link; do not ask a go nor publish it again. Publish after a new change only.";
  api.alreadyOnline = function (formId, rev, online, host) {
    var answer = { status: "ok", published: false, alreadyOnline: true, id: formId, rev: rev, publishedId: "published_" + formId };
    answer.version = online.version.length ? online.version : null;
    answer.access = online.access;
    var link = null;
    try {
      link = host && typeof host.link === "function" ? host.link(formId, online.doc) : null;
    } catch (_noLink) {
      link = null;
    }
    if (link) {
      answer.link = link;
    }
    answer.next = api.ALREADY_ONLINE_NEXT;
    return answer;
  };

  // The gate as nocode-form-publish runs it, before a publication starts. The project mode is a Tigo conversation (the
  // router sets its id) whose panel declared it; elsewhere (No Code Studio, an older panel, a client without a
  // conversation) nothing changes. A call that publishes nothing by itself (no confirm, no id or rev, a publishId that
  // waits for a running publication) takes no pass.
  api.publishGate = function (args, options, host) {
    args = isObject(args) ? args : {};
    options = options || {};
    var id = text(args.id).trim();
    if (text(args.publishId).trim().length || text(args.confirm).trim().toLowerCase() !== "true" || !id.length ||
        id.indexOf("published_") === 0 || !text(args.rev).trim().length) {
      return { applies: false };
    }
    if (!conversationOf(options.conversationId).length) {
      return { applies: false };
    }
    host = host || api.javaHost(options);
    var mode = projectModeOf(options, host);
    if (!mode.pm) {
      return { applies: false };
    }
    var user = mode.user;
    var draftRev = "";
    try {
      var draft = host.getForm(id);
      draftRev = draft && draft.fetched !== false ? text(draft._rev).trim() : "";
    } catch (_unread) {
      draftRev = "";
    }
    // The version online is already the revision asked, as the draft still is: nothing to publish, so no go to take nor
    // to ask (feedback group b509a003: this was refused go_required, with no card since there was nothing new).
    var online = draftRev.length && draftRev === text(args.rev).trim() ? onlineOf(host, id) : null;
    if (online && online.parentRev === draftRev) {
      return { applies: true, answer: api.alreadyOnline(id, draftRev, online, host) };
    }
    var gate = api.goGate({ pm: true, user: user, formId: id, rev: args.rev, draftRev: draftRev, now: options.now }, host.passes);
    if (gate.refusal && gate.refusal.error.reason !== "other_revision") {
      gate.refusal = api.withGoCard(gate.refusal, id, { declared: true, pm: true, user: user, random: options.random }, host);
    } else if (gate.refusal) {
      delete gate.refusal.error.why;
    }
    return gate;
  };

  // ---- the engine -----------------------------------------------------------------------------------------------------

  // The host of the engine: the store the server shares, the No Code user of the call, the form read with their token,
  // the documents and the access preview of C8Oforms, the validation of No Code.
  api.javaHost = function (options) {
    options = options || {};
    var project = text(options.project) || "C8Oforms";
    var token = options.token;
    function publishModule() {
      if (typeof C8O.nocodePublish === "undefined" || typeof C8O.nocodePublish.accessPreview !== "function") {
        include("js/nocode_publish.js");
      }
      return C8O.nocodePublish;
    }
    return {
      store: function (name) {
        try {
          var map = context.server.get(api.PANEL_FEATURES_KEY);
          return map == null ? null : map.get(name);
        } catch (_noStore) {
          return null;
        }
      },
      user: function () {
        if (typeof C8O.reporting === "undefined" || typeof C8O.reporting.requestFeedbackUserKey !== "function") {
          include("js/reporting.js");
        }
        return C8O.reporting.requestFeedbackUserKey();
      },
      getForm: function (id) {
        if (typeof C8O.nocodeForms === "undefined" || typeof C8O.nocodeForms.get !== "function") {
          include("js/nocode_forms.js");
        }
        return C8O.nocodeForms.get(id, { project: project, token: token });
      },
      readDocument: function (id) {
        try {
          return publishModule().readDocument(project, id);
        } catch (_unreadable) {
          return null;
        }
      },
      validate: function (form) {
        var checked = JSON.parse(JSON.stringify(form));
        delete checked._attachments;
        delete checked._c8oMeta;
        return C8O.nocodeForms.validate(checked, { project: project }).validation;
      },
      // the link of the version online, as nocode-form-publish gives it after a publication
      link: function (id, publishedDoc) {
        try {
          return publishModule().publishedLink(project, publishedDoc, "published_" + id);
        } catch (_noLink) {
          return null;
        }
      },
      accessPreview: function (id) {
        try {
          return publishModule().accessPreview(project, id);
        } catch (_previewFailed) {
          return { error: "preview_failed" };
        }
      },
      // the passes of the go: read and taken off, never written (lib_ConvertigoAssistant writes them)
      passes: {
        get: function (key) {
          var map = context.server.get(api.PUBLISH_PASSES_KEY);
          var value = map == null ? null : map.get(key);
          return value == null ? null : String(value);
        },
        remove: function (key, value) {
          var map = context.server.get(api.PUBLISH_PASSES_KEY);
          return map != null && map.remove(key, value) === true;
        },
        drop: function (key) {
          var map = context.server.get(api.PUBLISH_PASSES_KEY);
          if (map != null) {
            map.remove(key);
          }
        }
      }
    };
  };

  // The call of a tool sequence: its arguments, the conversation the router set, the host of the engine.
  api.run = function (sequence, args, options, host) {
    options = options || {};
    host = host || api.javaHost(options);
    var user = host.user();
    var ctx = {
      declared: api.declared(host.store, user, options.conversationId),
      user: text(user).trim(),
      project: options.project,
      random: options.random
    };
    ctx.pm = ctx.declared === true && conversationOf(options.conversationId).length > 0;
    if (sequence === "tools_nocode_requests_update") {
      return api.requestsUpdate(args, ctx);
    }
    if (sequence === "tools_nocode_decision_ask") {
      return api.decisionAsk(args, ctx);
    }
    if (sequence === "tools_nocode_validation_ask") {
      return api.validationAsk(args, ctx, host);
    }
    if (sequence === "tools_nocode_publish_ask") {
      return api.publishAsk(args, ctx, host);
    }
    return failed("unknown_tool", "Unknown tool " + sequence + ".");
  };
})(C8O.nocodePmTools);
