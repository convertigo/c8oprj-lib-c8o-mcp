if (typeof C8O === "undefined") {
  var C8O = {};
}

// The part of this project in the catalog of the "Server symbols" page of C8Oforms (Administration): the global symbols
// under mcp. and convertigo.mcp. that a server administrator may set. The Private sequence SymbolsCatalog answers it,
// called by C8Oforms on the server only when this project is loaded; C8Oforms merges it with its own catalog without
// knowing Tigo. Entries follow C8Oforms' js/symbols_catalog.js (function s):
//   name         under mcp. or convertigo.mcp. only (C8Oforms refuses any other name from this library)
//   topic        "tigo"
//   type         text, boolean, enum, url or secret (a name ending in .secret is always secret: never shown)
//   def          the default written in the code, or null when there is none (tests/scripts/validate_symbols_catalog.cjs)
//   values       the choices of an enum
//   level        "app": a C8Oforms administrator may change it; "server": a server administrator only (secrets, addresses
//                that receive a secret, anything touching the server's limits, costs or files)
//   effect       "now" (read at each use), "start", "login" or "run" (the agents started next)
//   readers      the projects that read it
//   advanced     shown with the advanced symbols only
//   label, description   { en, fr, es, it, "zh-CN" }
// Never a value: the page reads the values itself. The other symbols this project reads carry the prefix of the
// project that describes them: assistant.agents.directory and assistant.feedback.policy (lib_ConvertigoAssistant),
// agentbridge.gateway.apikey.secret, agentbridge.mcp.nolog and the gateway settings agentbridge.gateway.url, .models,
// .default_model, .flash_model, .verifier_model and .vision_model (lib_ConvertigoAgentBridge), C8Oforms.tigo.server.id
// (C8Oforms). The levels are proposals for the product owner (a security choice).
C8O.mcpSymbolsCatalog = (function () {
  var LIBRARY = "lib_ConvertigoMCP";
  var PREFIXES = ["mcp.", "convertigo.mcp."];
  var TOPIC = "tigo";
  var LANGUAGES = ["en", "fr", "es", "it", "zh-CN"];
  var MCP = ["lib_ConvertigoMCP"];

  var list = [];

  function texts(en, fr, es, it, zh) {
    return { en: en, fr: fr, es: es, it: it, "zh-CN": zh };
  }

  // s(name, type, def, options, label, description): def is the default written in the code, null when there is none.
  function s(name, type, def, options, label, description) {
    var entry = { name: name, topic: TOPIC, type: type, def: def, level: "server", effect: "now", readers: MCP };
    for (var key in options) {
      if (Object.prototype.hasOwnProperty.call(options, key)) {
        entry[key] = options[key];
      }
    }
    if (/\.secret$/.test(name)) {
      entry.type = "secret";
    }
    entry.label = label;
    entry.description = description;
    list.push(entry);
  }

  // ---- Reports of the agents (js/reporting.js) --------------------------------------------------------------------------
  // server: suggest and benchmark write files in this project's folder on the server and replace Tigo's feedback consent.
  s("mcp.report.mode", "enum", "off", { values: ["off", "suggest", "benchmark"], advanced: true },
    texts("Agent reports for test benches", "Rapports des agents pour les bancs d'essai", "Informes de los agentes para bancos de pruebas", "Rapporti degli agenti per i banchi di prova", "供测试基准使用的代理报告"),
    texts(
      "For Convertigo's test benches. off: the agents report frictions only through Tigo's feedback, as its consent allows. suggest: each agent may write one report of a friction it met per run; benchmark: it is asked to before finishing. Those reports are JSON files in the feedback/inbox folder of lib_ConvertigoMCP on this server, sent nowhere, instead of Tigo's feedback.",
      "Pour les bancs d'essai de Convertigo. off : les agents ne signalent les difficultés que par les retours de Tigo, selon le consentement donné. suggest : chaque agent peut écrire un rapport sur une difficulté rencontrée par exécution ; benchmark : il lui est demandé avant de terminer. Ces rapports sont des fichiers JSON du dossier feedback/inbox de lib_ConvertigoMCP sur ce serveur, envoyés nulle part, à la place des retours de Tigo.",
      "Para los bancos de pruebas de Convertigo. off: los agentes solo informan de los problemas mediante los comentarios de Tigo, según el consentimiento dado. suggest: cada agente puede escribir un informe sobre un problema encontrado por ejecución; benchmark: se le pide antes de terminar. Esos informes son archivos JSON de la carpeta feedback/inbox de lib_ConvertigoMCP en este servidor, no se envían a ninguna parte y sustituyen a los comentarios de Tigo.",
      "Per i banchi di prova di Convertigo. off: gli agenti segnalano gli ostacoli solo tramite le segnalazioni di Tigo, secondo il consenso dato. suggest: ogni agente può scrivere un rapporto su un ostacolo incontrato per esecuzione; benchmark: gli viene chiesto prima di finire. Questi rapporti sono file JSON nella cartella feedback/inbox di lib_ConvertigoMCP su questo server, non inviati altrove, al posto delle segnalazioni di Tigo.",
      "用于 Convertigo 的测试基准。off：代理仅按已给出的同意通过 Tigo 反馈报告问题。suggest：每次运行中，代理可就遇到的一个问题写一份报告；benchmark：要求代理在结束前写报告。这些报告是本服务器上 lib_ConvertigoMCP 的 feedback/inbox 文件夹中的 JSON 文件，不会发送到任何地方，并取代 Tigo 反馈。"));

  // ---- Design review of the apps (js/tools_browser_verify.js) -----------------------------------------------------------
  // server: each round makes paid calls to the verifier model.
  s("convertigo.mcp.design.review", "boolean", "true", {},
    texts("Design review of the apps", "Revue de design des applications", "Revisión de diseño de las aplicaciones", "Revisione del design delle applicazioni", "应用设计审查"),
    texts(
      "true: once the pages of an app are built, Tigo may review their look (spacing, contrast, consistency, phone layout) with its verifier model, two automatic rounds per project in 6 hours, more when the user asks. false turns this review off. Each round makes paid model calls.",
      "true : une fois les pages d'une application construites, Tigo peut revoir leur apparence (espacements, contrastes, cohérence, affichage sur téléphone) avec son modèle vérificateur, deux tours automatiques par projet en 6 heures, davantage quand l'utilisateur le demande. false désactive cette revue. Chaque tour fait des appels payants au modèle.",
      "true: una vez construidas las páginas de una aplicación, Tigo puede revisar su aspecto (espaciados, contrastes, coherencia, vista en teléfono) con su modelo verificador, dos rondas automáticas por proyecto en 6 horas, más cuando el usuario lo pide. false desactiva esta revisión. Cada ronda hace llamadas de pago al modelo.",
      "true: una volta costruite le pagine di un'applicazione, Tigo può rivederne l'aspetto (spaziature, contrasti, coerenza, visualizzazione su telefono) con il suo modello verificatore, due giri automatici per progetto in 6 ore, di più quando l'utente lo chiede. false disattiva questa revisione. Ogni giro effettua chiamate a pagamento al modello.",
      "true：应用页面构建完成后，Tigo 可使用其验证模型审查页面外观（间距、对比度、一致性、手机显示），每个项目每 6 小时自动进行两轮，用户要求时可进行更多轮。false 关闭此审查。每一轮都会产生付费的模型调用。"));

  // Names under the prefixes of this project that the code reads but that are no global symbols, and why.
  var LEFT_OUT = {
    "convertigo.mcp.jwt.path": "A JVM property (-D), the folder of the MCP signing keys: not a global symbol.",
    "convertigo.mcp.guidanceVersion.key": "An internal JVM property: the cache of the guidance fingerprint.",
    "convertigo.mcp.guidanceVersion.value": "An internal JVM property: the cache of the guidance fingerprint.",
    "convertigo.mcp.mobileBuilder.launch.": "The prefix of internal per-project markers of the Mobile Builder launch.",
    "convertigo.mcp.mobileBuilder.pending.": "The prefix of internal per-project markers of a pending Mobile Builder cycle."
  };

  function copy(value) {
    return JSON.parse(JSON.stringify(value));
  }

  return {
    library: LIBRARY,
    prefixes: PREFIXES.slice(),
    topic: TOPIC,
    languages: LANGUAGES.slice(),
    leftOut: copy(LEFT_OUT),
    // the entries, a copy for each caller
    symbols: function () {
      return copy(list);
    },
    // the answer of the sequence SymbolsCatalog
    build: function (version) {
      return { library: LIBRARY, version: String(version == null ? "" : version), symbols: copy(list) };
    }
  };
})();
