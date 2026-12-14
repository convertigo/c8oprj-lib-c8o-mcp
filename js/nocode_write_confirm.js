/*
 * Changes the No Code user confirms ("Confirmer avant de modifier" in the Tigo panel). While the user has it on, the MCP
 * router (js/mcp_endpoint_router.js) holds every No Code write of Tigo until the user answers a card of the conversation's
 * panel; reads, validate, preview capture and report-create are never held. Every provider of Tigo goes through the
 * router: Vibe, Codex and Claude alike. The choice is Tigo's only (owner's decision on the tester feedback 2026-12-14-2
 * M3): a write of an MCP client outside Tigo (who.external: its token is not a Tigo token of C8Oforms, client "tigo",
 * and the call names no Tigo conversation) goes on as if the switch were off; it was refused (cannot_ask), and the only
 * way out, turning the switch off, turned it off for Tigo too. A group created or filled still always waits for a card,
 * which only Tigo shows (js/nocode_groups.js).
 *
 * What it shares with lib_ConvertigoAssistant, in the store the server shares between projects (context.server):
 * - lib_ConvertigoAssistant.writeConfirm, a map of JSON strings: "user:<owner>" is {on, at}, the user's choice, which the
 *   Assistant writes when the user switches and at each message from the choice it keeps for the user;
 *   "grant:<conversation>" is {user, at}, the card's "allow all for this turn", which the Assistant drops at the next
 *   message and at the end of the turn.
 * - lib_ConvertigoAssistant.hostRequests, the requests of the conversations the preview capture uses too: one
 *   "write-confirm" request per held change, with what it changes (items). The panel takes it while it reads the turn
 *   (readResponse), shows the card and answers through lib_ConvertigoAssistant.AgentWriteConfirm (allowed, allowed_turn,
 *   refused), or closes it at the end of the turn (expired).
 *
 * A held call waits 40 s at most: Codex and code run by Vibe give up on an MCP call after about a minute. It then
 * answers awaiting_confirmation and the agent calls again with the same arguments, which finds the same request. A card
 * nobody answers within 5 minutes refuses the change. Switching off answers no card: an open card stays until the user
 * answers it or it expires, and only the next writes go through without one.
 */

if (typeof C8O === "undefined") {
  var C8O = {};
}

C8O.nocodeWriteConfirm = C8O.nocodeWriteConfirm || {};

(function (api) {
  var CONFIRM_KEY = "lib_ConvertigoAssistant.writeConfirm";
  var REQUESTS_KEY = "lib_ConvertigoAssistant.hostRequests";
  var WAIT_MS = 40000;
  var POLL_MS = 250;
  var EXPIRES_MS = 5 * 60000;
  // the grant of a turn the Assistant could not drop (a panel closed during the turn) ends anyway
  var GRANT_MS = 2 * 3600000;
  // requests kept for a conversation after their end, as the preview capture keeps them
  var KEEP_MS = 10 * 60000;
  var MAX_ITEMS = 30;

  // The sequences of the writes, by tool name.
  api.WRITE_TOOLS = {
    tools_nocode_form_create: "nocode-form-create",
    tools_nocode_form_edit: "nocode-form-edit",
    tools_nocode_form_update: "nocode-form-update",
    tools_nocode_form_publish: "nocode-form-publish",
    tools_nocode_app_create: "nocode-app-create",
    tools_nocode_baserow_schema_apply: "nocode-baserow-schema-apply",
    tools_nocode_baserow_rows_delete: "nocode-baserow-rows-delete",
    tools_nocode_baserow_rows_create: "nocode-baserow-rows-create",
    tools_nocode_baserow_rows_update: "nocode-baserow-rows-update",
    tools_nocode_form_pwa_update: "nocode-form-pwa-update",
    tools_nocode_workflow_create: "nocode-workflow-create",
    tools_nocode_workflow_update: "nocode-workflow-update",
    tools_nocode_workflow_form_create: "nocode-workflow-form-create",
    tools_nocode_workflow_publish: "nocode-workflow-publish",
    tools_nocode_group_create: "nocode-group-create",
    tools_nocode_group_member_add: "nocode-group-member-add"
  };
  // A group of No Code Studio and its members (js/nocode_groups.js, usage feedback M52): every create or add waits for
  // the user's answer on a card, whether the user's choice is on or off, and "allow all for this turn" does not pass it.
  // The call is planned before the card (host.groupPlan): a refusal, or nothing to change, is answered at once.
  api.ALWAYS_CONFIRM = {
    tools_nocode_group_create: true,
    tools_nocode_group_member_add: true
  };
  // Never part of what a call changes: the credential, the reveal hint, what the router adds.
  var IGNORED_ARGUMENTS = { token: true, reveal: true, confirmId: true, conversationId: true, browserDebugPort: true, _showExperimental: true, __nolog: true, _nextCursor: true, _progressToken: true, _meta: true };

  function trimmed(value) {
    return value == null ? "" : String(value).trim();
  }

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function conversationIdOf(value) {
    var id = trimmed(value);
    return /^[A-Za-z0-9._-]{1,128}$/.test(id) ? id : "";
  }

  // A JSON text the agent passed for an object or an array (operations, spec, schema, patch, reduced) is that value.
  function parsed(value) {
    if (typeof value === "string") {
      var text = value.trim();
      if (text.charAt(0) === "{" || text.charAt(0) === "[") {
        try {
          return JSON.parse(text);
        } catch (_notJson) {}
      }
    }
    return value;
  }

  function list(value) {
    value = parsed(value);
    return value == null ? [] : (Array.isArray(value) ? value : [value]);
  }

  function truthy(value) {
    return value === true || /^(true|1|yes)$/i.test(trimmed(value));
  }

  // The owner of the conversations, as the Assistant names it: C8Oforms signs an OAuth user in as
  // "provider:subject:email", and the conversations, the panel and the choice go by the email.
  api.owner = function (user) {
    var text = trimmed(user);
    var parts = text.split(":");
    var last = parts[parts.length - 1];
    return parts.length > 2 && last.indexOf("@") > 0 ? last : text;
  };

  // Waiting for a running write (js/nocode_form_write_job.js) writes nothing itself: the write was confirmed when sent.
  // An argument absent, empty, "null", [] or {} asks for nothing; the id of the write is the one the tool takes.
  var WAIT_IDS = {
    tools_nocode_form_edit: { id: "editId", inputs: ["operations", "operation"] },
    tools_nocode_form_update: { id: "updateId", inputs: ["patch"] },
    tools_nocode_form_create: { id: "createId", inputs: ["reduced"] },
    tools_nocode_app_create: { id: "createId", inputs: ["spec"] },
    tools_nocode_baserow_schema_apply: { id: "applyId", inputs: ["schema"] },
    // a publishId only waits: the tool starts no publication with it
    tools_nocode_form_publish: { id: "publishId", inputs: [] },
    // a pwaId only waits: the tool starts no update with it
    tools_nocode_form_pwa_update: { id: "pwaId", inputs: [] }
  };

  function asksNothing(value) {
    if (value == null) {
      return true;
    }
    if (typeof value === "object") {
      return Array.isArray(value) ? !value.length : !Object.keys(value).length;
    }
    var text = trimmed(value);
    return text === "" || text === "null" || text === "[]" || text === "{}";
  }

  function waitsForWrite(sequence, args) {
    var wait = WAIT_IDS[String(sequence)];
    if (!wait) {
      return false;
    }
    var jobId = trimmed(args[wait.id]);
    if (!jobId.length || jobId === "null" || jobId === "undefined") {
      return false;
    }
    return wait.inputs.every(function (name) { return asksNothing(args[name]); });
  }

  // Whether the call writes: schema-apply in plan mode, an app in plan mode, a publication without confirm and a call that
  // waits for a running write do not.
  api.holds = function (sequence, args) {
    if (!hasOwn(api.WRITE_TOOLS, String(sequence))) {
      return false;
    }
    args = args || {};
    if (waitsForWrite(sequence, args)) {
      return false;
    }
    if (sequence === "tools_nocode_baserow_schema_apply" || sequence === "tools_nocode_baserow_rows_delete") {
      return trimmed(args.mode).toLowerCase() === "apply";
    }
    // rows written: apply is their default, plan writes nothing
    if (sequence === "tools_nocode_baserow_rows_create" || sequence === "tools_nocode_baserow_rows_update") {
      return trimmed(args.mode).toLowerCase() !== "plan";
    }
    if (sequence === "tools_nocode_app_create") {
      var spec = parsed(args.spec);
      return !(spec && typeof spec === "object" && trimmed(spec.mode).toLowerCase() === "plan");
    }
    if (sequence === "tools_nocode_form_publish" || sequence === "tools_nocode_workflow_publish") {
      return truthy(args.confirm);
    }
    return true;
  };

  function canonical(value) {
    value = parsed(value);
    if (Array.isArray(value)) {
      return "[" + value.map(canonical).join(",") + "]";
    }
    if (value && typeof value === "object") {
      return "{" + Object.keys(value).sort().map(function (key) {
        return JSON.stringify(key) + ":" + canonical(value[key]);
      }).join(",") + "}";
    }
    return JSON.stringify(value == null ? null : value);
  }

  // The same change called again gives the same text, whatever the order of its keys or a JSON text for an object.
  api.fingerprint = function (sequence, args) {
    var kept = {};
    Object.keys(args || {}).forEach(function (key) {
      if (!IGNORED_ARGUMENTS[key] && args[key] != null && trimmed(args[key]) !== "") {
        kept[key] = args[key];
      }
    });
    var text = String(sequence) + ":" + canonical(kept);
    var hash = 5381;
    for (var i = 0; i < text.length; i++) {
      hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
    }
    return hash.toString(16) + ":" + text.length;
  };

  // ---- What the change does, for the card ----------------------------------------------------------------------
  // Items name what the user knows: a field by its name (and its label), a page by its name, a flow by its name. The
  // panel words them in the user's language.

  function plain(text, max) {
    var value = trimmed(text).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    return value.length > max ? value.substring(0, max - 1) + "…" : value;
  }

  function fieldOf(form, op) {
    var id = trimmed(op.fieldId || op.componentId || op.id);
    var name = trimmed(op.fieldName || op.componentName || op.name);
    var fields = list(form && form.formulaire);
    for (var i = 0; i < fields.length; i++) {
      var field = fields[i] || {};
      if ((id.length && trimmed(field.id) === id) || (name.length && trimmed(field.name) === name)) {
        return field;
      }
    }
    return null;
  }

  function pageName(form, op) {
    var tech = trimmed(op.pageTechName);
    var name = trimmed(op.pageName);
    var pages = list(form && form.pages);
    for (var i = 0; i < pages.length; i++) {
      var page = pages[i] || {};
      if ((tech.length && trimmed(page.pageTechName) === tech) || (name.length && trimmed(page.name) === name)) {
        return trimmed(page.name) || trimmed(page.pageTechName);
      }
    }
    return name || tech;
  }

  function flowName(form, id) {
    var flows = list(form && form.flows);
    for (var i = 0; i < flows.length; i++) {
      var flow = flows[i] || {};
      if (trimmed(flow.id) === trimmed(id) || trimmed(flow.name) === trimmed(id)) {
        return trimmed(flow.name) || trimmed(flow.id);
      }
    }
    return trimmed(id);
  }

  function changedKeys(patch) {
    var keys = [];
    var walk = function (value, prefix) {
      if (value && typeof value === "object" && !Array.isArray(value) && prefix.split(".").length < 3) {
        Object.keys(value).forEach(function (key) { walk(value[key], prefix.length ? prefix + "." + key : key); });
      } else if (prefix.length && keys.length < 6) {
        keys.push(prefix);
      }
    };
    walk(parsed(patch) || {}, "");
    return keys;
  }

  var ACTION_ALIASES = {
    add_component: "add_field", add_element: "add_field",
    update_component: "update_field", update_element: "update_field",
    remove_component: "remove_field", remove_element: "remove_field", delete_component: "remove_field",
    delete_element: "remove_field", delete_field: "remove_field",
    move_component: "move_field", move_element: "move_field",
    delete_page: "remove_page", delete_flow: "remove_flow", delete_flow_element: "remove_flow_element",
    set_media: "set_root"
  };

  function operationItems(op, form, items) {
    op = op || {};
    if (!op.action && !op.op && !op.type) {
      if (op.operation && typeof op.operation === "object") {
        return operationItems(op.operation, form, items);
      }
      if (op.operations != null) {
        list(op.operations).forEach(function (nested) { operationItems(nested, form, items); });
        return;
      }
    }
    var action = trimmed(op.action || op.op || op.type).toLowerCase();
    action = ACTION_ALIASES[action] || action;
    var item = { action: action };
    if (/_field$/.test(action)) {
      var field = action === "add_field" ? (parsed(op.fieldObject) || {}) : (fieldOf(form, op) || {});
      item.target = trimmed(field.name) || trimmed(op.fieldName || op.fieldId);
      var label = plain(field.label || (field.config && field.config.label) || field.title || "", 60);
      if (label.length && label !== item.target) {
        item.label = label;
      }
      if (trimmed(field.type).length) {
        item.kind = trimmed(field.type);
      }
      if (action === "add_field" || action === "move_field") {
        var parent = trimmed(op.parentFieldId).length ? fieldOf(form, { fieldId: op.parentFieldId }) : null;
        item.page = parent ? trimmed(parent.name) : pageName(form, op);
      }
      if (action === "update_field") {
        item.keys = changedKeys(op.patch);
      }
    } else if (/_page$/.test(action)) {
      item.target = action === "add_page" ? trimmed(op.name) : pageName(form, op);
      if (action === "update_page") {
        item.keys = changedKeys(op.patch);
      }
    } else if (action === "add_flow" || action === "update_flow" || action === "remove_flow") {
      item.target = action === "add_flow" ? (trimmed(op.name) || trimmed(op.flowId)) : flowName(form, op.flowId || op.flowName || op.name);
    } else if (/_flow_element$/.test(action)) {
      item.flow = flowName(form, op.flowId || op.flowName || op.toFlowId || op.fromFlowId);
      var element = parsed(op.element) || {};
      if (trimmed(element.type).length) {
        item.kind = trimmed(element.type);
      }
    }
    if (items.length < MAX_ITEMS) {
      items.push(item);
    } else if (items.length === MAX_ITEMS) {
      items.push({ action: "more" });
    }
  }

  function countFields(fields) {
    var count = 0;
    list(fields).forEach(function (field) {
      count++;
      if (field && typeof field === "object") {
        count += countFields(field.fields) + countFields(field.children);
      }
    });
    return count;
  }

  // The top-level parts of a workflow definition a call changes (its fields, states, roles...), six at most.
  function workflowParts(args) {
    if (args.patch == null && args.definition != null) {
      return ["definition"];
    }
    var patch = parsed(args.patch);
    return patch && typeof patch === "object" && !Array.isArray(patch) ? Object.keys(patch).slice(0, 6) : [];
  }

  // A workflow of the Workflow Studio of No Code Studio (nocode-workflow-*), named by its title. workflow: what
  // js/nocode_workflow_tools.js read for the card ({title, stateLabel, version, forms}), {} when nothing could be read;
  // form: the published form a workflow is created from.
  function workflowItems(sequence, args, form, workflow, summary) {
    var title = trimmed(workflow.title) || trimmed(args.title) || trimmed(args.workflowKey);
    summary.formName = title;
    var items = summary.items;
    if (sequence === "tools_nocode_workflow_create") {
      var fromForm = trimmed(args.fromForm);
      var created = { action: "create_workflow", target: title };
      if (fromForm.length) {
        created.detail = "form";
        created.name = trimmed(form && form.name) || fromForm.replace(/^published_/, "");
      } else if (trimmed(args.templateKey).length) {
        created.detail = "template";
      }
      items.push(created);
    } else if (sequence === "tools_nocode_workflow_update") {
      items.push({ action: "update_workflow", target: title, keys: workflowParts(args) });
    } else if (sequence === "tools_nocode_workflow_form_create") {
      var kind = trimmed(args.kind).toLowerCase();
      var made = { action: "create_workflow_" + (kind === "step" || kind === "invite" ? kind : "start") + "_form", target: title };
      if (kind === "step" || kind === "invite") {
        made.name = trimmed(workflow.stateLabel) || trimmed(args.stateKey);
      }
      items.push(made);
    } else if (sequence === "tools_nocode_workflow_publish") {
      var published = { action: "publish_workflow", target: title };
      if (Number(workflow.version) > 0) {
        published.version = Number(workflow.version);
      }
      if (Array.isArray(workflow.forms)) {
        published.forms = workflow.forms.length;
        published.names = workflow.forms.slice(0, 5);
      }
      items.push(published);
    }
  }

  // {formId, formName, items}. form: the saved form the call changes (edit, update, publish), or the one a workflow is
  // created from, null otherwise; workflow: what the card of a nocode-workflow-* write names (host.getWorkflow).
  api.summary = function (sequence, args, form, workflow) {
    args = args || {};
    var items = [];
    var summary = { formId: trimmed(args.id), formName: trimmed(form && form.name), items: items };
    if (sequence === "tools_nocode_form_edit") {
      var operations = list(args.operations);
      if (!operations.length && args.operation != null) {
        operations = list(args.operation);
      }
      operations.forEach(function (op) { operationItems(parsed(op), form, items); });
    } else if (sequence === "tools_nocode_form_update") {
      items.push({ action: "update_form", keys: changedKeys(args.patch) });
    } else if (sequence === "tools_nocode_form_publish") {
      items.push({ action: "publish", target: summary.formName || summary.formId, access: trimmed(args.access) });
    } else if (sequence === "tools_nocode_form_create") {
      var reduced = parsed(args.reduced) || {};
      summary.formName = trimmed(reduced.name);
      items.push({ action: "create_form", target: summary.formName, pages: list(reduced.pages).length, fields: list(reduced.pages).reduce(function (n, page) { return n + countFields(page && page.fields); }, 0) });
    } else if (sequence === "tools_nocode_app_create") {
      var spec = parsed(args.spec) || {};
      summary.formName = trimmed(spec.name);
      items.push({ action: "create_app", target: summary.formName, tables: list(spec.entities).map(function (entity) { return trimmed(entity && (entity.plural || entity.name || entity.table)); }).filter(function (name) { return name.length; }).slice(0, 10) });
    } else if (sequence === "tools_nocode_baserow_schema_apply") {
      var schema = parsed(args.schema) || {};
      var base = schema.base && typeof schema.base === "object" ? schema.base.name : schema.base;
      summary.formName = trimmed(schema.baseName || base || schema.databaseName);
      items.push({ action: "apply_schema", target: summary.formName, tables: list(schema.tables).map(function (table) { return trimmed(table && (table.name || table.tableName)); }).filter(function (name) { return name.length; }).slice(0, 10) });
    } else if (sequence === "tools_nocode_baserow_rows_delete") {
      // the table, and how many rows in detail: the ids given, the count of the plan, or "all" (the panel words it)
      var table = parsed(args.table);
      var target = trimmed(table && typeof table === "object" ? (table.path || table.id) : table);
      var rows = list(args.ids).length || Number(trimmed(args.expectedCount)) || 0;
      summary.formName = target;
      items.push({ action: "delete_rows", target: target, detail: rows ? String(rows) : (truthy(args.all) ? "all" : "") });
    } else if (sequence === "tools_nocode_baserow_rows_create" || sequence === "tools_nocode_baserow_rows_update") {
      // the table and how many rows (the panel words them as for a deletion)
      var writtenTable = parsed(args.table);
      var writtenTarget = trimmed(writtenTable && typeof writtenTable === "object" ? (writtenTable.path || writtenTable.id) : writtenTable);
      summary.formName = writtenTarget;
      items.push({ action: sequence === "tools_nocode_baserow_rows_create" ? "create_rows" : "update_rows", target: writtenTarget, detail: String(list(args.rows).length || "") });
    } else if (sequence === "tools_nocode_form_pwa_update") {
      // the settings of the installed application that change
      items.push({ action: "update_pwa", target: summary.formName || trimmed(args.id), detail: ["name", "shortName", "themeColor", "backgroundColor", "icon", "iconColor"].filter(function (key) { return trimmed(args[key]).length; }).join(", ") });
    } else if (/^tools_nocode_workflow_/.test(sequence)) {
      workflowItems(sequence, args, form, workflow || {}, summary);
    }
    if (!items.length) {
      items.push({ action: "change" });
    }
    return summary;
  };

  // ---- The store --------------------------------------------------------------------------------------------------

  function readJson(map, key) {
    var json = map == null ? null : map.get(key);
    if (json == null) {
      return null;
    }
    try {
      return JSON.parse(String(json));
    } catch (_unreadable) {
      return null;
    }
  }

  // The user's choice: off unless the Assistant wrote it on.
  api.isOn = function (store, user) {
    var choice = readJson(store.get(CONFIRM_KEY), "user:" + api.owner(user).toLowerCase());
    return !!choice && choice.on === true;
  };

  function granted(store, conversationId, user, now) {
    var grant = readJson(store.get(CONFIRM_KEY), "grant:" + conversationId);
    return !!grant && trimmed(grant.user).toLowerCase() === user.toLowerCase() && now - Number(grant.at || 0) < GRANT_MS;
  }

  function requestsOf(store, conversationId, host) {
    if (store.get(REQUESTS_KEY) == null) {
      // context.server has no putIfAbsent: only the first request of the engine creates the map of the conversations
      store.set(REQUESTS_KEY, host.newMap());
    }
    var conversations = store.get(REQUESTS_KEY);
    conversations.putIfAbsent(conversationId, host.newMap());
    return conversations.get(conversationId);
  }

  function keysOf(map) {
    var ids = [];
    var keys = map.keySet().toArray();
    for (var i = 0; i < keys.length; i++) {
      ids.push(String(keys[i]));
    }
    return ids;
  }

  // compare-and-set on the JSON string: the panel may have answered meanwhile
  function update(map, id, before, changes) {
    var next = JSON.parse(JSON.stringify(before));
    Object.keys(changes).forEach(function (key) { next[key] = changes[key]; });
    return map.replace(id, JSON.stringify(before), JSON.stringify(next)) ? next : null;
  }

  function sweep(map, now) {
    keysOf(map).forEach(function (id) {
      var request = readJson(map, id);
      if (!request || now - Number(request.createdAt || 0) > KEEP_MS) {
        map.remove(id);
      }
    });
  }

  var OPEN = { pending: true, taken: true };
  var ANSWERED = { allowed: true, allowed_turn: true, refused: true, expired: true };

  // The request of this change, open or answered and not used yet; a card of the same target and tool that nobody waits
  // for any more (the agent changed the call) is closed: the new one replaces it. The target is the form (No Code) or
  // the project (the Studio, js/studio_write_confirm.js).
  function requestFor(map, user, sequence, fingerprint, targetKey, now) {
    var found = null;
    keysOf(map).forEach(function (id) {
      var request = readJson(map, id);
      if (!request || request.kind !== "write-confirm" || trimmed(request.user).toLowerCase() !== user.toLowerCase()) {
        return;
      }
      if (request.fingerprint === fingerprint && (OPEN[request.status] || ANSWERED[request.status])) {
        found = found || request;
      } else if (OPEN[request.status] && request.sequence === sequence
          && trimmed(request.targetKey != null ? request.targetKey : request.formId) === trimmed(targetKey)
          && now >= Number(request.waitUntil || 0)) {
        update(map, id, request, { status: "expired", reason: "replaced" });
      }
    });
    return found;
  }

  // ---- The answers ------------------------------------------------------------------------------------------------

  function refused(tool, reason) {
    var messages = {
      user: "The user refused this change on the confirmation card of the Tigo panel: nothing was saved. Do not retry it, nor a variant of it. Ask the user in one sentence what they want instead.",
      no_answer: "The user did not answer the confirmation card within 5 minutes: nothing was saved. Do not retry the change: tell the user in one sentence what you wanted to change and ask whether to do it.",
      turn_end: "The turn ended before the user answered the confirmation card: nothing was saved.",
      replaced: "A later call replaced this change on the confirmation card: nothing was saved by this call.",
      cannot_ask: "The user asked to confirm every change, and this session cannot show them the confirmation card: nothing was saved. Tell the user, and that turning off \"Confirmer avant de modifier\" in the Tigo panel lets you make the change."
    };
    return { status: "refused", saved: false, reason: reason, tool: tool, message: messages[reason] || messages.no_answer };
  }

  // An agent that stopped calling after a few waits ended its turn saying the card still waited, while the end of the
  // turn had closed it (usage tests 31/10): the answer gives the time the card stays open and what ending the turn does.
  function awaiting(tool, request, now) {
    var left = Math.max(0, Math.ceil((Number(request.expiresAt || 0) - now) / 1000));
    return {
      status: "awaiting_confirmation",
      saved: false,
      tool: tool,
      requestId: request.id,
      secondsLeft: left,
      message: "The change waits for the user's answer on the confirmation card of the Tigo panel, open " + left +
        " s more. Call " + tool + " again with exactly the same arguments to keep waiting, and change nothing else" +
        " meanwhile. Do not end your turn while the card is open: the end of the turn closes it and nothing is saved."
    };
  }

  // The wait of one held change, for the No Code writes here and the Studio writes (js/studio_write_confirm.js).
  // change: {sequence, tool, user, conversationId, fingerprint, targetKey, on() (the user's choice), describe() (what the
  // card shows: fields merged into the request), refused(reason), awaiting(request, now), stop() (optional: a reason to
  // refuse at once, checked again while the call waits, or ""), keepRefused (optional: a refused change stays refused
  // until the end of the turn, so the same call again gets "user_again" without a new card)}. null: the call goes on;
  // otherwise the agent's answer.
  api.hold = function (change, host) {
    var user = trimmed(change.user);
    var store = host.server();
    var conversationId = conversationIdOf(change.conversationId);
    var now = host.now();
    var stopped = typeof change.stop === "function" ? change.stop() : "";
    var conversations = store.get(REQUESTS_KEY);
    var map = conversationId.length && conversations != null ? conversations.get(conversationId) : null;
    var request = map != null ? requestFor(map, user, change.sequence, change.fingerprint, change.targetKey, now) : null;
    if (stopped) {
      if (request && map != null) {
        update(map, request.id, request, { status: "expired", reason: stopped });
      }
      return change.refused(stopped);
    }
    if (!request) {
      // An open card is answered even after the user switched off; without one, the choice decides.
      if (!change.on()) {
        return null;
      }
      if (!conversationId.length) {
        return change.refused("cannot_ask");
      }
      if (change.ignoreGrant !== true && granted(store, conversationId, user, now)) {
        return null;
      }
      var described = change.describe() || {};
      map = requestsOf(store, conversationId, host);
      sweep(map, now);
      request = {
        id: "wc-" + host.uuid(),
        kind: "write-confirm",
        conversationId: conversationId,
        user: user,
        sequence: change.sequence,
        tool: change.tool
      };
      Object.keys(described).forEach(function (key) {
        request[key] = described[key];
      });
      request.targetKey = trimmed(change.targetKey);
      request.fingerprint = change.fingerprint;
      request.createdAt = now;
      request.expiresAt = now + EXPIRES_MS;
      request.waitUntil = now + WAIT_MS;
      request.status = "pending";
      request.takenAt = 0;
      request.decidedAt = 0;
      map.put(request.id, JSON.stringify(request));
    } else if (OPEN[request.status]) {
      request = update(map, request.id, request, { waitUntil: now + WAIT_MS }) || readJson(map, request.id) || request;
    }
    var until = now + WAIT_MS;
    while (true) {
      now = host.now();
      var raw = map.get(request.id);
      var current = readJson(map, request.id);
      if (!current) {
        return change.refused("no_answer");
      }
      if (current.status === "allowed" || current.status === "allowed_turn") {
        // used once: two calls of the same change would otherwise both go on
        if (map.remove(current.id, raw)) {
          return null;
        }
        continue;
      }
      if (current.status === "refused" && change.keepRefused === true) {
        // An agent that called the refused change again opened a new card each time (Studio_8.4_tigo, 14/11): the
        // refusal answers the same call until the end of the turn drops it.
        if (current.delivered === true) {
          return change.refused("user_again");
        }
        update(map, current.id, current, { delivered: true });
        return change.refused("user");
      }
      if (current.status === "refused" || current.status === "expired") {
        map.remove(current.id);
        return change.refused(current.status === "refused" ? "user"
          : (current.reason === "turn_end" || current.reason === "replaced" || current.reason === "read_only" ? current.reason : "no_answer"));
      }
      if (now > Number(current.expiresAt || 0)) {
        if (update(map, current.id, current, { status: "expired", reason: "no_answer" })) {
          map.remove(current.id);
          return change.refused("no_answer");
        }
        continue;
      }
      if (now >= until) {
        return change.awaiting(current, now);
      }
      host.sleep(POLL_MS);
      stopped = typeof change.stop === "function" ? change.stop() : "";
      if (stopped && update(map, current.id, current, { status: "expired", reason: stopped })) {
        map.remove(current.id);
        return change.refused(stopped);
      }
    }
  };

  // A group of No Code Studio: planned first (what is refused or already done is answered at once, without a card), then
  // always on a card; allowed, it leaves the pass the tool writes with (js/nocode_groups.js grantPass, consumePass).
  function runAlwaysConfirmed(sequence, args, who, host) {
    var tool = api.WRITE_TOOLS[sequence];
    var user = api.owner(who && who.user);
    var planned = typeof host.groupPlan === "function" ? host.groupPlan(sequence, args) : null;
    if (!planned || (!planned.answer && !planned.plan)) {
      return { status: "refused", saved: false, reason: "confirm_unavailable", tool: tool, message: "The confirmation of this change could not be asked: nothing was saved. Tell the user in one sentence." };
    }
    if (planned.answer) {
      return planned.answer;
    }
    var plan = planned.plan;
    var answer = api.hold({
      sequence: sequence,
      tool: tool,
      user: user,
      conversationId: who && who.conversationId,
      fingerprint: api.fingerprint(sequence, args),
      targetKey: plan.group,
      ignoreGrant: true,
      on: function () {
        return true;
      },
      describe: function () {
        return plan.card;
      },
      refused: function (reason) {
        return reason === "cannot_ask" && typeof host.groupCannotAsk === "function" ? host.groupCannotAsk(tool) : refused(tool, reason);
      },
      awaiting: function (request, now) {
        return awaiting(tool, request, now);
      }
    }, host);
    if (answer === null) {
      host.grantPass(plan.passKey);
    }
    return answer;
  }

  // M3: a call of an MCP client outside Tigo: the router says its token is no Tigo token (who.external true) and it names no
  // Tigo conversation. A call that names one is Tigo's (its card is shown there), whatever its token.
  api.external = function (who) {
    return !!who && who.external === true && !conversationIdOf(who.conversationId).length;
  };

  // null: the call goes on. Otherwise what the agent gets instead of the tool's answer.
  // who: {user (the authenticated No Code user), conversationId (X-Convertigo-Conversation-Id), external (true: the token
  // is no Tigo token of C8Oforms)}.
  // host: server() -> {get, set}, newMap(), getForm(id, project) -> the saved form or null, now(), sleep(ms), uuid();
  // for a group: groupPlan(sequence, args), grantPass(key), groupCannotAsk(tool).
  api.run = function (sequence, args, who, host) {
    args = args || {};
    if (api.ALWAYS_CONFIRM[sequence] === true) {
      return runAlwaysConfirmed(sequence, args, who, host);
    }
    if (!api.holds(sequence, args)) {
      return null;
    }
    var user = api.owner(who && who.user);
    if (!user.length) {
      return null;
    }
    // M3: the choice of the user holds the writes of Tigo only
    if (api.external(who)) {
      return null;
    }
    var tool = api.WRITE_TOOLS[sequence];
    var store = host.server();
    return api.hold({
      sequence: sequence,
      tool: tool,
      user: user,
      conversationId: who && who.conversationId,
      fingerprint: api.fingerprint(sequence, args),
      targetKey: trimmed(args.id) || trimmed(args.workflowKey),
      on: function () {
        return api.isOn(store, user);
      },
      describe: function () {
        var workflow = null;
        var form = null;
        if (/^tools_nocode_workflow_/.test(sequence)) {
          workflow = typeof host.getWorkflow === "function" ? host.getWorkflow(sequence, args) : null;
          form = trimmed(args.fromForm).length ? host.getForm(trimmed(args.fromForm).replace(/^published_/, ""), "C8Oforms") : null;
        } else if (trimmed(args.id).length && sequence !== "tools_nocode_form_create") {
          form = host.getForm(trimmed(args.id), trimmed(args.project) || "C8Oforms");
        }
        var summary = api.summary(sequence, args, form, workflow);
        return { formId: summary.formId, formName: summary.formName, items: summary.items };
      },
      refused: function (reason) {
        return refused(tool, reason);
      },
      awaiting: function (request, now) {
        return awaiting(tool, request, now);
      }
    }, host);
  };

  // The waits of a held call, for the Studio module (it words its own answers).
  api.WAIT_MS = WAIT_MS;
  api.EXPIRES_MS = EXPIRES_MS;
  api.canonical = canonical;
  api.parsed = parsed;
  api.truthy = truthy;

  // The host of the engine: the shared store and the saved form, read with the user's No Code token.
  api.javaHost = function () {
    return {
      server: function () {
        return context.server;
      },
      newMap: function () {
        return new java.util.concurrent.ConcurrentHashMap();
      },
      getForm: function (id, project) {
        try {
          if (typeof C8O.nocodeForms === "undefined" || typeof C8O.nocodeForms.get !== "function") {
            include("js/nocode_forms.js");
          }
          var read = C8O.nocodeForms.get(id, { project: project });
          var form = read && read.res ? read.res : read;
          return form && form.fetched !== false && form._id ? form : null;
        } catch (_unreadable) {
          return null;
        }
      },
      // What the card of a nocode-workflow-* write names, read as the user of the token of this call
      // (js/nocode_workflow_tools.js): null when it cannot be read.
      getWorkflow: function (sequence, args) {
        try {
          if (typeof C8O.workflowTools === "undefined" || !C8O.workflowTools.internal) {
            include("js/workflow_tools.js");
          }
          if (typeof C8O.nocodeWorkflowTools === "undefined" || typeof C8O.nocodeWorkflowTools.describe !== "function") {
            include("js/nocode_workflow_tools.js");
          }
          return C8O.nocodeWorkflowTools.describe(sequence, args);
        } catch (_unreadable) {
          return null;
        }
      },
      now: function () {
        return Number(java.lang.System.currentTimeMillis());
      },
      sleep: function (ms) {
        java.lang.Thread.sleep(ms);
      },
      uuid: function () {
        return String(java.util.UUID.randomUUID());
      },
      // A group of No Code Studio (js/nocode_groups.js), read as the user of the token of this call.
      groupPlan: function (sequence, args) {
        if (typeof C8O.nocodeGroups === "undefined" || typeof C8O.nocodeGroups.plan !== "function") {
          include("js/nocode_groups.js");
        }
        var project = trimmed(args && args.project) || "C8Oforms";
        return C8O.nocodeGroups.plan(sequence, args, { project: project, token: trimmed(args && args.token) });
      },
      grantPass: function (key) {
        C8O.nocodeGroups.grantPass(context.server, key, Number(java.lang.System.currentTimeMillis()), function () {
          return new java.util.concurrent.ConcurrentHashMap();
        });
      },
      groupCannotAsk: function (tool) {
        if (typeof C8O.nocodeGroups === "undefined" || typeof C8O.nocodeGroups.cannotAsk !== "function") {
          include("js/nocode_groups.js");
        }
        return C8O.nocodeGroups.cannotAsk(tool, C8O.nocodeGroups.javaHost());
      }
    };
  };
})(C8O.nocodeWriteConfirm);
