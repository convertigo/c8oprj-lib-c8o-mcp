/*
 * The workflow tools of a No Code Studio user (nocode-workflow-list, nocode-workflow-get, nocode-workflow-create,
 * nocode-workflow-update, nocode-workflow-form-create, nocode-workflow-publish): Tigo builds a workflow end to end as
 * the Workflow Studio of No Code Studio does (menu Workflows): from a template or a published form, its fields, steps,
 * roles and actions, the No Code Studio forms of its start and of its steps made by the form generator, then its
 * publication with its forms.
 *
 * They act as the user of the No Code token (a C8Oforms user), through the internal session of js/workflow_tools.js:
 * the engine gives that user the roles it gives on the Workflows page (lib_WorkflowEngine.rolesSequence, the symbols
 * lib_WorkflowEngine.designers and lib_WorkflowEngine.admins), and checks every right itself; the bridge
 * (lib_WorkflowEngine_c8oforms) creates and publishes the forms with the C8Oforms rights of that user. Nothing here
 * grants a role, reads or writes the workflow database, or names another user.
 * Requires js/workflow_tools.js.
 */

if (typeof C8O === "undefined") {
  var C8O = {};
}

C8O.nocodeWorkflowTools = C8O.nocodeWorkflowTools || {};

(function (api) {
  var tools = C8O.workflowTools.internal;
  var run = tools.run, refusal = tools.refusal, draftView = tools.draftView, validationOf = tools.validationOf;
  var requireKey = tools.requireKey, jsonArgument = tools.jsonArgument, badArgument = tools.badArgument;
  var failure = tools.failure, trimmed = tools.trimmed, isObject = tools.isObject, clone = tools.clone;
  var bool = tools.bool, integer = tools.integer, isTrue = tools.isTrue, loadedProjects = tools.loadedProjects;
  var BRIDGE = tools.BRIDGE_PROJECT, UI = tools.UI_PROJECT;
  var KINDS = { start: true, step: true, invite: true };
  var NEW_REQUEST = { fr: "Nouvelle demande", es: "Nueva solicitud", it: "Nuova richiesta", "zh-CN": "新申请" };

  // Without the engine or the bridge, the workflows of No Code Studio do not exist on this server: the user's
  // administrator loads them, Tigo cannot.
  function unavailable() {
    return failure("unavailable", "workflows_unavailable",
      "This server has no workflows: No Code Studio needs lib_WorkflowEngine, lib_WorkflowEngine_c8oforms and " +
      "lib_WorkflowEngine_ui_ngx for them (its menu Workflows shows when they are loaded). Tell the user to ask their " +
      "administrator to load them; nothing else can be done here.");
  }

  var OPTIONS = { nocode: true, missing: unavailable };

  // The engine runs the workflows, the bridge makes their forms, the application shows them to their users. Checked
  // before any session: a server without them answers the same to everyone.
  function librariesLoaded() {
    var loaded = loadedProjects();
    return !!(loaded[tools.ENGINE_PROJECT] && loaded[BRIDGE] && loaded[UI]);
  }

  // The answers of the engine and of js/workflow_tools.js name the tools of a developer: a No Code user has the
  // nocode-workflow-* ones, and asks their administrator for a role.
  var RENAMED = { "workflow-get": "nocode-workflow-get", "workflow-list": "nocode-workflow-list",
    "workflow-draft-create": "nocode-workflow-create", "workflow-draft-put": "nocode-workflow-update",
    "workflow-validate": "nocode-workflow-get", "workflow-publish": "nocode-workflow-publish" };
  function renamed(text) {
    return String(text).replace(/(^|[^-\w])(workflow-(?:get|list|draft-create|draft-put|validate|publish))(?![-\w])/g, function (all, before, name) {
      return before + RENAMED[name];
    });
  }
  function forNocode(out) {
    if (!isObject(out)) {
      return out;
    }
    if (isObject(out.error)) {
      if (out.error.message) { out.error.message = renamed(out.error.message); }
      if (out.error.hint) {
        out.error.hint = out.error.code === "FORBIDDEN" && out.actor && !out.actor.isDesigner
          ? "This No Code token acts as " + out.actor.user + ", who cannot design workflows (roles: " + (out.actor.roles.join(", ") || "none") + "): " +
            "the administrator of No Code Studio names the designers of workflows (WorkflowDesigner role). Tell the user to ask them; never work around it."
          : renamed(out.error.hint);
      }
    }
    if (typeof out.message === "string") { out.message = renamed(out.message); }
    return out;
  }

  function withBridge(body) {
    if (!librariesLoaded()) {
      return unavailable();
    }
    return forNocode(run(body, OPTIONS));
  }

  function language(args) {
    var lang = trimmed(args.language);
    return /^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(lang) ? lang : "en";
  }

  // The next calls, in the words of the nocode-workflow-* tools.
  // The forms the workflow still lacks: its start form, and the steps where a person acts (a state with actions, not
  // final, not a service step) with no form, page or component. null when the definition is not known.
  function missingForms(definition) {
    if (!isObject(definition)) {
      return null;
    }
    var missing = [];
    if (!(isObject(definition.startForm) && trimmed(definition.startForm.form).length)) {
      missing.push("start");
    }
    var states = isObject(definition.states) ? definition.states : {};
    Object.keys(states).forEach(function (key) {
      var state = states[key];
      var ui = isObject(state) && isObject(state.ui) ? state.ui : {};
      if (isObject(state) && !isTrue(state.final) && !isObject(state.service) && isObject(state.on) && Object.keys(state.on).length
          && !trimmed(ui.form).length && !trimmed(ui.page).length && !trimmed(ui.component).length) {
        missing.push(key);
      }
    });
    return missing;
  }

  function nextOf(draft) {
    var revision = draft && draft.draftRevision;
    var missing = missingForms(draft && draft.definition);
    var forms = missing === null
      ? "create the No Code Studio form of its start and of each step with nocode-workflow-form-create"
      : (missing.length
        ? "create the forms it still lacks with nocode-workflow-form-create (" + missing.map(function (key) { return key === "start" ? "kind start" : "stateKey " + key; }).join(", ") + ")"
        : "its start and its steps have their forms (forms)");
    return "Change the workflow with nocode-workflow-update (expectedRevision " + revision + "), " + forms +
      ", and publish it with nocode-workflow-publish only when the user asks.";
  }

  function readDraft(session, actor, key, expected) {
    var draft = session.call("workflowDraftGet", { workflowKey: key });
    if (!draft.ok) {
      return { refused: refusal(draft, actor, true) };
    }
    if (expected !== null && String(draft.result.draftRevision) !== String(expected)) {
      return { refused: refusal({ error: { code: "CONFLICT", message: "The workflow is at revision " + draft.result.draftRevision +
        " (saved by " + (draft.result.draftUpdatedBy || "someone") + "), not at the revision " + expected + " given",
        details: { draftRevision: draft.result.draftRevision } } }, actor, true) };
    }
    return { draft: draft.result };
  }

  // The No Code Studio forms of a workflow, as the card of the Workflow Studio checks them (workflow_forms_check).
  function formsOf(session, definition) {
    var checked = session.call("workflow_forms_check", { definition: definition }, BRIDGE);
    if (!checked.ok || !isObject(checked.result)) {
      return null;
    }
    return (Array.isArray(checked.result.forms) ? checked.result.forms : []).map(function (form) {
      var out = { form: form.form, name: form.name || null, kind: form.kind || null, state: form.state || null,
        published: isTrue(form.isPublished), changed: isTrue(form.changed) };
      var problems = (Array.isArray(form.issues) ? form.issues : []).map(function (issue) {
        return { code: issue.code, level: issue.level, message: issue.message };
      });
      if (problems.length) { out.issues = problems; }
      return out;
    });
  }

  // What the confirmation card of a held nocode-workflow-* write names (js/nocode_write_confirm.js): the title of the
  // workflow, the label of the step of a form, and for a publication its next version and the forms published with it.
  // Read as the user of the token, as the tool reads it; null when nothing can be read (the card then names the key).
  api.describe = function (sequence, args) {
    args = args || {};
    var key = trimmed(args.workflowKey);
    if (sequence === "tools_nocode_workflow_create" || !key.length || !librariesLoaded()) {
      return null;
    }
    var out = run(function (session) {
      var draft = session.call("workflowDraftGet", { workflowKey: key });
      if (!draft.ok || !isObject(draft.result)) {
        return { described: null };
      }
      var result = draft.result;
      var definition = isObject(result.definition) ? result.definition : {};
      var described = { title: trimmed(result.title) || trimmed(definition.title) || key };
      var stateKey = trimmed(args.stateKey);
      if (stateKey.length && isObject(definition.states) && isObject(definition.states[stateKey])) {
        described.stateLabel = trimmed(definition.states[stateKey].label) || stateKey;
      }
      if (sequence === "tools_nocode_workflow_publish") {
        var current = integer(result.publishedVersion);
        described.version = current && !isTrue(result.hasUnpublishedChanges) ? current : (current || 0) + 1;
        var status = session.call("workflow_forms_status", { definition: definition }, BRIDGE);
        if (status.ok && isObject(status.result) && Array.isArray(status.result.forms)) {
          described.forms = status.result.forms.filter(function (form) { return isTrue(form.changed) && isTrue(form.readable); })
            .map(function (form) { return trimmed(form.name) || trimmed(form.form); });
        }
      }
      return { described: described };
    }, OPTIONS);
    return isObject(out) && isObject(out.described) ? out.described : null;
  };

  // nocode-workflow-list: the workflows the user designs, and the templates for makers in their language.
  api.list = function (args) {
    return withBridge(function (session, actor) {
      var drafts = session.call("workflowDraftList", { includeArchived: "false", language: language(args) });
      if (!drafts.ok) {
        return refusal(drafts, actor, true);
      }
      return {
        status: "ok",
        actor: actor,
        workflows: (drafts.result.workflows || []).map(function (item) {
          return { workflowKey: item.workflowKey, title: item.title, description: item.description || null,
            publishedVersion: item.publishedVersion === undefined ? null : item.publishedVersion,
            hasUnpublishedChanges: isTrue(item.hasUnpublishedChanges), draftRevision: item.draftRevision };
        }),
        templates: (drafts.result.templates || []).filter(function (template) {
          return trimmed(template.audience).toLowerCase() !== "developers" && template.valid !== false && trimmed(template.valid) !== "false";
        }).map(function (template) {
          return { templateKey: template.templateKey, title: template.title, description: template.description || null,
            category: template.category || null, stateCount: template.stateCount };
        }),
        next: "nocode-workflow-create makes a workflow from a template (templateKey), from a published form (fromForm) or blank; nocode-workflow-get reads one."
      };
    });
  };

  // nocode-workflow-get: the draft to edit, its revision, its validation and the state of its No Code Studio forms.
  api.get = function (args) {
    return withBridge(function (session, actor) {
      var key = requireKey(args.workflowKey);
      var read = readDraft(session, actor, key, null);
      if (read.refused) {
        return read.refused;
      }
      var out = draftView(read.draft);
      out.status = "ok";
      out.actor = actor;
      out.forms = formsOf(session, read.draft.definition);
      out.next = nextOf(out);
      return out;
    });
  };

  // nocode-workflow-create: from a template, from a published form of No Code Studio (its fields, a circuit, the forms
  // of the steps made by the generator, the action Start a workflow added to the form), or blank.
  api.create = function (args) {
    return withBridge(function (session, actor) {
      var title = trimmed(args.title);
      if (!title.length) {
        throw badArgument("title is required: the name of the workflow, in the language of the user");
      }
      var templateKey = trimmed(args.templateKey);
      var fromForm = trimmed(args.fromForm);
      if (templateKey.length && fromForm.length) {
        throw badArgument("give templateKey or fromForm, not both");
      }
      var lang = language(args);
      var key;
      var warnings = [];
      if (fromForm.length) {
        var circuit = trimmed(args.circuit) || "approval";
        if (circuit !== "approval" && circuit !== "two-levels") {
          throw badArgument("circuit must be approval (one review) or two-levels (two reviews)");
        }
        var made = session.call("workflow_from_form", { form: /^published_/.test(fromForm) ? fromForm : "published_" + fromForm,
          title: title, circuit: circuit, language: lang, stepForms: "true", startAction: "true" }, BRIDGE);
        if (!made.ok) {
          return refusal(made, actor, true);
        }
        key = made.result.workflowKey;
        warnings = made.result.warnings || [];
      } else {
        var variables = { title: title, language: lang };
        if (trimmed(args.description).length) { variables.description = trimmed(args.description); }
        if (templateKey.length) { variables.templateKey = templateKey; }
        var created = session.call("workflowDraftCreate", variables);
        if (!created.ok) {
          return refusal(created, actor, true);
        }
        key = created.result.workflowKey;
      }
      var read = readDraft(session, actor, key, null);
      if (read.refused) {
        return read.refused;
      }
      var out = draftView(read.draft);
      out.status = "ok";
      out.actor = actor;
      out.created = true;
      if (warnings.length) { out.warnings = warnings; }
      out.forms = formsOf(session, read.draft.definition);
      out.next = nextOf(out);
      return out;
    });
  };

  // nocode-workflow-update: the whole definition, or a JSON merge patch of the draft, at the revision Tigo read.
  api.update = function (args) {
    if (!librariesLoaded()) {
      return unavailable();
    }
    var out = forNocode(C8O.workflowTools.draftPut(args, OPTIONS));
    if (out && out.status === "ok") {
      out.next = nextOf(out);
    }
    return out;
  };

  // The workflow with the form the generator made, as the Workflow Studio records it (withGeneratedForm): the start
  // form, the form of a step with the parameters that fill it, or the form of an invitation of a service step.
  function withGeneratedForm(definition, kind, stateKey, result, lang) {
    var d = clone(definition);
    var params = isObject(result.params) ? result.params : {};
    if (kind === "start") {
      d.startForm = isObject(d.startForm) ? d.startForm : { title: NEW_REQUEST[lang] || NEW_REQUEST[lang.split("-")[0]] || "New request", fields: [] };
      d.startForm.form = result.published;
      return d;
    }
    var state = isObject(d.states) ? d.states[stateKey] : null;
    if (!isObject(state)) {
      return null;
    }
    if (kind === "invite") {
      var service = isObject(state.service) ? state.service : { call: "", input: {} };
      service.input = isObject(service.input) ? service.input : {};
      service.input.form = result.published;
      if (!service.input.button && result.button) {
        service.input.button = result.button;
      }
      var names = Object.keys(params);
      if (names.length) {
        service.input.params = "={ " + names.map(function (name) { return name + ": data." + name; }).join(", ") + " }";
      }
      state.service = service;
      return d;
    }
    var ui = isObject(state.ui) ? state.ui : {};
    delete ui.page;
    delete ui.component;
    ui.form = result.published;
    if (Object.keys(params).length) {
      ui.params = params;
    } else {
      delete ui.params;
    }
    state.ui = ui;
    return d;
  }

  // nocode-workflow-form-create: the No Code Studio form of the start, of a step or of an invitation, made by the form
  // generator from the workflow (lib_WorkflowEngine_c8oforms.workflow_form_generate), then recorded in the workflow,
  // saved at the revision given.
  api.formCreate = function (args) {
    return withBridge(function (session, actor) {
      var key = requireKey(args.workflowKey);
      var expected = integer(args.expectedRevision);
      if (expected === null || expected < 1) {
        throw badArgument("expectedRevision is required: the draftRevision read with nocode-workflow-get or returned by the last change");
      }
      var kind = trimmed(args.kind).toLowerCase() || "step";
      if (!KINDS[kind]) {
        throw badArgument("kind must be start (the form that starts a request), step (the form of a step) or invite (the form an outside respondent fills)");
      }
      var stateKey = trimmed(args.stateKey);
      if (kind !== "start" && !stateKey.length) {
        throw badArgument("stateKey is required for a step or an invitation: the key of the state in definition.states");
      }
      var fields = jsonArgument("fields", args.fields);
      if (fields !== null && !Array.isArray(fields)) {
        throw badArgument("fields must be a list of field names of the workflow");
      }
      var read = readDraft(session, actor, key, expected);
      if (read.refused) {
        return read.refused;
      }
      var definition = read.draft.definition;
      if (kind !== "start" && !(isObject(definition.states) && isObject(definition.states[stateKey]))) {
        throw badArgument("the workflow has no state " + stateKey + ": its states are " + Object.keys(isObject(definition.states) ? definition.states : {}).join(", "));
      }
      var lang = language(args);
      var generated = session.call("workflow_form_generate", { definition: definition, kind: kind, stateKey: stateKey,
        fields: fields || [], language: lang }, BRIDGE);
      if (!generated.ok) {
        return refusal(generated, actor, true);
      }
      var result = generated.result || {};
      var next = withGeneratedForm(definition, kind, stateKey, result, lang);
      var saved = session.call("workflowDraftPut", { workflowKey: key, definition: next, expectedRevision: String(expected) });
      if (!saved.ok) {
        var refused = refusal(saved, actor, true);
        refused.form = { form: result.published, name: result.name || null, recorded: false };
        return refused;
      }
      return {
        status: "ok",
        actor: actor,
        workflowKey: key,
        kind: kind,
        stateKey: kind === "start" ? null : stateKey,
        form: { form: result.published, name: result.name || null, recorded: true },
        draftRevision: saved.result.draftRevision,
        validation: validationOf(saved.result.validation),
        next: "The form is published for the workflow and recorded in it. nocode-form-get reads it (its draft id is the form id without published_); change it with the nocode-form tools, keeping its workflow variables and its submit action. " + nextOf({ draftRevision: saved.result.draftRevision, definition: next })
      };
    });
  };

  // nocode-workflow-publish: the No Code Studio forms of the workflow changed since their publication, then the workflow
  // at the revision the user checked, as Publish of the Workflow Studio does. Only when the user asked (confirm).
  api.publish = function (args) {
    return withBridge(function (session, actor) {
      var key = requireKey(args.workflowKey);
      var expected = integer(args.expectedRevision);
      if (expected === null || expected < 1) {
        throw badArgument("expectedRevision is required: the draftRevision the user checked");
      }
      var read = readDraft(session, actor, key, expected);
      if (read.refused) {
        return read.refused;
      }
      var definition = read.draft.definition;
      var status = session.call("workflow_forms_status", { definition: definition }, BRIDGE);
      var toPublish = status.ok && isObject(status.result) && Array.isArray(status.result.forms)
        ? status.result.forms.filter(function (form) { return isTrue(form.changed) && isTrue(form.readable); }) : [];
      if (!bool(args.confirm, false)) {
        return {
          status: "confirmation_required",
          actor: actor,
          published: false,
          workflowKey: key,
          draftRevision: read.draft.draftRevision,
          publishedVersion: read.draft.publishedVersion === undefined ? null : read.draft.publishedVersion,
          hasUnpublishedChanges: isTrue(read.draft.hasUnpublishedChanges),
          validation: validationOf(read.draft.validation),
          formsToPublish: toPublish.map(function (form) { return { form: form.form, name: form.name || null }; }),
          message: "Nothing was published. Publish only when the user explicitly asked to publish this workflow: then call again with confirm true and the draftRevision they checked. Its No Code Studio forms changed since their publication are published with it; requests already running keep their version."
        };
      }
      var forms = [];
      if (toPublish.length) {
        var names = {};
        toPublish.forEach(function (form) { names[form.form] = form.name || form.form; });
        var published = session.call("workflow_forms_publish", { definition: definition, forms: toPublish.map(function (form) { return form.form; }) }, BRIDGE);
        if (published.ok && isObject(published.result) && Array.isArray(published.result.forms)) {
          forms = published.result.forms.map(function (form) {
            var item = { form: form.form, name: names[form.form] || null, published: isTrue(form.ok) };
            if (!item.published && form.error) { item.error = form.error; }
            return item;
          });
        } else {
          forms = toPublish.map(function (form) {
            return { form: form.form, name: form.name || null, published: false, error: published.error ? published.error.message : "not published" };
          });
        }
      }
      var variables = { workflowKey: key, expectedRevision: String(expected) };
      if (trimmed(args.notes).length) { variables.notes = trimmed(args.notes); }
      var done = session.call("workflowDraftPublish", variables);
      if (!done.ok) {
        var refused = refusal(done, actor, true);
        refused.published = false;
        refused.forms = forms;
        if (done.error.code === "VALIDATION" && isObject(done.error.details)) {
          refused.validation = validationOf(done.error.details);
          delete refused.error.details;
        }
        return refused;
      }
      var result = done.result;
      var out = {
        status: "ok",
        actor: actor,
        published: !isTrue(result.unchanged),
        unchanged: isTrue(result.unchanged),
        workflowKey: result.workflowKey,
        publishedVersion: result.publishedVersion,
        publishedAt: result.publishedAt || null,
        forms: forms,
        validation: validationOf(result.validation),
        next: "Requesters start it from New request in the menu Workflows of No Code Studio (or from its start form); the steps wait in the Inbox " +
          "of the users of the group of each role. Name these screens as No Code Studio shows them in the user's language: New request is " +
          "« Nouvelle demande » in French (es « Nueva solicitud », it « Nuova richiesta »), Inbox « À traiter » (es « Por tratar », it « Da gestire »); " +
          "write these words alone, never followed by their English name. Tell the user which No Code Studio group each role is: an administrator puts the right people in it (Settings, Group management). " +
          "Call the role initiator the requester in the user's language (« le demandeur » in French), never by its key, not even in parentheses."
      };
      if (forms.some(function (form) { return !form.published; })) {
        out.message = "The workflow is published, but some of its forms were not: see forms. Publish them with nocode-form-publish, or call again after fixing them.";
      }
      return out;
    });
  };
})(C8O.nocodeWorkflowTools);
