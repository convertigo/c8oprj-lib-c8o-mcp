if (typeof C8O === "undefined") {
  var C8O = {};
}

// The instructions of the MCP initialize answer (mcp_initialize). A client shows them to its model before any tool:
// they bootstrap the skill, they never replace it. A client with no Convertigo skill, or one of another guidance
// version, calls skill-install (js/skill_package.js), which answers the whole skill to apply at once and to write for
// the next sessions. A No Code token (authKind "nocode", js/mcp_auth.js) gets the No Code bootstrap and the few rules
// that must hold even before the skill is read; any other caller keeps the engine sentence and gets the skill check.
//
// Where the caller runs (18/12): the same No Code skill serves Tigo, the assistant of the No Code Studio panel, and any
// other MCP client (a coding agent, a CLI, an IDE, a script). Tigo has the tools its panel gives it; another client also
// has its own (a browser, web search, files, sub-agents) and must use them. The server says which case the request is:
// "tigo" when it carries a mark only the Agent Bridge of Tigo sets (from_bridge=true on the MCP url it owns, the
// X-Convertigo-Conversation-Id of a Tigo conversation, the X-Convertigo-Agent-Profile: nocode of a No Code home), else
// "external". The skill (its section "Where you run") reads that line from these instructions and from
// convertigo://capabilities; skill-install answers it too.
C8O.serverInstructions = C8O.serverInstructions || {};

(function (api) {
  api.STUDIO_HEAD = "Use Convertigo MCP tools to inspect and manage the engine.";
  api.TIGO = "tigo";
  api.EXTERNAL = "external";

  function trim(value) {
    return value == null ? "" : String(value).replace(/^\s+|\s+$/g, "");
  }

  // query: the query string of the request; header(name): its header value. Never throws.
  api.whereFrom = function (query, header) {
    var read = typeof header === "function" ? header : function () { return ""; };
    function value(name) {
      try {
        return trim(read(name));
      } catch (_noHeader) {
        return "";
      }
    }
    if (/(^|[?&])from_bridge=true(&|#|$)/i.test(trim(query))) {
      return api.TIGO;
    }
    if (/^[A-Za-z0-9._-]{1,128}$/.test(value("X-Convertigo-Conversation-Id"))) {
      return api.TIGO;
    }
    if (value("X-Convertigo-Agent-Profile").toLowerCase() === "nocode") {
      return api.TIGO;
    }
    return api.EXTERNAL;
  };

  // The same for an HttpServletRequest (context.httpServletRequest); no request is an external caller.
  api.whereYouRun = function (request) {
    if (!request) {
      return api.EXTERNAL;
    }
    var query = "";
    try {
      query = request.getQueryString();
    } catch (_noQuery) {}
    return api.whereFrom(query == null ? "" : String(query), function (name) {
      var header = request.getHeader(name);
      return header == null ? "" : String(header);
    });
  };

  function normalized(where) {
    return trim(where).toLowerCase() === api.TIGO ? api.TIGO : api.EXTERNAL;
  }

  // The line of convertigo://capabilities (js/resources.js) and the field of skill-install that say where the caller runs.
  api.whereLine = function (where) {
    return normalized(where) === api.TIGO
      ? "Where you run: Tigo, the assistant of the Convertigo panel: your skill applies as written."
      : "Where you run: external agent, not Tigo. The No Code boundary covers Convertigo only; use your own browser, " +
        "web search, files and sub-agents besides (section Where you run of `convertigo-nocode`).";
  };

  api.text = function (authKind, version, where) {
    var kind = trim(authKind).toLowerCase();
    var tag = "`" + String(version == null ? "" : version) + "`";
    if (kind === "nocode") {
      var lines = [
        "Convertigo No Code MCP: C8Oforms forms and their Baserow data, through the nocode-* tools. Guidance version " + tag + ".",
        "Before any No Code action: if the skill `convertigo-nocode` is not installed, or the `Skill guidance version` line of its SKILL.md is not " + tag +
          ", call `skill-install` (harness codex, claude, vibe or generic; installedVersion) and apply the SKILL.md it answers at once. " +
          "It says how to read the drawers and how to write the files for the next sessions."
      ];
      if (normalized(where) === api.TIGO) {
        lines.push("Where you run: Tigo, the assistant of the No Code Studio panel: the skill applies as written.");
        lines.push("Always: use only the nocode-* tools, never low-code, project, shell or file tools on Convertigo; read a form with nocode-form-get before changing it; " +
          "never ask for, print or store the bearer token.");
      } else {
        lines.push("Where you run: external agent, not Tigo (the No Code Studio panel's assistant). Use your own tools too: your browser " +
          "(open previewUrl signed in as the user, at desktop and phone widths), web search, files, sub-agents. " +
          "Tigo panel rules (cards, next-steps, confirm switch) do not apply: ask in plain text.");
        lines.push("Always, on Convertigo: use only the nocode-* tools, never low-code or project tools nor shell or file access to its server; " +
          "read a form with nocode-form-get before changing it; never ask for, print or store the bearer token.");
      }
      return lines.join("\n");
    }
    return api.STUDIO_HEAD + " Guidance version " + tag + ": when your Convertigo skill (convertigo-generalist, or convertigo-nocode for No Code forms) " +
      "is missing or has another `Skill guidance version`, call `skill-install` (skill, harness, installedVersion) before changing anything, and apply what it answers.";
  };
})(C8O.serverInstructions);
