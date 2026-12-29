// Two slips the engine accepts and an author does not see, as warnings only: js/project_source_sync.js (the files, for
// what the edit brings) and js/tools_project_lint.js (the objects of the project).
if (typeof C8O === "undefined") { var C8O = {}; }
C8O.authoringHints = {
  // Two apostrophes between two letters in a text shown as it is ("Today''s list"): the doubling is the escape of a value
  // written between single quotes, and it shows when the value has none. Not between other characters: '' is also an empty
  // text in a script or in SQL.
  doubledApostrophe: function (text) {
    var letters = "[A-Za-z\\u00C0-\\u024F]";
    var found = new RegExp(letters + "+''" + letters + "+").exec(String(text == null ? "" : text));
    return found === null ? null : found[0];
  },
  // A password variable to give a visibility: bit 1 of it masks the variable in the logs. An engine 8.4.8 or later does it
  // by itself for the usual names (password, pwd, token...), left out here. A flag or a date about a password is not one.
  unmaskedPassword: function (name, visibility) {
    if ((Number(visibility) & 1) !== 0) {
      return false;
    }
    var key = String(name == null ? "" : name).toLowerCase().replace(/[_\-]/g, "").replace(/[\u00e8-\u00eb]/g, "e").replace(/\u00f1/g, "n");
    if (/password|passphrase|passwd|pwd|secret|token|credential/.test(key)) {
      return false;
    }
    return /mots?(de)?passe|passwort|kennwort|contrasena|^mdp|mdp\d*$|passcode/.test(key) &&
      !/oubli|perdu|expir|valid|chang|modif|^date|date$|longueur|regle|vergessen|olvidad|length|forgot|reset|reinit/.test(key) &&
      !/^(is|has|nb|nombre|avec|sans)(de)?(mot|mdp|pass)/.test(key);
  },
  // The variables a requestable receives, of any kind (HTTP, several values).
  RECEIVED: /(^|\.)Requestable(Http)?(MultiValued)?Variable$/,
  MASK: "set its visibility to 15 to mask it (Logs=1, Studio=2, Platform=4, XmlFile=8)."
};
