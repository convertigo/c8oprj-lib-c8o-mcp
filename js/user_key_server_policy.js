// A server whose C8Oforms gives each No Code user a Tigo gateway key of their own (piece A4,
// convertigo/c8oprj-tigoaccess#1): every agent there must run confined, with its user's key in its environment only,
// and the Agent Bridge refuses any other one (agent_isolation_unavailable), whatever its profile. The MCP tools that
// start an agent of their own (subagent-run and browser-verify: a vision browser runner, a Vibe constructor session)
// start it outside the Bridge, unconfined or with the workspace key file, so they get the same refusal on such a server,
// whatever the bearer (WEB_ADMIN included): they leave the catalog, a call is refused, and the runner refuses to start.
// The MCP's own gateway calls get the same rule (contract A4: no fallback to the server key, auxiliary calls included): the
// tool that only calls the gateway with the server's key (image-describe) is refused as above with user_key_required,
// and the calls inside other tools (the description of nocode-form-preview-capture, the text review of project-lint)
// are not made (assertServerKey): the tool answers without them.
// Detection as the Bridge's serverUsesUserGatewayKeys: not the Studio, and C8Oforms has APIV2_TigoUserKey with
// C8Oforms.tigo.server.id set, or the Bridge or this policy saw it since the engine started (sticky: removing the symbol
// does not bring the shared key back while the engine runs).
if (typeof C8O === "undefined") { var C8O = {}; }
C8O.userKeyServerPolicy = {
  AGENT_TOOLS: ["tools_subagent_run", "tools_browser_verify"],
  CODE: "agent_isolation_unavailable",
  // the tools whose only model call takes the server's gateway key
  SERVER_KEY_TOOLS: ["tools_image_describe"],
  SERVER_KEY_CODE: "user_key_required",
  SEEN: "lib_ConvertigoAgentBridge.userGatewayKeysSeen",
  store: function (contextObject) {
    try {
      if (contextObject && contextObject.server) { return contextObject.server; }
    } catch (_noContextObjectServer) {}
    try {
      if (typeof context !== "undefined" && context && context.server) { return context.server; }
    } catch (_noContextServer) {}
    // as the Bridge's getServerStore
    try {
      if (typeof server !== "undefined" && server) { return server; }
    } catch (_noServer) {}
    return null;
  },
  studio: function () {
    try {
      return Packages.com.twinsoft.convertigo.engine.Engine.isStudioMode() == true;
    } catch (_noEngineMode) {
      return false;
    }
  },
  configured: function () {
    try {
      var manager = Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager;
      var project = manager.getOriginalProjectByName("C8Oforms");
      if (project == null || project.getSequenceByName("APIV2_TigoUserKey") == null) { return false; }
      var server = manager.symbolsGetValue("C8Oforms.tigo.server.id");
      return server != null && String(server).replace(/^\s+|\s+$/g, "").length > 0;
    } catch (_notConfigured) {
      // getSequenceByName throws for a missing sequence
      return false;
    }
  },
  active: function (contextObject) {
    if (this.studio()) { return false; }
    var store = this.store(contextObject);
    if (this.configured()) {
      try { if (store) { store.set(this.SEEN, "true"); } } catch (_ignoreSeenWrite) {}
      return true;
    }
    try {
      var seen = store ? store.get(this.SEEN) : null;
      return seen != null && String(seen) === "true";
    } catch (_ignoreSeenRead) {
      return false;
    }
  },
  startsAgent: function (sequence) {
    return this.AGENT_TOOLS.indexOf(String(sequence)) !== -1;
  },
  usesServerKey: function (sequence) {
    return this.SERVER_KEY_TOOLS.indexOf(String(sequence)) !== -1;
  },
  allows: function (sequence, contextObject) {
    return (!this.startsAgent(sequence) && !this.usesServerKey(sequence)) || !this.active(contextObject);
  },
  codeOf: function (sequence) {
    return this.usesServerKey(sequence) ? this.SERVER_KEY_CODE : this.CODE;
  },
  refusal: function (sequence) {
    var tool = String(sequence).replace(/^tools_/, "").replace(/_/g, "-");
    if (this.usesServerKey(sequence)) {
      return this.SERVER_KEY_CODE + ": " + tool + " would call the Tigo gateway with this server's key, and each No Code user" +
        " has a Tigo key of their own on this server. Look at the image yourself if your model reads images, or go on without it.";
    }
    return this.CODE + ": " + tool + " starts an agent that cannot run confined with its user's Tigo key on this server" +
      " (each No Code user has a key of their own here). Do the work in this conversation instead.";
  },
  // For the runner itself (C8O.subagents.run), whoever calls it: an Error with the code, never a start.
  assertAllows: function (sequence, contextObject) {
    if (this.allows(sequence, contextObject)) { return; }
    var error = new Error(this.refusal(sequence));
    error.code = this.codeOf(sequence);
    throw error;
  },
  // Before a model call with the server's gateway key inside a tool (what: "The description of the capture"): an Error
  // with user_key_required on such a server, the call is never made.
  assertServerKey: function (what, contextObject) {
    if (!this.active(contextObject)) { return; }
    var error = new Error(this.SERVER_KEY_CODE + ": " + what + " is skipped: it would use this server's Tigo key, and each" +
      " No Code user has a Tigo key of their own on this server.");
    error.code = this.SERVER_KEY_CODE;
    throw error;
  }
};
