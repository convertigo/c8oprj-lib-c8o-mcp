// Expected refusals (verifier measurement 08/12): a wrong password refused with "Identifiant ou mot de passe incorrect."
// (the login sequence answers Flow error 1) left both checks not_checked for two models, 4 runs out of 4: no model set
// expectedErrorCode, and the requested checks did not even name a refusal. A refusal the request expects, by its words or
// by quoting the error message, is now the expected outcome of the action that receives it.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const agent = require(process.env.BROWSER_VERIFY_AGENT_PATH || '../../node/browser_verify_agent.cjs');

const MESSAGE = 'Identifiant ou mot de passe incorrect.';
const C1 = "Le message « Identifiant ou mot de passe incorrect. » s'affiche.";
const C2 = "La page de connexion reste affichée : le tableau de bord ne s'ouvre pas.";
const config = {
  paths: [{name: 'Path 1', steps: "Ouvrir l'application, saisir l'identifiant demo et le mot de passe faux123, cliquer sur « Se connecter »."}],
  checks: [C1, C2]
};
const login = '- heading "Connexion à VerifBench" [level=2]\n- textbox "Identifiant": demo\n- textbox "Mot de passe"\n- button "Se connecter"';
const trace = [
  {id: 'A1', tool: 'navigate', failed: false, result: 'URL: http://localhost/login\n' + login},
  {id: 'A2', tool: 'fill', failed: false, result: 'Filled.'},
  {id: 'A3', tool: 'fill', failed: false, result: 'Filled.'},
  {id: 'A4', tool: 'click', failed: false, result: 'URL: http://localhost/login\n- paragraph: ' + MESSAGE + '\n' + login + '\n- status: ' + MESSAGE},
  {id: 'A5', tool: 'screenshot', failed: false, result: 'Screenshot login-erreur saved.'}
];
const network = [
  {id: 'N7', action: 'A1', url: '/convertigo/projects/VerifBench/DisplayObjects/mobile/.services/user.Get', status: 200, failed: false, errorCode: '', message: 'HTTP 200'},
  {id: 'N14', action: 'A4', url: '/convertigo/projects/VerifBench/DisplayObjects/mobile/.json', status: 200, failed: true, errorCode: '1', message: MESSAGE}
];
// The two checks as Large 4 and DeepSeek reported them on 08/12: the refused click cited, no expectedErrorCode.
const reported = () => [
  {id: 'C1', check: C1, status: 'passed', evidence: 'Après le clic, le snapshot A4 contient le message.', evidenceRefs: ['A4', 'A5'],
    actionRefs: ['A2', 'A3', 'A4'], observedText: MESSAGE},
  {id: 'C2', check: C2, status: 'passed', evidence: "L'URL reste /login et le titre « Connexion à VerifBench » reste affiché.", evidenceRefs: ['A4'],
    actionRefs: ['A4'], observedText: 'Connexion à VerifBench'}
];
const run = (checks, cfg = config, net = network) => agent.normalizeReport({verdict: 'passed', summary: 'Refus vérifié.', checks}, cfg, [], {}, trace, net);

test('the refusal the request expects proves its checks, without expectedErrorCode from the model', () => {
  const out = run(reported());
  assert.equal(out.verdict, 'passed', JSON.stringify(out.checks, null, 1));
  out.checks.forEach(c => {
    assert.equal(c.status, 'passed', c.id);
    assert.equal(c.expectedErrorCode, '1', c.id + ': stated for the model');
    assert.match(c.evidence, /\[expected refusal: Flow error 1 received by A4 \(N14\)\]$/, c.id);
  });
  // C1 quotes the message; C2 names neither the refusal nor the message, and relies on the same refused click.
  const alone = run([reported()[1]], {paths: config.paths, checks: [C2]});
  assert.equal(alone.verdict, 'partial', 'C2 alone, with nothing asked that expects the refusal, is not proven');
  // The model stated it: kept, and proven by the network fact of the cited click.
  const stated = run(reported().map(c => ({...c, expectedErrorCode: '1'})));
  assert.equal(stated.verdict, 'passed');
  assert.ok(stated.checks.every(c => !/\[expected refusal/.test(c.evidence)), 'nothing added when the model said it');
});

test('a refusal named by the check alone is expected, a stated code must be the one received', () => {
  const refused = [{id: 'C1', check: 'Un mauvais mot de passe est refusé', status: 'passed', evidence: 'Message affiché.', evidenceRefs: ['A4'],
    actionRefs: ['A4'], observedText: MESSAGE}];
  assert.equal(run(refused, {paths: [{name: 'P', steps: 'Se connecter avec faux123'}], checks: ['Un mauvais mot de passe est refusé']}).verdict, 'passed');
  const wrongCode = run(reported().map(c => ({...c, expectedErrorCode: 'UNAUTHENTICATED'})));
  assert.equal(wrongCode.verdict, 'partial');
  assert.match(wrongCode.checks[0].evidence, /^Proof incomplete\. expectedErrorCode was not observed in the cited network evidence/);
});

test('a check that expects success, or no error, is never passed over a refused action', () => {
  const success = 'Après la connexion, le tableau de bord s\'affiche.';
  const claimed = [{id: 'C1', check: success, status: 'passed', evidence: 'Tableau de bord.', evidenceRefs: ['A4'], actionRefs: ['A4'], observedText: 'Connexion à VerifBench'}];
  for (const cfg of [{paths: [{name: 'P', steps: 'Se connecter avec demo'}], checks: [success]}, {paths: [{name: 'P', steps: 'Se connecter'}], checks: [success]}]) {
    const out = run(claimed, cfg);
    assert.equal(out.verdict, 'partial');
    assert.match(out.checks[0].evidence, /^Proof incomplete\. the cited action received a Flow\/network error: 1/);
    assert.equal(out.checks[0].expectedErrorCode, '', 'nothing stated for the model');
  }
  // A code the model states on a check and a walk that expect no refusal is refused, as before.
  const renamed = run(claimed.map(c => ({...c, expectedErrorCode: '1'})), {paths: [{name: 'P', steps: 'Se connecter avec demo'}], checks: [success]});
  assert.equal(renamed.verdict, 'partial');
  const noError = "Aucun message d'erreur ne s'affiche.";
  const out = run([{id: 'C1', check: noError, status: 'passed', evidence: 'Rien.', evidenceRefs: ['A4'], actionRefs: ['A4'], observedText: 'Connexion à VerifBench'}],
    {paths: [{name: 'P', steps: 'Enregistrer le contact'}], checks: [noError]});
  assert.equal(out.verdict, 'partial', 'a check that expects no error does not expect a refusal');
});

test('a refusal the paths expect needs the code stated by the model when the check names neither the refusal nor the message', () => {
  const neutral = 'Le message attendu apparaît sous le formulaire.';
  const cfg = {paths: [{name: 'P', steps: 'Saisir un mauvais mot de passe puis valider'}], checks: [neutral]};
  const claim = {id: 'C1', check: neutral, status: 'passed', evidence: 'Message.', evidenceRefs: ['A4'], actionRefs: ['A4'], observedText: MESSAGE};
  assert.equal(run([claim], cfg).verdict, 'partial', 'not guessed from the paths alone');
  assert.equal(run([{...claim, expectedErrorCode: '1'}], cfg).verdict, 'passed', 'the model stated it and the paths expect a refusal');
});

test('the model reads the code and message of a Flow error under its observation, and the rule that uses it', () => {
  assert.equal(agent.networkLine(network[1]), 'N14 /convertigo/projects/VerifBench/DisplayObjects/mobile/.json: Flow error 1: ' + MESSAGE);
  assert.equal(agent.networkLine(network[0]), 'N7 /convertigo/projects/VerifBench/DisplayObjects/mobile/.services/user.Get: HTTP 200');
  assert.match(agent.SYSTEM_PROMPT, /expects a refusal or an error message .* set expectedErrorCode to the code shown under Network/);
  const finish = agent.TOOLS.find(t => t.function.name === 'finish');
  assert.match(finish.function.parameters.properties.checks.items.properties.expectedErrorCode.description, /refusal or an error message/);
});
