// Shared storage contract across Tigo projects. Resolved only on the engine.
if (typeof C8O === "undefined") { var C8O = {}; }
if (typeof C8O.tigoAgentsDirectory !== "function") {
  C8O.tigoAgentsDirectory = function (workspaceRoot, FileClass) {
    var F = FileClass || Packages.java.io.File;
    var configured = "";
    try {
      var value = Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager.symbolsGetValue("assistant.agents.directory");
      configured = value == null ? "" : String(value).replace(/^\s+|\s+$/g, "");
    } catch (_noAgentsDirectorySymbol) {}
    if (!configured.length) { return new F(workspaceRoot, "agents"); }
    if (configured.indexOf("\u0000") !== -1) { throw new Error("Invalid assistant.agents.directory"); }
    var directory = new F(configured);
    if (!directory.isAbsolute()) { throw new Error("assistant.agents.directory must be an absolute path"); }
    if (directory.getParentFile() === null) { throw new Error("assistant.agents.directory must be a dedicated directory, not a filesystem root"); }
    return directory;
  };
}
// End shared storage contract.
// Shared gateway key contract (lib_ConvertigoAgentBridge configuredGatewayApiKey). Resolved only on the engine.
if (typeof C8O.tigoServerGatewayKey !== "function") {
  // The Convertigo gateway key of the server, for its own calls (never a user's key): the ciphered global symbol
  // agentbridge.gateway.apikey.secret when set (a value that cannot be a key gives none, never an older key), else the
  // first line of <agents>/convertigo/llm-api-key, else the CONVERTIGO_LLM_API_KEY environment variable. With
  // options.symbolOnly, the symbol's key alone. The key is never logged, put in an error or returned to a caller.
  C8O.tigoServerGatewayKey = function (workspaceRoot, options) {
    var trimmed = function (value) { return value == null ? "" : String(value).replace(/^\s+|\s+$/g, ""); };
    var symbol = "";
    try {
      symbol = trimmed(Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager.symbolsGetValue("agentbridge.gateway.apikey.secret"));
    } catch (_noKeySymbol) {}
    if (symbol.length) { return /^[A-Za-z0-9._~+\/=:-]{8,512}$/.test(symbol) ? symbol : ""; }
    if (options && options.symbolOnly) { return ""; }
    try {
      var F = Packages.java.io.File;
      var keyFile = new F(new F(C8O.tigoAgentsDirectory(workspaceRoot, F), "convertigo"), "llm-api-key");
      if (keyFile.isFile()) {
        var first = trimmed(String(new Packages.java.lang.String(Packages.java.nio.file.Files.readAllBytes(keyFile.toPath()), "UTF-8")).split(/\r?\n/)[0]);
        if (first.length && first.indexOf("#") !== 0) { return first; }
      }
    } catch (_noKeyFile) {}
    return trimmed(Packages.java.lang.System.getenv("CONVERTIGO_LLM_API_KEY"));
  };
}
// End shared gateway key contract.

/*
 * nocode-form-preview-capture for lib_ConvertigoMCP: an image of the preview of a form, taken by the C8Oforms page the
 * user has open (its tab shared with getDisplayMedia, one click per session), never by a browser of the server.
 *
 * The tool leaves a request in the store the server shares between projects (context.server), under the Tigo
 * conversation of the call (X-Convertigo-Conversation-Id): lib_ConvertigoAssistant.hostRequests is a map of the
 * conversations, each one a map of its requests, one JSON string per request. The Tigo panel takes it while it reads the turn (readResponse), passes it to the page, and
 * the page's image comes back through lib_ConvertigoAssistant.AgentHostRequestResult, which writes the PNG in the
 * conversation's attachments and marks the request done (or failed with a reason). The tool waits 25 s at most, then
 * answers pending with a captureId the agent gives back to keep waiting, and secondsLeft before the final answer. A request
 * nobody took expires after 60 s, a request taken 60 s after it was taken.
 * The image is described for the agent with the key of the user's agent (image-describe): the No Code models do not
 * all see images. The description uses the conversation's model when it reads images (js/conversation_model.js), else
 * image-describe's default, mistral/mistral-large-4. Design: "Capture de l'aperçu No Code par le vrai navigateur" (23/10).
 * The gateway and the model of the description follow image-describe's rules (js/gateway_models.js: agentbridge.gateway.url,
 * agentbridge.gateway.vision_model...). When image descriptions are off or have no model on that gateway, the capture is
 * still answered, with descriptionError naming the code (side_model_off, side_model_unavailable) and the reason.
 * A call without a Tigo conversation (an outside MCP client) still answers unavailable / no_conversation, with the address
 * of the viewer of the form on this server (previewUrl) for the client to open in its own browser: no browser of the
 * server ever takes an image.
 * Requires js/nocode_forms.js (form access, No Code token) and js/tools_image_describe.js.
 */

if (typeof C8O === "undefined") {
  var C8O = {};
}

C8O.nocodePreviewCapture = C8O.nocodePreviewCapture || {};

(function (api) {
  var STORE_KEY = "lib_ConvertigoAssistant.hostRequests";
  var WAIT_MS = 25000;
  var POLL_MS = 250;
  // a request nobody took, or a capture the page never finished, stops waiting after this
  var EXPIRES_MS = 60000;
  // requests kept for a conversation after their end (a late pending call can still read them)
  var KEEP_MS = 10 * 60000;
  var DEVICES = { desktop: true, mobile: true };
  // The description of a capture. Mistral Large 4 reasons before it answers, and with the 2000 tokens image-describe
  // gives by default it spent almost all of them reasoning: 7 descriptions of 11 were cut after two lines on test-nocode
  // (feedback group 709ea27f, 08/12). A capture asks DESCRIBE_MAX_TOKENS, and asks once more with DESCRIBE_RETRY_MAX_TOKENS
  // when the answer is still cut and at least DESCRIBE_RETRY_MIN_LEFT_MS of the tool call is left (the hosts end a tool
  // call at about 60 s, and the wait for the page counts: CALL_BUDGET_MS from the start of the call).
  var DESCRIBE_MAX_TOKENS = 6000;
  var DESCRIBE_RETRY_MAX_TOKENS = 8000;
  var DESCRIBE_RETRY_MIN_LEFT_MS = 20000;
  var CALL_BUDGET_MS = 55000;
  api.DESCRIBE_MAX_TOKENS = DESCRIBE_MAX_TOKENS;
  api.DESCRIBE_RETRY_MAX_TOKENS = DESCRIBE_RETRY_MAX_TOKENS;
  api.CUT_DESCRIPTION_WARNING = "The description of this capture was cut before its end (the vision model spent its token budget, " +
    "mostly reasoning), so it is partial: what it does not mention may still be on the page. Do not conclude from it alone that an " +
    "element is missing or broken. Capture this page again with a narrower question (question: the texts or the part to check), " +
    "or check the form with nocode-form-validate.";

  var REASONS = {
    sharing_off: "The user did not allow Tigo to see the preview in time (the card \"Autoriser l'aperçu\" in the Tigo panel shares the tab for the session).",
    declined: "The user declined to share the preview.",
    // the user allowed it and the browser refused by itself (test-nocode 11/12: said as a refusal of the user)
    sharing_unavailable: "The user allowed the preview, but their browser could not share its tab (an embedded browser without a tab picker, or tab sharing blocked there): no image was taken, and the user refused nothing. A browser that shares tabs (Chrome or Edge on a computer) can show it.",
    no_page: "No No Code Studio page with this Tigo conversation took the request: the preview can only be captured while the user has No Code Studio open with Tigo.",
    unsupported: "This version of No Code Studio cannot capture a preview yet.",
    unsupported_browser: "This browser cannot share a tab (Safari): the preview can be captured in Chrome or Edge.",
    render_timeout: "The preview did not finish rendering within 10 s.",
    capture_failed: "The page could not take an image of the preview.",
    unknown_page: "The form has no such page: give its pageTechName, its name or its number from 1, as nocode-form-get lists its pages.",
    timeout: "The page did not answer within 60 s.",
    no_conversation: "The call names no Tigo conversation, so no page can take the request."
  };

  function trimmed(value) {
    return value == null ? "" : String(value).trim();
  }

  function conversationIdOf(value) {
    var id = trimmed(value);
    return /^[A-Za-z0-9._-]{1,128}$/.test(id) ? id : "";
  }

  // The owner of the conversations, as the Assistant names it (agent_bridge_client.js callerUserId): C8Oforms signs an
  // OAuth user in as "provider:subject:email", and the conversations, the Vibe home and the panel go by the email.
  api.owner = function (user) {
    var text = trimmed(user);
    var parts = text.split(":");
    var last = parts[parts.length - 1];
    return parts.length > 2 && last.indexOf("@") > 0 ? last : text;
  };

  // The same folder name as the Assistant and the Bridge give a user (agent_workspace_image.js userPathSlug).
  api.userPathSlug = function (value, sha256Hex) {
    var text = trimmed(value);
    if (!text.length || text.toLowerCase() === "studio") {
      return "studio";
    }
    var readable = text.toLowerCase().replace(/[^A-Za-z0-9_.-]/g, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "");
    if (!readable.length) {
      readable = "user";
    }
    if (readable.length > 80) {
      readable = readable.substring(0, 80).replace(/[_.-]+$/g, "");
    }
    return readable + "--" + sha256Hex(text).substring(0, 16);
  };

  // What the description checks: the exact texts, the layout and the visual defects of the preview.
  api.question = function (device, question) {
    var text = "This is a screenshot of the preview of a No Code form (" + (device === "mobile" ? "phone, 390 px wide" : "desktop, 1280 px wide") +
      "). Transcribe every visible text exactly (titles, labels, buttons, values, messages), describe the layout from top to bottom, " +
      "and report any visual defect: cut, hidden or overlapping elements, empty areas, unreadable contrast, misaligned controls.";
    return trimmed(question).length ? text + " Then answer: " + trimmed(question) : text;
  };

  function unavailable(reason, captureId) {
    return {
      status: "unavailable",
      reason: reason,
      captureId: captureId || "",
      message: (REASONS[reason] || REASONS.timeout) + " Tell the user in one sentence, do not ask for a capture again in this turn, and rely on nocode-form-validate."
    };
  }

  // The size of the screen the page captures for each device (C8Oforms capturePreview): the viewer has one address for
  // every device and lays the form out for the width of the window.
  var VIEWPORTS = { desktop: { width: 1280, height: 800 }, mobile: { width: 390, height: 844 } };
  api.VIEWPORTS = VIEWPORTS;

  // The page of the form a capture names (its pageTechName, its name or its number from 1, as nocode-form-get lists
  // them), or null.
  api.pageOf = function (form, page) {
    var wanted = trimmed(page);
    var pages = form && Array.isArray(form.pages) ? form.pages.filter(function (each) { return each && trimmed(each.pageTechName).length; }) : [];
    if (!wanted.length || !pages.length) {
      return null;
    }
    var found = pages.filter(function (each) { return trimmed(each.pageTechName) === wanted; })[0] ||
      pages.filter(function (each) { return trimmed(each.name).toLowerCase() === wanted.toLowerCase(); })[0] || null;
    if (!found && /^[0-9]{1,4}$/.test(wanted)) {
      found = pages[Number(wanted) - 1] || null;
    }
    return found;
  };

  // The viewer of the form on this server, for a call without a Tigo conversation (an outside MCP client): the address
  // the Preview of the No Code Studio toolbar opens, viewer/<id>/:edit/:i under the No Code Studio application
  // (C8Oforms viewerPage, route viewer/:formId/:edit/:i). It shows the latest saved version of the form, published or
  // not, with the data and the rights of the user signed in to that browser. With a page found, pageUrl opens it alone
  // (previewPage, the "Preview this page" of the editor), without the navigation of the application. root: the server
  // as the caller reaches it (<server>/convertigo); none when unknown.
  api.previewLinks = function (root, project, form, device, page) {
    var base = trimmed(root).replace(/\/+$/, "");
    var formId = trimmed(form && form._id);
    if (!/^https?:\/\/[^\/\s]+/i.test(base) || /\s/.test(base) || !formId.length) {
      return null;
    }
    var links = {
      previewUrl: base + "/projects/" + encodeURIComponent(trimmed(project) || "C8Oforms") + "/DisplayObjects/mobile/viewer/" +
        encodeURIComponent(formId) + "/:edit/:i",
      viewport: VIEWPORTS[device] || VIEWPORTS.desktop
    };
    var pageDef = api.pageOf(form, page);
    if (pageDef) {
      links.pageUrl = links.previewUrl + "?previewPage=" + encodeURIComponent(trimmed(pageDef.pageTechName));
    }
    return links;
  };

  // no_conversation: no page of the user can take the request. A client outside Tigo gets the viewer of the form to open
  // in its own browser; the reason and the status stay those of every unavailable answer.
  // Every call of the same client answers the same (feedback group 1c42171b: a sub-session asked again and again), so the
  // message says where the visual proof is then: previewUrl in the agent's browser, else previewUrl or the Preview of
  // No Code Studio for the user to look at.
  function noConversation(links, page) {
    var answer = unavailable("no_conversation");
    if (!links) {
      answer.message = REASONS.no_conversation + " Every call from this client answers the same: do not ask for a capture again. " +
        "The visual check is then the user's, in the Preview of No Code Studio (its toolbar): say so in one sentence, and rely on nocode-form-validate.";
      return answer;
    }
    answer.previewUrl = links.previewUrl;
    if (links.pageUrl) {
      answer.pageUrl = links.pageUrl;
    }
    answer.viewport = { width: links.viewport.width, height: links.viewport.height };
    answer.message = REASONS.no_conversation + " This server takes no image itself. If you have a browser, open previewUrl in it, " +
      "signed in to No Code Studio as the user (the viewer shows only what that user may read), in a window of viewport.width x " +
      "viewport.height px, and take your own screenshot there: it shows the latest saved version of the form, published or not, as " +
      "the Preview of No Code Studio does" + (links.pageUrl ? "; pageUrl opens the page asked alone, without the navigation of the application" : "") +
      "." + (trimmed(page).length && !links.pageUrl ? " " + REASONS.unknown_page : "") +
      " Every call from this client answers the same: do not ask for a capture again. Without a browser, the visual proof is previewUrl itself: " +
      "give it to the user (or point to the Preview of No Code Studio) and say the visual check is theirs, then rely on nocode-form-validate.";
    return answer;
  }

  // The seconds left before a pending request gets its final answer: a request nobody took ends at expiresAt (no_page),
  // a request taken EXPIRES_MS after it was taken (its note, or timeout). At least 1 while it is pending (feedback group
  // 44557fc6: the agent stopped at its second pending call, 30 s before the answer, not knowing how long was left).
  function secondsLeft(request, now) {
    var end = request.status === "taken" ? Number(request.takenAt || 0) + EXPIRES_MS : Number(request.expiresAt || 0);
    return Math.max(1, Math.ceil((end - now) / 1000));
  }

  function readRequest(map, id) {
    var json = map.get(id);
    return json == null ? null : JSON.parse(String(json));
  }

  // compare-and-set on the JSON string: the panel or the result may have changed it meanwhile
  function update(map, id, before, changes) {
    var next = JSON.parse(JSON.stringify(before));
    for (var key in changes) {
      if (Object.prototype.hasOwnProperty.call(changes, key)) {
        next[key] = changes[key];
      }
    }
    return map.replace(id, JSON.stringify(before), JSON.stringify(next)) ? next : null;
  }

  function sweep(map, now) {
    var ids = [];
    var keys = map.keySet().toArray();
    for (var i = 0; i < keys.length; i++) {
      ids.push(String(keys[i]));
    }
    ids.forEach(function (id) {
      try {
        var request = readRequest(map, id);
        if (request && now - Number(request.createdAt || 0) > KEEP_MS) {
          map.remove(id);
        }
      } catch (_unreadable) {
        map.remove(id);
      }
    });
  }

  function captured(request, host, params, startedAt) {
    var result = request.result || {};
    var answer = {
      status: "captured",
      captureId: request.id,
      formId: request.formId,
      page: request.page,
      device: request.device,
      path: trimmed(result.path),
      width: Number(result.width) || 0,
      height: Number(result.height) || 0
    };
    try {
      var imagePath = trimmed(result.absolutePath) || trimmed(result.path);
      var question = api.question(request.device, params.question);
      var described = host.describe({ path: imagePath, question: question, maxTokens: DESCRIBE_MAX_TOKENS }, request.user);
      var cut = described.truncated === true;
      if (cut) {
        var left = Number(startedAt || host.now()) + CALL_BUDGET_MS - host.now();
        if (left >= DESCRIBE_RETRY_MIN_LEFT_MS) {
          var first = described;
          try {
            var again = host.describe({ path: imagePath, question: question, maxTokens: DESCRIBE_RETRY_MAX_TOKENS, budgetMs: left }, request.user);
            if (again.truncated !== true || trimmed(again.description).length > trimmed(first.description).length) {
              described = again;
            }
            cut = described.truncated === true;
            // both calls are counted in the conversation usage (each usage block carries its gateway call id)
            answer.firstUsage = described === again ? first.usage : again.usage;
          } catch (_retryFailed) {
            described = first;
          }
        }
      }
      answer.description = described.description;
      answer.model = described.model;
      answer.usage = described.usage;
      if (cut) {
        answer.warning = api.CUT_DESCRIPTION_WARNING;
      } else if (described.warning) {
        answer.warning = described.warning;
      }
    } catch (e) {
      answer.descriptionError = "The capture is saved but could not be described: " + (e && e.message ? e.message : e);
    }
    return answer;
  }

  // The request store, shared with nocode-form-preview-inspect (js/nocode_preview_inspect.js): the same map of the
  // conversations, the same compare-and-set and the same sweep of the requests of a conversation.
  api.store = { readRequest: readRequest, update: update, sweep: sweep, secondsLeft: secondsLeft, STORE_KEY: STORE_KEY, KEEP_MS: KEEP_MS };

  // nocode-form-get as this tool reads it: C8O.nocodeForms.get answers the document itself when the user may read it,
  // else {fetched: false, status, error}; the user comes from the No Code token (C8O.nocodeForms.authentication).
  api.formRead = function (authenticate, get, id, project, token) {
    var authentication = authenticate({ token: token });
    if (!authentication || authentication.authenticated !== true) {
      return { status: "auth_required" };
    }
    var form = get(id, { project: project, token: token });
    if (!form || form.fetched === false || !form._id) {
      return { status: (form && form.status) || "unavailable", error: form && form.error };
    }
    return { status: "ok", form: form, authentication: authentication };
  };

  // host: header(name), server() -> {get(key), set(key, value)}, newMap() -> a ConcurrentHashMap, getForm(id, project, token) -> nocode-form-get
  // answer, describe({path, question}, user), now(), sleep(ms), uuid(), publicRoot() -> <server>/convertigo as the caller reaches it.
  api.run = function (params, host) {
    params = params || {};
    // the start of the tool call: the description asks again only within CALL_BUDGET_MS of it
    var callStartedAt = typeof host.now === "function" ? host.now() : 0;
    var formId = trimmed(params.formId || params.id);
    if (!formId.length) {
      return { status: "error", error: { code: "missing_form", message: "formId is required: the id of the form whose preview to capture." } };
    }
    var device = trimmed(params.device).toLowerCase() || "desktop";
    if (!DEVICES[device]) {
      return { status: "error", error: { code: "invalid_device", message: "device is desktop (1280 px) or mobile (390 px)." } };
    }
    var read = host.getForm(formId, trimmed(params.project) || "C8Oforms", trimmed(params.token));
    if (!read || read.status === "auth_required") {
      return { status: "error", error: { code: "auth_required", message: "No Code assistant authentication is required." } };
    }
    if (read.status !== "ok" || !read.form) {
      return { status: "error", error: { code: "forbidden", message: "The form " + formId + " cannot be read with the user's rights: no capture is requested." } };
    }
    var user = api.owner(read.authentication && read.authentication.user);
    // set by the MCP router from X-Convertigo-Conversation-Id
    var conversationId = conversationIdOf(params.conversationId) || conversationIdOf(host.header("X-Convertigo-Conversation-Id"));
    if (!conversationId.length || !user.length) {
      var root = "";
      try {
        root = typeof host.publicRoot === "function" ? trimmed(host.publicRoot()) : "";
      } catch (_noRoot) {
        root = "";
      }
      return noConversation(api.previewLinks(root, trimmed(params.project) || "C8Oforms", read.form, device, params.page), params.page);
    }
    // context.server has no putIfAbsent: only the first capture of the engine creates the map of the conversations
    var store = host.server();
    if (store.get(STORE_KEY) == null) {
      store.set(STORE_KEY, host.newMap());
    }
    var conversations = store.get(STORE_KEY);
    conversations.putIfAbsent(conversationId, host.newMap());
    var map = conversations.get(conversationId);
    var now = host.now();
    sweep(map, now);
    var captureId = trimmed(params.captureId);
    var request;
    if (captureId.length) {
      request = readRequest(map, captureId);
      if (!request || trimmed(request.user).toLowerCase() !== user.toLowerCase()) {
        return { status: "error", error: { code: "unknown_capture", message: "No capture " + captureId + " waits in this conversation: request a new one without captureId." } };
      }
    } else {
      request = {
        id: "cap-" + host.uuid(),
        kind: "preview-capture",
        conversationId: conversationId,
        user: user,
        formId: formId,
        formName: trimmed(read.form.name),
        page: trimmed(params.page),
        device: device,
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
      request = readRequest(map, request.id);
      if (!request) {
        return unavailable("timeout", captureId);
      }
      if (request.status === "done") {
        map.remove(request.id);
        return captured(request, host, params, callStartedAt);
      }
      if (request.status === "failed") {
        map.remove(request.id);
        return unavailable(trimmed(request.error && request.error.reason) || "timeout", request.id);
      }
      if (request.status === "pending" && now > Number(request.expiresAt || 0)) {
        if (update(map, request.id, request, { status: "failed", error: { reason: "no_page" } })) {
          map.remove(request.id);
          return unavailable("no_page", request.id);
        }
        continue;
      }
      if (request.status === "taken" && now - Number(request.takenAt || 0) > EXPIRES_MS) {
        var reason = trimmed(request.note) || "timeout";
        if (update(map, request.id, request, { status: "failed", error: { reason: reason } })) {
          map.remove(request.id);
          return unavailable(reason, request.id);
        }
        continue;
      }
      if (now >= until) {
        var left = secondsLeft(request, now);
        return {
          status: "pending",
          captureId: request.id,
          secondsLeft: left,
          message: (request.status === "taken" && request.note === "sharing_off"
            ? "The user is asked to allow the preview in the Tigo panel. Without their click, the answer is unavailable (sharing_off) in about " + left + " s."
            : "The page is still capturing: the image, or unavailable with its reason, comes within about " + left + " s.") +
            " Call nocode-form-preview-capture again with this captureId to keep waiting (each call waits up to " + (WAIT_MS / 1000) + " s): " +
            "the same captureId is the same capture, not a new one."
        };
      }
      host.sleep(POLL_MS);
    }
  };

  // The host of the engine: the shared store, the request headers, nocode-form-get, image-describe with the key of
  // the user's agent (their VIBE_HOME .env, else the key of the server).
  api.javaHost = function () {
    var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
    var File = java.io.File;
    var Files = java.nio.file.Files;
    function sha256Hex(text) {
      var bytes = java.security.MessageDigest.getInstance("SHA-256").digest(new java.lang.String(text).getBytes("UTF-8"));
      var hex = "";
      for (var i = 0; i < bytes.length; i++) {
        var n = Number(bytes[i]) & 0xff;
        hex += (n < 16 ? "0" : "") + n.toString(16);
      }
      return hex;
    }
    function userAgentKey(user) {
      try {
        var env = new File(C8O.tigoAgentsDirectory(String(Engine.USER_WORKSPACE_PATH), File), "vibe/homes-convertigo/users/" + api.userPathSlug(user, sha256Hex) + "/.vibe-home/.env");
        if (env.isFile()) {
          var lines = String(new java.lang.String(Files.readAllBytes(env.toPath()), "UTF-8")).split(/\r?\n/);
          for (var i = 0; i < lines.length; i++) {
            var match = /^\s*CONVERTIGO_LLM_API_KEY\s*=\s*"?([^"\s]+)"?\s*$/.exec(lines[i]);
            if (match) {
              return match[1];
            }
          }
        }
      } catch (_noUserKey) {}
      return "";
    }
    return {
      header: function (name) {
        var request = typeof context !== "undefined" && context ? context.httpServletRequest : null;
        return request ? trimmed(request.getHeader(name)) : "";
      },
      server: function () {
        return context.server;
      },
      newMap: function () {
        return new java.util.concurrent.ConcurrentHashMap();
      },
      // The server as the caller reaches it (<server>/convertigo), as the link of nocode-form-publish: the original URL of
      // the call (HttpUtils.originalRequestURL follows the public endpoint of the engine and the host headers of its front,
      // so it holds behind a reverse proxy or an ingress), else the application server URL of the engine.
      publicRoot: function () {
        try {
          if (typeof C8O.nocodePublish === "undefined" || typeof C8O.nocodePublish.linkRoot !== "function") {
            include("js/nocode_publish.js");
          }
          var fromCall = trimmed(C8O.nocodePublish.linkRoot());
          if (fromCall.length) {
            return fromCall;
          }
        } catch (_noCallRoot) {}
        try {
          var EnginePropertiesManager = Packages.com.twinsoft.convertigo.engine.EnginePropertiesManager;
          return trimmed(EnginePropertiesManager.getProperty(EnginePropertiesManager.PropertyName.APPLICATION_SERVER_CONVERTIGO_URL)).replace(/\/+$/, "");
        } catch (_noEngineRoot) {
          return "";
        }
      },
      getForm: function (id, project, token) {
        return api.formRead(C8O.nocodeForms.authentication, C8O.nocodeForms.get, id, project, token);
      },
      describe: function (params, user) {
        // the conversation's model when it reads images (the Agent Bridge publishes it, js/conversation_model.js), else
        // image-describe's default; the capture is asked in the conversation of the request
        if (C8O.conversationModel && typeof context !== "undefined" && context) {
          params.conversationModel = C8O.conversationModel.ofContext(context, "");
        }
        var host = C8O.imageDescribe.javaHost();
        var serverKey = host.readKey;
        // the server's symbol first (a home .env may still hold the key it replaced), then the user's agent key; none of
        // them on a server with per-user Tigo keys, where the MCP never holds the user's own: the capture is answered with
        // descriptionError user_key_required (js/user_key_server_policy.js)
        host.readKey = function () {
          if (C8O.userKeyServerPolicy) { C8O.userKeyServerPolicy.assertServerKey("The description of the capture"); }
          return C8O.tigoServerGatewayKey(String(Engine.USER_WORKSPACE_PATH), { symbolOnly: true }) || userAgentKey(user) || serverKey();
        };
        return C8O.imageDescribe.run(params, host);
      },
      now: function () {
        return Number(java.lang.System.currentTimeMillis());
      },
      sleep: function (ms) {
        java.lang.Thread.sleep(ms);
      },
      uuid: function () {
        return String(java.util.UUID.randomUUID());
      }
    };
  };
})(C8O.nocodePreviewCapture);
