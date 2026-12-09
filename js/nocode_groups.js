/*
 * The groups of No Code Studio (C8Oforms) for lib_ConvertigoMCP (usage feedback M52, 09/12: a step of a workflow names its
 * people by a group, and no tool listed, created or filled a group: the user had to find an administrator, who did it
 * in the Studio).
 *
 * - nocode-group-list, for every No Code user: the groups the Studio shows that user when they choose the people of a
 *   workflow (C8Oforms.APIV2_WorkflowPrincipals: every group to an administrator or to a holder of the right
 *   workflow_rights), else the groups the user is in (C8Oforms.getCurrentUserSettings).
 * - nocode-group-create and nocode-group-member-add, for the administrators of No Code Studio only, as its page
 *   Administration → Groups does them: the button Create a group (C8Oforms.admin_groups_post, the creator its first
 *   member, then C8Oforms.admin_group_upsert, a group with no permission), and Add to a group
 *   (C8Oforms.admin_user_add_to_group, one member at a time). C8Oforms refuses them to anyone else (js/isAdmin.js, then
 *   lib_FullSyncGrp.CanAdministerGroup): the check is the server's, with the user's No Code token.
 *
 * Each create or add waits for the user's answer on a confirmation card of the Tigo panel, whether "Confirmer avant de
 * modifier" is on or off. The MCP router holds the call (js/nocode_write_confirm.js ALWAYS_CONFIRM): it plans it first
 * (plan: what is refused or already done is answered at once, without a card), shows the card with the group and its
 * members, and leaves a pass when the user allows it. The tool writes only with that pass (consumePass), used once:
 * a call that did not go through the card (another token, requestable-execute, a Studio) changes nothing.
 */

if (typeof C8O === "undefined") {
  var C8O = {};
}

C8O.nocodeGroups = C8O.nocodeGroups || {};

(function (api) {
  var PROJECT = "C8Oforms";
  var PASS_KEY = "lib_ConvertigoMCP.nocodeGroupPasses";
  // the call goes on right after the card is answered: a pass not used within 2 minutes is dropped
  var PASS_MS = 2 * 60000;
  var MAX_MEMBERS = 50;
  var MAX_NAME = 100;
  var MAX_LISTED = 200;
  var RESERVED = "C8Oreserved_";
  var EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  api.CREATE = "tools_nocode_group_create";
  api.MEMBER_ADD = "tools_nocode_group_member_add";
  api.TOOLS = { tools_nocode_group_create: "nocode-group-create", tools_nocode_group_member_add: "nocode-group-member-add" };
  // Where an administrator does it in the Studio (js/nocode_ui_labels.js).
  api.ADMIN_PATH = ["administration", "groups"];

  function trimmed(value) {
    return value == null ? "" : String(value).trim();
  }

  function isObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function isTrue(value) {
    return value === true || trimmed(value).toLowerCase() === "true";
  }

  function listOf(value) {
    return value === null || value === undefined || value === "" ? [] : (Array.isArray(value) ? value : [value]);
  }

  function caseless(a, b) {
    var left = a.toLowerCase();
    var right = b.toLowerCase();
    return left < right ? -1 : (left > right ? 1 : (a < b ? -1 : (a > b ? 1 : 0)));
  }

  // KEEP IDENTICAL in js/nocode_groups.js and js/nocode_workflow_tools.js (tests/scripts/validate_nocode_groups.cjs).
  // The group names worth reading first when a server has more than a message can list: the same name in other
  // capitals, then a name holding one asked or held by it, then a name sharing one of its words (3 letters or more), then
  // the others, each rank in the order given. wanted: a name or a list of names; max: how many to keep.
  function closestNames(names, wanted, max) {
    var asked = (Array.isArray(wanted) ? wanted : [wanted]).map(function (each) { return trimmed(each).toLowerCase(); }).filter(function (each) { return each.length > 0; });
    var words = [];
    asked.forEach(function (each) {
      each.split(/[\s_.,;:\/'"()\[\]-]+/).forEach(function (word) { if (word.length >= 3 && words.indexOf(word) === -1) { words.push(word); } });
    });
    function rank(name) {
      var key = String(name).toLowerCase();
      if (asked.indexOf(key) !== -1) { return 0; }
      if (asked.some(function (each) { return key.indexOf(each) !== -1 || each.indexOf(key) !== -1; })) { return 1; }
      return words.some(function (word) { return key.indexOf(word) !== -1; }) ? 2 : 3;
    }
    return names.map(function (name, index) { return { name: name, rank: rank(name), index: index }; })
      .sort(function (a, b) { return a.rank - b.rank || a.index - b.index; })
      .slice(0, max).map(function (item) { return item.name; });
  }
  api.closestNames = closestNames;

  function unique(list) {
    var seen = {};
    return list.filter(function (item) {
      if (!item.length || Object.prototype.hasOwnProperty.call(seen, item)) {
        return false;
      }
      seen[item] = true;
      return true;
    });
  }

  function textList(value) {
    return listOf(value).map(function (item) {
      return isObject(item) ? trimmed(item.text || item.group || item.name || item.value) : trimmed(item);
    }).filter(function (item) { return item.length > 0; });
  }

  // js/nocode_ui_labels.js, loaded when the caller did not (the MCP router plans a change before the tool runs)
  function labels() {
    if (typeof C8O.nocodeUiLabels === "undefined" || typeof C8O.nocodeUiLabels.path !== "function") {
      try {
        include("js/nocode_ui_labels.js");
      } catch (_noLabels) {
        return null;
      }
    }
    return typeof C8O.nocodeUiLabels !== "undefined" && C8O.nocodeUiLabels.path ? C8O.nocodeUiLabels : null;
  }

  // "Administration → Groups", the place of the groups in the side menu of the Studio.
  function adminPath() {
    var ui = labels();
    return ui ? ui.path(api.ADMIN_PATH) : "Administration → Groups";
  }

  function withLabels(answer, ids, host) {
    var ui = labels();
    if (ui && host && typeof host.uiLabels === "function") {
      ui.add(answer, ids, host.uiLabels());
    }
    return answer;
  }

  // The owner of a No Code login as the Tigo panel names it (js/nocode_write_confirm.js owner): an OAuth login is
  // "provider:subject:email", the cards and the passes go by the email.
  function owner(user) {
    var text = trimmed(user);
    var parts = text.split(":");
    var last = parts[parts.length - 1];
    return parts.length > 2 && last.indexOf("@") > 0 ? last : text;
  }

  // A text the engine gives as an object (a variable of the tool's sequence is a String object in Rhino, bench 09/12; a
  // java.lang.String elsewhere): its text.
  function javaText(value) {
    return value != null && typeof value === "object" && !Array.isArray(value) &&
      (Object.prototype.toString.call(value) === "[object String]" || typeof value.getClass === "function") ? String(value) : value;
  }

  // A JSON text the agent gave for an array, or names separated by commas, semicolons or lines.
  function membersOf(value) {
    value = javaText(value);
    if (typeof value === "string") {
      var text = value.trim();
      if (text.charAt(0) === "[") {
        try {
          value = JSON.parse(text);
        } catch (_notJson) {
          value = text.replace(/^\[|\]$/g, "").split(/[,;\n]/);
        }
      } else {
        value = text.split(/[,;\n]/);
      }
    }
    var seen = {};
    return listOf(value).map(function (item) {
      item = javaText(item);
      return isObject(item) ? trimmed(item.email || item.mail || item.login || item.user || item.value) : trimmed(item).replace(/^["']|["']$/g, "");
    }).filter(function (item) {
      var key = item.toLowerCase();
      if (!item.length || seen[key]) {
        return false;
      }
      seen[key] = true;
      return true;
    });
  }
  api.membersOf = membersOf;

  // The groups of No Code Studio that are no group a user makes or gives as a role: the personal and publication groups
  // (_C8O_HIDDEN_...), reserved names, hashed names, and the roles of the workflow engine.
  var ENGINE_ROLES = { workflowadmin: true, workflowdesigner: true, initiator: true, "*": true };
  function businessGroup(name) {
    var text = trimmed(name);
    return text.length > 0 && text.indexOf("_C8O_HIDDEN_") !== 0 && text.indexOf(RESERVED) !== 0 && !/^[0-9a-f]{64}$/i.test(text) &&
      !ENGINE_ROLES[text.toLowerCase()];
  }
  api.businessGroup = businessGroup;

  // Why a name cannot be the name of a new group, or null.
  function nameProblem(name) {
    if (!name.length) {
      return "name is required: the name of the group, as a workflow step will name it (for example \"Moderators\").";
    }
    if (name.length > MAX_NAME) {
      return "The name of a group has " + MAX_NAME + " characters at most (this one has " + name.length + ").";
    }
    if (/[\u0000-\u001f\u007f]/.test(name)) {
      return "The name of a group is one line of text, without control characters.";
    }
    if (name.indexOf("C8O") !== -1) {
      return "No Code Studio hides the groups whose name contains C8O: give another name.";
    }
    if (/^ad:/i.test(name)) {
      return "ad: names a group of the company directory (LDAP), which No Code Studio reads and never creates: give another name.";
    }
    if (ENGINE_ROLES[name.toLowerCase()] || /^[0-9a-f]{64}$/i.test(name) || name.indexOf(RESERVED) === 0) {
      return "\"" + name + "\" is reserved by No Code Studio or its workflows: give another name.";
    }
    return null;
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
      return trimmed(error.message || error.exception || error.text || error.code || JSON.stringify(error)) || "error";
    }
    return trimmed(error) || "error";
  }

  function documentOf(response) {
    return (response && (response.document || (response.doc && response.doc.document))) || {};
  }

  function failure(status, tool, code, message, extra) {
    var out = { status: status, saved: false, error: { code: code, message: message } };
    if (tool) {
      out.tool = tool;
    }
    Object.keys(extra || {}).forEach(function (key) { out[key] = extra[key]; });
    return out;
  }

  // C8Oforms refused: not an administrator (js/isAdmin.js), or lib_FullSyncGrp's delegation of group administration.
  function notAdministrator(tool, host) {
    return withLabels(failure("refused", tool, "not_an_administrator",
      "Only an administrator of No Code Studio creates a group or adds members to one, and the user is not one: nothing was changed. " +
      "Tell the user an administrator does it in No Code Studio, side menu " + adminPath() + " (" + api.name("groupManagement") +
      ": " + api.name("createGroup") + ", " + api.name("addToGroup") + "), and give them the group name and the members to add; do not try another way."), api.ADMIN_PATH.concat(["groupManagement", "createGroup", "addToGroup"]), host);
  }

  api.name = function (id) {
    var ui = labels();
    return ui ? ui.name(id) : String(id);
  };

  // ---- Reads, as the user of the token ----------------------------------------------------------------------------

  // {user} or {answer}: the No Code session of the token (C8O.nocodeForms.authentication).
  function signIn(options, host) {
    var authentication = host.authenticate(options && options.token);
    if (!authentication || authentication.authenticated !== true) {
      return {
        answer: {
          status: "auth_required",
          saved: false,
          authentication: authentication || { authenticated: false },
          error: { code: "auth_required", message: "No Code assistant authentication is required: the token was refused. Tell the user to reconnect No Code Studio." }
        }
      };
    }
    return { user: trimmed(authentication.user) };
  }

  // The user's rights and own groups: {admin, adminReadonly, groups} or null (C8Oforms.getCurrentUserSettings, whose
  // admin counts the groups that give it).
  function settingsOf(host) {
    var response = host.call("getCurrentUserSettings", {});
    var res = engineError(response) ? null : documentOf(response).res;
    if (!isObject(res)) {
      return null;
    }
    return { admin: isTrue(res.admin), adminReadonly: isTrue(res.admin_readonly), groups: textList(res.groups) };
  }

  // The groups and the users the user may give a workflow step (C8Oforms.APIV2_WorkflowPrincipals): {allowed, groups,
  // users: [{login, mail, name}]}; null on a C8Oforms without it (before 2.4).
  function principalsOf(host) {
    var response = host.call("APIV2_WorkflowPrincipals", {});
    if (engineError(response)) {
      return null;
    }
    var res = documentOf(response).res;
    if (!isObject(res)) {
      return null;
    }
    if (!isTrue(res.allowed)) {
      return { allowed: false, groups: [], users: [] };
    }
    var groups = [];
    var users = [];
    listOf(res.grpsOrUsers).forEach(function (entry) {
      if (!isObject(entry)) {
        return;
      }
      var value = trimmed(entry.value);
      if (trimmed(entry.type) === "group" && value.length) {
        groups.push(value);
      } else if (trimmed(entry.type) === "user" && value.indexOf(RESERVED) === 0 && value.length > RESERVED.length) {
        users.push({ login: value.substring(RESERVED.length), mail: trimmed(entry.displayMail), name: trimmed(entry.displayName) });
      }
    });
    return { allowed: true, groups: unique(groups), users: users };
  }

  // Every group, for an administrator of a C8Oforms without APIV2_WorkflowPrincipals (C8Oforms.admin_groups_get).
  function adminGroups(host) {
    var response = host.call("admin_groups_get", {});
    if (engineError(response)) {
      return null;
    }
    var data = documentOf(response).data;
    return isObject(data) ? textList(listOf(data.values).map(function (row) { return isObject(row) ? row.group : row; })) : null;
  }

  // The groups the user sees: {groups (names), scope all | member, admin}.
  function visible(host) {
    var settings = settingsOf(host) || { admin: false, adminReadonly: false, groups: [] };
    var principals = principalsOf(host);
    var names = null;
    var scope = "member";
    if (principals && principals.allowed) {
      names = principals.groups;
      scope = "all";
    } else if (!principals && (settings.admin || settings.adminReadonly)) {
      names = adminGroups(host);
      scope = names ? "all" : "member";
    }
    if (!names) {
      names = settings.groups;
    }
    return { groups: unique(names.filter(businessGroup)).sort(caseless), scope: scope, admin: settings.admin, mine: settings.groups };
  }
  api.visible = visible;

  // nocode-group-list
  api.list = function (args, options, host) {
    args = args || {};
    host = host || api.javaHost(options);
    var session = signIn(options, host);
    if (session.answer) {
      return session.answer;
    }
    var seen = visible(host);
    var mine = {};
    seen.mine.forEach(function (name) { mine[name.toLowerCase()] = true; });
    var filter = trimmed(args.name).toLowerCase();
    var names = filter.length ? seen.groups.filter(function (name) { return name.toLowerCase().indexOf(filter) !== -1; }) : seen.groups;
    var out = {
      status: "ok",
      scope: seen.scope,
      count: names.length,
      groups: names.slice(0, MAX_LISTED).map(function (name) {
        return mine[name.toLowerCase()] ? { name: name, member: true } : { name: name };
      }),
      canManage: seen.admin
    };
    if (names.length > MAX_LISTED) {
      out.more = names.length - MAX_LISTED;
    }
    var said = [seen.scope === "all"
      ? "The groups of No Code Studio (member: the user is in it). A workflow step gives its people by a group name, written exactly (states.<key>.roles)."
      : "Only the groups the user is in: No Code Studio shows the others to its administrators and to the users who design workflows."];
    if (seen.admin) {
      said.push("The user is an administrator: nocode-group-create makes a group and nocode-group-member-add adds members, each after the user allows it on a card.");
    } else {
      said.push("Only an administrator of No Code Studio creates a group or adds members, in the side menu " + adminPath() + ".");
    }
    if (out.more) {
      // a long list read from its start hides the groups sorted after it (a server with many groups made by scripts)
      said.push("The list stops at " + MAX_LISTED + " groups sorted by name (" + out.more + " more): give name, part of a group name, to find any other one.");
    }
    out.message = said.join(" ");
    return withLabels(out, seen.admin ? [] : api.ADMIN_PATH, host);
  };

  // ---- Create and add: the plan, the card and the pass -----------------------------------------------------------

  // The key of the pass of a change: the tool, the user, the group, the members (logins).
  api.passKey = function (sequence, user, group, logins) {
    return [String(sequence), owner(user).toLowerCase(), trimmed(group), (logins || []).map(function (login) { return trimmed(login).toLowerCase(); }).sort().join(",")].join("\n");
  };

  function passes(store, newMap) {
    var map = store.get(PASS_KEY);
    if (map == null && newMap) {
      store.set(PASS_KEY, newMap());
      map = store.get(PASS_KEY);
    }
    return map;
  }

  // The card was allowed: the call that follows may write, once.
  api.grantPass = function (store, key, now, newMap) {
    var map = passes(store, newMap);
    var keys = map.keySet().toArray();
    for (var i = 0; i < keys.length; i++) {
      if (Number(String(map.get(keys[i]))) < now) {
        map.remove(keys[i]);
      }
    }
    map.put(key, String(now + PASS_MS));
  };

  // Whether a pass waits for this change; it is used.
  api.consumePass = function (store, key, now) {
    var map = passes(store, null);
    if (map == null) {
      return false;
    }
    var until = map.get(key);
    return until != null && map.remove(key, until) && Number(String(until)) >= now;
  };

  // A member as the user gave them (an e-mail address, or a login), found among the users of No Code Studio.
  function findUser(users, given) {
    var key = given.toLowerCase();
    var exact = users.filter(function (user) { return user.login.toLowerCase() === key; });
    if (exact.length) {
      return exact;
    }
    return users.filter(function (user) {
      var login = user.login.toLowerCase();
      return user.mail.toLowerCase() === key || (EMAIL.test(given) && login.length > key.length && login.substring(login.length - key.length - 1) === ":" + key);
    });
  }

  function shown(user) {
    return user.mail || owner(user.login);
  }

  // What the confirmation card shows: the group and its members ({formName, items}, js/nocode_write_confirm.js).
  function cardOf(plan) {
    var names = plan.members.map(shown);
    if (plan.create) {
      names = [owner(plan.user)].concat(names.filter(function (name) { return name.toLowerCase() !== owner(plan.user).toLowerCase(); }));
    }
    return { formId: "", formName: plan.group, items: [{ action: plan.create ? "create_group" : "add_group_members", target: plan.group, names: names.slice(0, 30) }] };
  }

  // {answer}: what the call answers at once, without a card (a refusal, or nothing to change); or {plan: {sequence,
  // tool, user, group, create, members: [{login, mail}], passKey, card}}.
  api.plan = function (sequence, args, options, host) {
    args = args || {};
    host = host || api.javaHost(options);
    var tool = api.TOOLS[sequence];
    var create = sequence === api.CREATE;
    var session = signIn(options, host);
    if (session.answer) {
      return { answer: session.answer };
    }
    var group = trimmed(create ? args.name : args.group).replace(/\s+/g, " ");
    var problem = create ? nameProblem(group) : (group.length ? null : "group is required: the name of the group, as nocode-group-list gives it.");
    if (problem) {
      return { answer: failure("invalid", tool, create ? "invalid_name" : "missing_group", problem) };
    }
    var members = membersOf(args.members);
    if (!create && !members.length) {
      return { answer: failure("invalid", tool, "missing_members", "members is required: the e-mail addresses of the users to add to " + group + ".") };
    }
    if (members.length > MAX_MEMBERS) {
      return { answer: failure("invalid", tool, "too_many_members", "Add " + MAX_MEMBERS + " members at most per call (" + members.length + " given).") };
    }
    var settings = settingsOf(host);
    if (!settings || !settings.admin) {
      return { answer: notAdministrator(tool, host) };
    }
    var principals = principalsOf(host);
    if (!principals || !principals.allowed) {
      return { answer: withLabels(failure("unavailable", tool, "groups_unavailable",
        "The No Code Studio of this server does not list its groups and users to tools (C8Oforms 2.4 and later): nothing was changed. " +
        "Tell the user to do it in the side menu " + adminPath() + "."), api.ADMIN_PATH, host) };
    }
    var same = principals.groups.filter(function (name) { return name === group; })[0];
    var near = principals.groups.filter(function (name) { return name.toLowerCase() === group.toLowerCase(); })[0];
    var groupsSaid = function () {
      var names = principals.groups.filter(businessGroup).sort(caseless);
      return names.length ? "The groups" + (names.length > 30 ? " closest to " + group + " (" + names.length + " in all; nocode-group-list with name finds any other one)" : "") +
        ": " + (names.length > 30 ? closestNames(names, group, 30) : names).join(", ") + (names.length > 30 ? ", …" : "") + " (nocode-group-list)." : "No Code Studio has no group yet.";
    };
    if (create && same) {
      return { answer: { status: "ok", saved: false, created: false, exists: true, group: group,
        message: "The group " + group + " exists already: nothing was created. nocode-group-member-add adds members to it." } };
    }
    if (create && near) {
      return { answer: failure("refused", tool, "name_taken", "A group " + near + " exists, its name differing only by capitals: a role names a group exactly. Use " + near + ", or give another name. Nothing was changed.") };
    }
    if (!create && !same) {
      return { answer: failure("refused", tool, "group_not_found", (near ? "The group is named " + near + " (capitals count). " : "No Code Studio has no group " + group + ". ") +
        groupsSaid() + " nocode-group-create makes a group. Nothing was changed.") };
    }
    var found = [];
    var unknown = [];
    var several = [];
    members.forEach(function (given) {
      var users = findUser(principals.users, given);
      if (users.length === 1) {
        found.push(users[0]);
      } else if (users.length > 1) {
        several.push(given + " (" + users.map(function (user) { return user.login; }).join(", ") + ")");
      } else {
        unknown.push(given);
      }
    });
    if (unknown.length || several.length) {
      var said = [];
      if (unknown.length) {
        said.push("No account of No Code Studio has the address " + unknown.join(", ") + ": ask the user for the address the person signs in with.");
      }
      if (several.length) {
        said.push("Several accounts match " + several.join("; ") + ": give the login of the one to add.");
      }
      return { answer: failure("refused", tool, unknown.length ? "unknown_members" : "ambiguous_members", said.join(" ") + " Nothing was changed.") };
    }
    var logins = [];
    var kept = [];
    found.forEach(function (user) {
      if (logins.indexOf(user.login) === -1 && !(create && user.login === session.user)) {
        logins.push(user.login);
        kept.push(user);
      }
    });
    var plan = { sequence: sequence, tool: tool, user: session.user, group: group, create: create, members: kept };
    plan.passKey = api.passKey(sequence, session.user, group, logins);
    plan.card = cardOf(plan);
    return { plan: plan };
  };

  // What the call says when it changes nothing because the card was not answered "allow" by the user.
  function noPass(tool) {
    return failure("refused", tool, "confirmation_required",
      "A group of No Code Studio is created or filled only after the user allows it on the confirmation card of the Tigo panel, " +
      "and this call did not come through that card: nothing was changed. Call " + tool + " as a tool of Tigo in No Code Studio, never another way.");
  }

  // When the Tigo panel cannot show the card (a client without a conversation of the panel).
  api.cannotAsk = function (tool, host) {
    return withLabels({ status: "refused", saved: false, reason: "cannot_ask", tool: tool,
      message: "A group change always waits for the user's answer on a confirmation card of the Tigo panel, and this session cannot show it: nothing was changed. " +
        "Tell the user an administrator does it in No Code Studio, side menu " + adminPath() + "." }, api.ADMIN_PATH, host);
  };

  function successText(response) {
    var document = documentOf(response);
    var success = document.success;
    return isObject(success) ? trimmed(success.text || JSON.stringify(success)) : trimmed(success);
  }

  function refusedByC8oforms(tool, error, host) {
    if (/not a server admin|not allowed to administer/i.test(error)) {
      return notAdministrator(tool, host);
    }
    return null;
  }

  // Adds each member: {added, already, failed}; stops at a refusal of rights (the same for every member).
  function addMembers(plan, host) {
    var out = { added: [], already: [], failed: [] };
    for (var i = 0; i < plan.members.length; i++) {
      var member = plan.members[i];
      var response = host.call("admin_user_add_to_group", { meta: JSON.stringify({ user: member.login, group: plan.group }) });
      var error = engineError(response);
      var text = successText(response);
      if (/ is added to the '/.test(text)) {
        out.added.push(shown(member));
      } else if (/ already exists in the '/.test(text)) {
        out.already.push(shown(member));
      } else {
        out.failed.push({ member: shown(member), error: error || text || "no answer" });
        if (error && /not a server admin|not allowed to administer/i.test(error)) {
          out.refused = error;
          break;
        }
      }
    }
    return out;
  }

  function membersSaid(result) {
    var said = [];
    if (result.added.length) {
      said.push("added " + result.added.join(", "));
    }
    if (result.already.length) {
      said.push("already in it: " + result.already.join(", "));
    }
    if (result.failed.length) {
      said.push("NOT added: " + result.failed.map(function (item) { return item.member + " (" + item.error + ")"; }).join(", "));
    }
    return said.join("; ");
  }

  var ROLE_HINT = "A workflow step gives it its people by this exact name (states.<key>.roles), and when the workflow declares its roles " +
    "(roles: [{key, label}]) the name is one of them.";

  // nocode-group-create and nocode-group-member-add: the plan again (the same checks as before the card), the pass of
  // the card, then the writes of the Studio's buttons.
  api.write = function (sequence, args, options, host) {
    host = host || api.javaHost(options);
    var planned = api.plan(sequence, args, options, host);
    if (planned.answer) {
      return planned.answer;
    }
    var plan = planned.plan;
    if (!api.consumePass(host.server(), plan.passKey, host.now())) {
      return noPass(plan.tool);
    }
    if (plan.create) {
      var made = host.call("admin_groups_post", { meta: JSON.stringify({ group: plan.group, user: plan.user }) });
      var madeError = engineError(made);
      var madeText = successText(made);
      if (madeError || !madeText.length) {
        return refusedByC8oforms(plan.tool, madeError || "", host) ||
          failure("error", plan.tool, "group_create_failed", "No Code Studio did not create the group (" + (madeError || "no answer") + "). Nothing was changed.");
      }
      if (/ already exists in the '/.test(madeText)) {
        return { status: "ok", saved: false, created: false, exists: true, group: plan.group,
          message: "The group " + plan.group + " exists already: nothing was created. nocode-group-member-add adds members to it." };
      }
      // the group's permissions, none, as the button Create a group saves them when nothing is ticked
      var rights = host.call("admin_group_upsert", { meta: JSON.stringify({ _id: plan.group }) });
      var rightsError = engineError(rights);
      var result = addMembers(plan, host);
      var out = {
        status: result.failed.length ? "partial" : "ok",
        saved: true,
        created: true,
        group: plan.group,
        members: { added: [owner(plan.user)].concat(result.added), already: result.already, failed: result.failed }
      };
      out.message = "The group " + plan.group + " is in No Code Studio, with the user (" + owner(plan.user) + ") as its first member, as " +
        api.name("createGroup") + " makes it" + (plan.members.length ? "; " + membersSaid(result) : "") + ". It gives no permission" +
        (rightsError ? " (its permission settings were not saved: " + rightsError + ")" : "") + ". " + ROLE_HINT +
        " The user sees it, removes a member or gives it permissions in the side menu " + adminPath() + ".";
      return withLabels(out, api.ADMIN_PATH.concat(["createGroup"]), host);
    }
    var added = addMembers(plan, host);
    if (added.refused && !added.added.length && !added.already.length) {
      return refusedByC8oforms(plan.tool, added.refused, host);
    }
    var answer = {
      status: added.failed.length ? (added.added.length || added.already.length ? "partial" : "error") : "ok",
      saved: added.added.length > 0,
      group: plan.group,
      members: { added: added.added, already: added.already, failed: added.failed },
      message: "Group " + plan.group + ": " + membersSaid(added) + ". " + ROLE_HINT + " The user sees its members in the side menu " + adminPath() + "."
    };
    return withLabels(answer, api.ADMIN_PATH, host);
  };

  // ---- The engine ---------------------------------------------------------------------------------------------------

  function callC8oSequence(project, sequence, variables) {
    var HashMap = Packages.java.util.HashMap;
    var params = new HashMap();
    var projectArray = java.lang.reflect.Array.newInstance(java.lang.String, 1);
    projectArray[0] = project;
    params.put("__project", projectArray);
    params.put("__sequence", sequence);
    params.put("__context", "syncContext_" + java.util.UUID.randomUUID());
    Object.keys(variables || {}).forEach(function (key) {
      if (variables[key] != null) {
        params.put(key, variables[key]);
      }
    });
    var hasContext = typeof context !== "undefined" && context ? context : null;
    // the request of the call: C8Oforms reads its authenticated user (the session the No Code token opened)
    var request = (hasContext && hasContext.httpServletRequest) || new Packages.com.twinsoft.convertigo.engine.requesters.InternalHttpServletRequest();
    var requester = new Packages.com.twinsoft.convertigo.engine.requesters.InternalRequester(params, request);
    var response = requester.processRequest();
    var json = JSON.parse(String(Packages.com.twinsoft.convertigo.engine.util.XMLUtils.XmlToJson(response.getDocumentElement(), true, true,
      Packages.com.twinsoft.convertigo.engine.enums.JsonOutput.JsonRoot.docNode).toString()));
    try {
      Packages.com.twinsoft.convertigo.engine.Engine.theApp.contextManager.remove(requester.getContext());
    } catch (_ignoreCtx) {}
    if (hasContext && hasContext.logParameters) {
      org.apache.log4j.MDC.put("ContextualParameters", hasContext.logParameters);
    }
    return json;
  }

  // The host of the engine: the C8Oforms calls as the user of the token, the server store, the clock, the labels.
  api.javaHost = function (options) {
    var project = trimmed(options && options.project) || PROJECT;
    return {
      authenticate: function (token) {
        if (typeof C8O.nocodeForms === "undefined" || typeof C8O.nocodeForms.authentication !== "function") {
          include("js/nocode_forms.js");
        }
        return C8O.nocodeForms.authentication({ token: token });
      },
      call: function (sequence, variables) {
        return callC8oSequence(project, sequence, variables);
      },
      server: function () {
        return context.server;
      },
      now: function () {
        return Number(java.lang.System.currentTimeMillis());
      },
      uiLabels: function () {
        if (typeof C8O.nocodeUiLabels === "undefined" || typeof C8O.nocodeUiLabels.javaHost !== "function") {
          include("js/nocode_ui_labels.js");
        }
        return C8O.nocodeUiLabels.javaHost(project);
      }
    };
  };
})(C8O.nocodeGroups);
