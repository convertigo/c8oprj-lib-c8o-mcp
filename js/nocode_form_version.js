/*
 * Named versions of a No Code application for lib_ConvertigoMCP (usage feedback 07/12: before and after each batch of
 * changes, a user opened the editor, its menu and the version history to type a name and click, by hand).
 * A version is made through C8Oforms.APIV2_CreateApplicationVersion, the sequence of the "Create a version" button of
 * the version history of No Code Studio (C8Oforms 2.2 and later): a manual version of the draft with its name, kept until
 * the application is deleted, that the user restores or downloads from that history. The application itself does
 * not change. Requires js/nocode_forms.js (form read, No Code token authentication).
 */

if (typeof C8O === "undefined") {
  var C8O = {};
}

C8O.nocodeFormVersion = C8O.nocodeFormVersion || {};

(function () {
  var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
  var HashMap = Packages.java.util.HashMap;
  var InternalHttpServletRequest = Packages.com.twinsoft.convertigo.engine.requesters.InternalHttpServletRequest;
  var InternalRequester = Packages.com.twinsoft.convertigo.engine.requesters.InternalRequester;
  var XMLUtils = Packages.com.twinsoft.convertigo.engine.util.XMLUtils;
  var JsonOutput = Packages.com.twinsoft.convertigo.engine.enums.JsonOutput;

  // C8Oforms keeps 120 characters of a label (js/application_history.js MAX_LABEL_LENGTH)
  var MAX_NAME_LENGTH = 120;
  var SEQUENCE = "APIV2_CreateApplicationVersion";

  function trimmed(value) {
    return value == null ? "" : String(value).trim();
  }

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
    var hasContext = typeof context !== "undefined" && context ? context : null;
    // the request of the call: C8Oforms reads its authenticated user (the session the No Code token opened)
    var request = (hasContext && hasContext.httpServletRequest) || new InternalHttpServletRequest();
    var requester = new InternalRequester(params, request);
    var response = requester.processRequest();
    var json = JSON.parse(XMLUtils.XmlToJson(response.getDocumentElement(), true, true, JsonOutput.JsonRoot.docNode).toString());
    try {
      Engine.theApp.contextManager.remove(requester.getContext());
    } catch (_ignoreCtx) {}
    if (hasContext && hasContext.logParameters) {
      org.apache.log4j.MDC.put("ContextualParameters", hasContext.logParameters);
    }
    return json;
  }

  function engineError(response) {
    var document = response && (response.document || (response.doc && response.doc.document));
    var error = document && document.error;
    if (!error && response && response.error) {
      error = response.error;
    }
    if (!error) {
      return null;
    }
    if (typeof error === "object") {
      return trimmed(error.message || error.exception || error.code || JSON.stringify(error));
    }
    return trimmed(error);
  }

  function isTrue(value) {
    return value === true || trimmed(value).toLowerCase() === "true";
  }

  // The names of No Code Studio in its five languages (js/nocode_ui_labels.js, usage feedback M44): an English name in
  // a message, its labels in uiLabels for the agent to say the user's one.
  function withLabels(answer, ids) {
    try {
      if (typeof C8O.nocodeUiLabels === "undefined" || typeof C8O.nocodeUiLabels.withLabels !== "function") {
        include("js/nocode_ui_labels.js");
      }
      return C8O.nocodeUiLabels.withLabels(answer, ids);
    } catch (_noLabels) {
      return answer;
    }
  }

  function refused(status, code, message, extra) {
    var out = { status: status, created: false, error: { code: code, message: message } };
    Object.keys(extra || {}).forEach(function (key) { out[key] = extra[key]; });
    return out;
  }

  // The name C8Oforms keeps: control characters and runs of spaces as one space.
  function cleanName(value) {
    return trimmed(value).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ");
  }

  C8O.nocodeFormVersion.create = function (id, name, options) {
    var opts = options || {};
    var project = trimmed(opts.project) || "C8Oforms";
    var formId = trimmed(id);
    var label = cleanName(name);
    if (!formId.length) {
      return refused("invalid", "missing_id", "id is the draft form id of the application (nocode-form-list, nocode-form-get).");
    }
    if (formId.indexOf("published_") === 0) {
      return refused("invalid", "published_id", "Pass the draft form id, without the published_ prefix: a version is made of the application as it is edited.");
    }
    if (!label.length) {
      return refused("invalid", "missing_name", "name is the name of the version the user sees in the version history of No Code Studio, for example \"Before the new menu\".");
    }
    if (label.length > MAX_NAME_LENGTH) {
      return refused("invalid", "name_too_long", "The name of a version has " + MAX_NAME_LENGTH + " characters at most (this one has " + label.length + "): give a shorter one.");
    }
    var draft = C8O.nocodeForms.get(formId, { project: project, token: opts.token });
    if (!draft || draft.fetched === false || draft.status === "auth_required" || draft.status === "unavailable") {
      var unread = draft || { status: "error" };
      delete unread.fetched;
      unread.created = false;
      return unread;
    }
    if (draft.c8o_view_type_drafts_form !== true && trimmed(draft.c8o_view_type_drafts_form) !== "true") {
      return refused("invalid", "not_a_draft", "This document is not a No Code application draft: pass the id nocode-form-list gives.");
    }
    var response = callC8oSequence(project, SEQUENCE, { id: formId, label: label });
    var failure = engineError(response);
    if (failure) {
      if (failure.indexOf(SEQUENCE) !== -1) {
        return refused("unavailable", "version_history_unavailable", "The C8Oforms of this server has no version history (C8Oforms 2.2 and later): " +
          "tell the user a named version cannot be made here, and do not try another way.");
      }
      return refused("error", "version_create_failed", "C8Oforms did not make the version: " + failure + ". Nothing was changed.");
    }
    var document = (response && (response.document || (response.doc && response.doc.document))) || {};
    var res = document.res || document;
    if (res.error) {
      var code = trimmed(res.error);
      if (code === "unauthorized") {
        return refused("refused", "not_an_editor", "Only the owner or an editor of the application makes a version of it: the authenticated user is neither.");
      }
      if (code === "not_found") {
        return refused("unavailable", "form_unavailable", "The application draft is missing or not accessible to the authenticated No Code user.");
      }
      return refused("error", "version_create_failed", "C8Oforms did not make the version (" + code + "). Nothing was changed.");
    }
    if (!isTrue(res.ok)) {
      return withLabels(refused("error", "version_create_failed", "C8Oforms gave no answer to the version. Nothing was changed: read the Version history of the application in No Code Studio before trying again."), ["versionHistory"]);
    }
    var entry = res.entry || {};
    var appName = trimmed(draft.name);
    return withLabels({
      status: "ok",
      created: true,
      id: formId,
      version: {
        id: trimmed(entry.id),
        name: trimmed(entry.label) || label,
        createdAt: entry.createdAt != null ? entry.createdAt : null,
        origin: trimmed(entry.origin) || "manual"
      },
      message: "Version \"" + (trimmed(entry.label) || label) + "\" of " + (appName.length ? appName : "the application") +
        " is in its version history (in the No Code Studio editor, a click on the name of the application, then Version history), where the user restores or downloads it. The application did not change."
    }, ["versionHistory"]);
  };
})();
