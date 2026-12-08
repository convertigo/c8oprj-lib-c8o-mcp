/*
 * The vision model of a Tigo conversation (contract with lib_ConvertigoAgentBridge, publishConversationVisionModel).
 *
 * The verifier (subagent-run profile verifier, browser-verify) and image-describe (also behind nocode-form-preview-capture)
 * called mistral/mistral-large-4 whatever the conversation. Measured on 08/12 (AB-99): DeepSeek V4.1 Flash found the same
 * seeded defects with no false alarm, 4.2 times faster and 2.1 times cheaper. So they follow the conversation's model when
 * it reads images and the gateway gives access to it, else keep Large 4. The Agent Bridge knows both (the images of a
 * gateway model, the models the provider refused) and the model of each turn, which can change during a conversation
 * with no new MCP session, so no header: at each prompt it puts, in the store the server shares between projects
 * (context.server), under STORE_KEY, a map from the conversation id (X-Convertigo-Conversation-Id) to a JSON string
 * {"v":1, "at", "model", "visionModel"}. visionModel is the gateway name the tools may use, or "".
 *
 * visionModelOf reads it; a record of another version, older than KEEP_MS or unreadable gives "" (Large 4). A model the
 * caller names (model argument) and the workspace file agents/convertigo/subagent-profiles.json come first, and a model
 * taken from the conversation goes back to Large 4 when the gateway refuses it or fails on it (the tools do it).
 */
if (typeof C8O === "undefined") { var C8O = {}; }
C8O.conversationModel = C8O.conversationModel || {};

(function (api) {
  var STORE_KEY = "lib_ConvertigoAgentBridge.conversationModels";
  var KEEP_MS = 24 * 3600 * 1000;
  var CONVERSATION_ID = /^[A-Za-z0-9._-]{1,128}$/;
  // a gateway model name: mistral/deepseek-v4-1-flash-1017, mistral/mistral-large-4
  var GATEWAY_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:\/-]{0,159}$/;

  api.STORE_KEY = STORE_KEY;
  api.KEEP_MS = KEEP_MS;

  function str(value) {
    return value == null ? "" : String(value).replace(/^\s+|\s+$/g, "");
  }

  // The vision model published for the conversation in store (context.server: get(key)), or "".
  api.visionModelOf = function (store, conversationId, now) {
    var id = str(conversationId);
    if (!CONVERSATION_ID.test(id) || !store) {
      return "";
    }
    try {
      var models = store.get(STORE_KEY);
      var text = models == null ? null : models.get(id);
      if (text == null) {
        return "";
      }
      var record = JSON.parse(String(text));
      if (!record || Number(record.v) !== 1 || !(Number(now) - Number(record.at) < KEEP_MS)) {
        return "";
      }
      var model = str(record.visionModel);
      return GATEWAY_MODEL.test(model) ? model : "";
    } catch (_unreadable) {
      return "";
    }
  };

  // The conversation of a call: the id the MCP router passed to the tool (sub-agent tools, preview captures), else the
  // X-Convertigo-Conversation-Id header of the request.
  api.conversationIdOf = function (contextObject, given) {
    var id = str(given);
    if (!id.length) {
      try {
        var request = contextObject ? contextObject.httpServletRequest : null;
        id = request ? str(request.getHeader("X-Convertigo-Conversation-Id")) : "";
      } catch (_noRequest) {
        id = "";
      }
    }
    return CONVERSATION_ID.test(id) ? id : "";
  };

  // On the engine: the vision model of the call's conversation, or "".
  api.ofContext = function (contextObject, conversationId) {
    try {
      var store = contextObject ? contextObject.server : null;
      return api.visionModelOf(store, api.conversationIdOf(contextObject, conversationId), Number(java.lang.System.currentTimeMillis()));
    } catch (_noStore) {
      return "";
    }
  };
})(C8O.conversationModel);
