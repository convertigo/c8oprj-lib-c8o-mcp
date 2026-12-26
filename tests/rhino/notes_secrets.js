// Run in Rhino 1.9.3 (validate_rhino_round_2312.cjs): the secret rules of the project notes as the engine runs them. In
// Rhino, /[A-Za-z\u00C0-\u024F]/i throws "invalid range in character class" at its first match (trial of 23/12): notes-write
// then failed, project-brief said the notes absent and project-lint lost SEC-SERVED-SECRET.
load("tests/rhino/harness.js");
var C8O = {};
load("js/project_brief.js");
var brief = C8O.projectBrief;

test("prose about a secret passes, in English and French", function () {
  ["- le token est stock\u00e9 dans la table USERS", "- mot de passe de l'utilisateur : hach\u00e9 avec bcrypt",
    "- mot de passe : ${db.password}", "- Le token est valable 1 h", "- mdp : voir le coffre", "- secret: {{env.SECRET}}",
    "- pwd=%DB_PWD%", "- token : g\u00e9n\u00e9r\u00e9 par le serveur \u00e0 la connexion", "- le mot de passe est transmis par mail",
    "- mot de passe: champ obligatoire de la page Login", "- Mot de passe : minimum 8 caract\u00e8res, une majuscule",
    "- Mot de passe : saisi par l'utilisateur, jamais \u00e9crit", "- Mot de passe : voir le coffre de l'\u00e9quipe.",
    "- Mot de passe : bcrypt, co\u00fbt 12", "- Token : JWT sign\u00e9, 15 minutes", "- le secret de la recette est simple",
    "| Login | Mot de passe |\n|---|---|\n| admin | voir le coffre |\n| demo | `${demo.pwd}` |",
    // a line that describes a field (issue 23)
    "- password: string, required", "- token = result.token", "- api key: header X-Api-Key", "- Mot de passe : bouton \u00ab \u0153il \u00bb pour afficher"
  ].forEach(function (prose) {
    assert.equal(brief.maskSecrets(prose).masked, 0, prose);
    assert.equal(brief.checkNotesText(prose), prose, prose);
  });
});

test("a secret is refused and masked, in English and French", function () {
  ["- password: azerty", "- mot de passe : Soleil2024!", "- le mot de passe est Ab12cd34", "- token est 4f9a8c7d2e1b6a5f",
    "- password = \"letmein\"", "- token: abcdefghijklmnopqrstuvwxyzabcd is the prod one", "- password: soleil for the admin account",
    "- mot de passe : SoLeil pour la recette", "- le token est abcdefghijklmnopqrst depuis lundi", "- pwd = ADMIN for prod",
    "- password: soleil 2024 for admin", "- mdp: azerty", "- Mot de passe : \u00c9t\u00e9Chaud",
    // masked by beta.97, let through by the first rules of this round (second trial of 23/12)
    "- Le mot de passe est azerty", "- password: kiwi for everyone", "- The admin password is sunshine",
    // never masked before
    "- password: text for admin", "- password: string, required, default Azerty123!", "- mot de passe: text, obligatoire, valeur Azerty123!",
    "- api key: header X-Api-Key, value 9f8e7d6c5b4a3210", "- api key: header X-Api-Key 9f8e7d6c5b4a3210",
    "- token: header Authorization: Basic YWRtaW46YWRtaW4=", "- Mot de passe : bouton \u00ab Azerty123! \u00bb",
    "- token = result.Ab12cd34", "- api key: header for the demo", "- Mot de passe : bouton pour la recette",
    "- {\"password\":\"azerty\"}", "- Mot de passe de l'admin : azerty", "| Login | Mot de passe |\n|---|---|\n| admin | azerty |"
  ].forEach(function (secret) {
    assert.throws(function () { brief.checkNotesText(secret); }, /never write a secret/, secret);
    assert.ok(brief.maskSecrets(secret).masked >= 1, secret + " is masked");
  });
  var masked = brief.maskSecrets(["password: Demo2026!", "Mot de passe : secret42", "api_key = sk-abcdefghijklmnopqrstuvwx",
    "Authorization: Bearer abcdefghijklmnop0123", "https://admin:hunter2@db.example.com/x"].join("\n"));
  ["Demo2026!", "secret42", "sk-abcdefghijklmnopqrstuvwx", "abcdefghijklmnop0123", "hunter2"].forEach(function (secret) {
    assert.ok(masked.text.indexOf(secret) < 0, secret + " is masked");
  });
});

test("the limit written in project_brief.js: a lowercase prose-shaped word followed by a sentence passes", function () {
  ["- password: blessed for admin", "- Mot de passe : \u00e9t\u00e9 pour la recette"].forEach(function (limit) {
    assert.equal(brief.maskSecrets(limit).masked, 0, limit);
  });
});

test("notes that exist but cannot be read are unreadable, never absent (a real file the engine cannot open)", function () {
  var dir = JFiles.createTempDirectory("c8o-mcp-rhino-notes-").toFile();
  var docs = new java.io.File(dir, "_private/docs");
  docs.mkdirs();
  var notes = new java.io.File(docs, "PROGRESS.md");
  JFiles.write(notes.toPath(), new JString("- password: azerty\n").getBytes("UTF-8"));
  try {
    var read = brief.readNotes({ getDirPath: function () { return dir.getPath(); } });
    assert.equal(read.present, true);
    assert.equal(read.masked, 1);
    assert.match(read.text, /password: \u2022+/);
    notes.setReadable(false, false);
    var unreadable = brief.readNotes({ getDirPath: function () { return dir.getPath(); } });
    assert.equal(unreadable.present, true);
    assert.equal(unreadable.path, "_private/docs/PROGRESS.md");
    assert.match(unreadable.unreadable, /^The notes _private\/docs\/PROGRESS\.md exist but could not be read \(AccessDeniedException: _private\/docs\/PROGRESS\.md\): never write them with mode replace; write with mode append, or ask the user\.$/);
  } finally {
    notes.setReadable(true, false);
    notes["delete"]();
    docs["delete"]();
    new java.io.File(dir, "_private")["delete"]();
    dir["delete"]();
  }
});

test("an append to the legacy notes keeps their text: masked in the notes, as it was in a private file (real files)", function () {
  var dir = JFiles.createTempDirectory("c8o-mcp-rhino-move-").toFile();
  var at = function (path) { return new java.io.File(dir, path); };
  var write = function (path, text) { at(path).getParentFile().mkdirs(); JFiles.write(at(path).toPath(), new JString(text).getBytes("UTF-8")); };
  var textOf = function (path) { return String(new JString(JFiles.readAllBytes(at(path).toPath()), "UTF-8")); };
  var LEGACY = "docs/generated/PROGRESS.md";
  var old = "# Notes d'\u00e9quipe\n- pwd: hidden column\n- styles in AppLayout\n- password: azerty\n";
  C8O.dbo = { resolve: function () { return { getDirPath: function () { return dir.getPath(); }, getName: function () { return "Shop"; } }; }, safeName: function (dbo) { return dbo.getName(); } };
  try {
    write(LEGACY, old);
    var out = brief.writeNotes("Shop", "## Lot 2", "append");
    assert.equal(JSON.stringify([out.status, out.maskedOnMove, out.maskedLines, out.original]), JSON.stringify(["appended", 2, [2, 4], "_private/docs/PROGRESS.original.txt"]));
    assert.match(out.hint, /^Lines 2, 4 of the notes .*Ask the user to check _private\/docs\/PROGRESS\.original\.txt.*do not read it yourself\.$/);
    assert.ok(textOf("_private/docs/PROGRESS.md").indexOf("azerty") < 0);
    assert.equal(textOf("_private/docs/PROGRESS.original.txt"), old);
    assert.ok(!at(LEGACY).exists(), "the served file is removed");
    // both files: the served one is removed, its text is not in the notes and is kept
    at("_private/docs/PROGRESS.original.txt")["delete"]();
    write(LEGACY, "# Old\n- an important decision\n");
    var both = brief.writeNotes("Shop", "## Lot 3", "append");
    assert.equal(JSON.stringify([both.status, both.movedFrom, both.removed, both.original]), JSON.stringify(["appended", undefined, LEGACY, "_private/docs/PROGRESS.original.txt"]));
    assert.match(both.hint, /^The text of docs\/generated\/PROGRESS\.md is not in the notes.*Ask the user/);
    assert.equal(textOf("_private/docs/PROGRESS.original.txt"), "# Old\n- an important decision\n");
    assert.ok(!at(LEGACY).exists());
    at("_private/docs/PROGRESS.original.txt")["delete"]();
    // replace, the default mode, with the legacy notes only: their text is kept too
    at("_private/docs/PROGRESS.md")["delete"]();
    write(LEGACY, old);
    var replaced = brief.writeNotes("Shop", "# New");
    assert.equal(JSON.stringify([replaced.status, replaced.maskedOnMove, replaced.original]), JSON.stringify(["replaced", undefined, "_private/docs/PROGRESS.original.txt"]));
    assert.match(replaced.hint, /^The text of docs\/generated\/PROGRESS\.md is not in the notes, which this write replaced\. Ask the user/);
    assert.equal(textOf("_private/docs/PROGRESS.md"), "# New\n");
    assert.equal(textOf("_private/docs/PROGRESS.original.txt"), old);
    assert.ok(!at(LEGACY).exists());
    // other legacy notes never replace a kept text, and nothing is lost
    at("_private/docs/PROGRESS.md")["delete"]();
    write(LEGACY, "- password: soleil\n");
    assert.throws(function () { brief.writeNotes("Shop", "## Lot 3", "append"); }, /Nothing was written: _private\/docs\/PROGRESS\.original\.txt already keeps other notes/);
    assert.equal(textOf(LEGACY), "- password: soleil\n");
    assert.equal(textOf("_private/docs/PROGRESS.original.txt"), old);
  } finally {
    ["_private/docs/PROGRESS.md", "_private/docs/PROGRESS.original.txt", LEGACY, "_private/docs", "_private", "docs/generated", "docs"].forEach(function (path) { at(path)["delete"](); });
    dir["delete"]();
  }
});

done();
