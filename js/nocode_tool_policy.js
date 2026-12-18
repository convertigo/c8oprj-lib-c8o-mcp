// Capability restriction for embedded Forms. This only narrows the catalog;
// every protected tool must still validate its bearer token and C8Oforms ACLs.
if (typeof C8O === "undefined") { var C8O = {}; }
C8O.nocodeToolPolicy = {
  active: function () {
    var request = typeof context !== "undefined" && context ? context.httpServletRequest : null;
    return request && String(request.getHeader("X-Convertigo-Agent-Profile") || "").toLowerCase() === "nocode";
  },
  allows: function (sequence) {
    return [
      "tools_nocode_form_get", "tools_nocode_form_list", "tools_nocode_form_contract_get", "tools_nocode_attachment_read",
      "tools_nocode_form_compile", "tools_nocode_form_validate",
      "tools_nocode_form_create", "tools_nocode_form_edit", "tools_nocode_form_update",
      "tools_nocode_form_publish", "tools_nocode_app_create", "tools_nocode_form_preview_capture", "tools_nocode_form_preview_inspect",
      "tools_nocode_form_version_create",
      // the groups of No Code Studio: listed to every user, created and filled by its administrators (js/nocode_groups.js)
      "tools_nocode_group_list", "tools_nocode_group_create", "tools_nocode_group_member_add",
      "tools_nocode_baserow_catalog_list", "tools_nocode_baserow_rows_list", "tools_nocode_baserow_schema_apply",
      "tools_nocode_baserow_rows_delete",
      // 2026-12-10-2 M7 and M2: rows written, the installed application of a published form
      "tools_nocode_baserow_rows_create", "tools_nocode_baserow_rows_update", "tools_nocode_form_pwa_update",
      "tools_nocode_baserow_schema_get",
      // Listed only on a server with the workflow libraries (mcp_tools_list).
      "tools_nocode_workflow_list", "tools_nocode_workflow_get", "tools_nocode_workflow_create",
      "tools_nocode_workflow_update", "tools_nocode_workflow_form_create", "tools_nocode_workflow_publish",
      // Listed only when the user agreed to send Tigo's feedback (mcp_tools_list).
      "tools_nocode_report_create",
      // Tigo as a project manager (js/nocode_pm_tools.js): listed to a Tigo conversation only (mcp_tools_list), refused at
      // the call when its panel did not declare the mode
      "tools_nocode_requests_update", "tools_nocode_decision_ask", "tools_nocode_validation_ask", "tools_nocode_publish_ask"
    ].indexOf(String(sequence)) !== -1;
  }
};
// Tools every agent needs, No Code ones included: answer-page reads the pages of a long answer of the caller's own call
// (js/mcp_answer_pages.js), skill-install answers the skill of a client that has none or an out-of-date one
// (js/skill_package.js), next-steps shows the agent's offers under its answer in the Tigo panel (js/next_steps.js). A No
// Code token may call them (the router), they are listed to it (mcp_tools_list), and the No Code profile allows them.
C8O.nocodeToolPolicy.SHARED_TOOLS = ["tools_answer_page", "tools_skill_install", "tools_next_steps"];
C8O.nocodeToolPolicy.shared = function (sequence) {
  return C8O.nocodeToolPolicy.SHARED_TOOLS.indexOf(String(sequence)) !== -1;
};
// The same for a tool name as called: answer-page, answer_page or answer.page.
C8O.nocodeToolPolicy.sharedToolName = function (name) {
  return C8O.nocodeToolPolicy.shared("tools_" + String(name || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_"));
};
(function (policy) {
  var allowsNoCode = policy.allows;
  policy.allows = function (sequence) {
    return allowsNoCode.call(policy, sequence) || policy.shared(sequence);
  };
})(C8O.nocodeToolPolicy);
