const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const policy = require('../../node/managed_task_sandbox.cjs');
const runner = require('../../node/vibe_subagent_runner.cjs');
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'managed-policy-'));
  const config = {vibeBin: '/managed/.venv/bin/vibe', outDir: path.join(dir, 'out'), workdir: path.join(dir, 'project'), server: 'Convertigo'};
  const home = path.join(config.outDir, 'home');
  fs.mkdirSync(config.workdir, {recursive: true});
  return {dir, config, home};
}
for (const platform of ['darwin', 'win32']) test('refuses a task on ' + platform + ' before any executable runs', () => {
  const {dir, config, home} = fixture();
  try { assert.throws(() => policy.prepare(config, home, {platform, spawnSync: () => assert.fail('must not spawn')}), /require Landlock/); }
  finally { fs.rmSync(dir, {recursive:true, force:true}); }
});
for (const probe of [{status:0, stdout:'0\n'}, {status:1, stdout:'1\n'}, {error:new Error('missing')}, {status:0, stdout:'invalid'}]) test('refuses an unusable helper ' + JSON.stringify(probe), () => {
  const {dir, config, home} = fixture();
  try { assert.throws(() => policy.prepare(config, home, {platform:'linux', spawnSync: () => probe}), /usable Landlock/); }
  finally { fs.rmSync(dir, {recursive:true, force:true}); }
});
test('every execution, including version detection, is wrapped; only the task and project are writable', () => {
  const {dir, config, home} = fixture();
  const seen=[];
  try {
    const plan = policy.prepare(config, home, {platform:'linux', env:{PYTHONPATH:'/unmanaged'}, spawnSync:(bin,args) => {seen.push({bin,args});return {status:0,stdout:args.includes('--probe')?'1\n':'3.1.0\n'};}});
    assert.equal(plan.bin, '/usr/local/bin/c8o-agent-sandbox');
    assert.deepEqual(plan.prefix.filter((v,i,a)=>a[i-1]==='--rw'), [config.outDir, config.workdir, '/dev/null']);
    assert.deepEqual(plan.prefix.slice(-2), ['--', config.vibeBin]);
    assert.equal(seen[1].bin, plan.bin);
    assert.deepEqual(seen[1].args, plan.prefix.concat(['--version']));
    assert.equal(plan.env.HOME,home);
    assert.equal(plan.env.PYTHONPATH,undefined);
    assert.equal(plan.env.VIBE_ENABLE_SUBAGENTS,'false');
    assert.equal(plan.env.VIBE_ENABLE_BACKGROUND_PROCESSES,'false');
    assert.deepEqual(JSON.parse(plan.env.VIBE_ENABLED_TOOLS),policy.allowedTools(config));
    assert.ok(!plan.prefix.includes(path.dirname(config.outDir)));
    assert.ok(!plan.prefix.includes('/etc'));
    assert.ok(!plan.prefix.includes('/etc/hosts'));
    assert.ok(!plan.prefix.includes('/proc/1'));
    assert.ok(!plan.prefix.includes('/usr/local/tomcat'));
  } finally {fs.rmSync(dir, {recursive:true,force:true});}
});
for (const found of ['3.0.3\n', '3.3.0\n', '4.0.0\n', 'vibe 3.1.5rc1\n', '13.1.5\n', 'vibe\n', '']) test('refuses another runtime version ' + JSON.stringify(found), () => {
  const {dir,config,home}=fixture();
  try {assert.throws(()=>policy.prepare(config,home,{platform:'linux',spawnSync:(_bin,args)=>({status:0,stdout:args.includes('--probe')?'1\n':found})}),/runtime version must be 3\.1\.x or 3\.2\.x \((found \d|the version could not be read)/);}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
});
for (const found of ['3.1.0\n', 'vibe 3.1.5\n', 'vibe 3.1.12\n', '3.2.2\n', 'vibe 3.2.5\n']) test('accepts the reviewed runtime series ' + JSON.stringify(found), () => {
  const {dir,config,home}=fixture();
  try {assert.equal(policy.prepare(config,home,{platform:'linux',spawnSync:(_bin,args)=>({status:0,stdout:args.includes('--probe')?'1\n':found})}).confined,true);}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('accepts the line the Agent Bridge installs, read by the host, and names it in a refusal', () => {
  const {dir,config,home}=fixture();
  const deps=found=>({platform:'linux',spawnSync:(_bin,args)=>({status:0,stdout:args.includes('--probe')?'1\n':found})});
  try {
    config.runtimeSeries='3.3';
    assert.equal(policy.prepare(config,home,deps('3.3.1\n')).confined,true);
    assert.throws(()=>policy.prepare(config,home,deps('3.4.0\n')),/must be 3\.1\.x or 3\.2\.x or 3\.3\.x \(found 3\.4\.0\)/);
    config.runtimeSeries='3.x; rm -rf /';
    assert.deepEqual(policy.acceptedSeries(config),policy.REVIEWED_SERIES);
  } finally{fs.rmSync(dir,{recursive:true,force:true});}
});
// The Bridge's managed line (MANAGED_VIBE_LINE) must be a series this policy was reviewed for: when the Bridge moves to
// a new line, this fails until managed_task_sandbox.cjs is reviewed for it. The Bridge repository is found through
// AGENT_BRIDGE_REPO or next to this one; it is read at AGENT_BRIDGE_REF, else at its newest release tag (a checkout's
// working tree can be an old branch). Without a Bridge repository, the test says so and is skipped.
function bridgeSource() {
  const cp=require('node:child_process');
  const candidates=[process.env.AGENT_BRIDGE_REPO, path.resolve(__dirname,'../../../c8oprj-convertigo-agent-bridge'),
    path.join(os.homedir(),'git','c8oprj-convertigo-agent-bridge')].filter(Boolean);
  for (const repo of candidates) {
    if (!fs.existsSync(path.join(repo,'js','agent_bridge_common.js'))) continue;
    const git=args=>cp.execFileSync('git',['-C',repo].concat(args),{encoding:'utf8',stdio:['ignore','pipe','ignore'],maxBuffer:64*1024*1024});
    try {
      const ref=process.env.AGENT_BRIDGE_REF||git(['tag','--list','v*','--sort=-creatordate']).split('\n')[0].trim();
      if (ref) return {file:ref+':js/agent_bridge_common.js', text:git(['show',ref+':js/agent_bridge_common.js'])};
    } catch (_noGit) {}
    return {file:path.join(repo,'js','agent_bridge_common.js'), text:fs.readFileSync(path.join(repo,'js','agent_bridge_common.js'),'utf8')};
  }
  return null;
}
test('the Agent Bridge installs a Vibe line this policy accepts', t => {
  const bridge=bridgeSource();
  if (!bridge) { t.skip('no Agent Bridge checkout (set AGENT_BRIDGE_REPO)'); return; }
  const vm=require('node:vm');const s={C8O:{}};vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../../js/subagent_constructor.js'),'utf8'),s);
  const line=s.C8O.constructorRunner.managedVibeLineOf(bridge.text);
  assert.match(line,/^\d+\.\d+$/,'MANAGED_VIBE_LINE not found in '+bridge.file);
  const minimum=(/\bMANAGED_VIBE_MINIMUM\s*=\s*["'](\d+\.\d+\.\d+)["']/.exec(bridge.text)||[])[1];
  assert.ok(policy.REVIEWED_SERIES.includes(line),'The Agent Bridge installs Vibe '+line+'.x but managed_task_sandbox.cjs was reviewed for '+policy.REVIEWED_SERIES.join(', ')+': review the policy for '+line+' and add it.');
  if (minimum) assert.ok(policy.runtimeVersionAccepted(minimum+'\n'),'The Bridge minimum '+minimum+' is refused');
});
test('the host reads the Bridge line without a caller field', () => {
  const vm=require('node:vm');const s={C8O:{}};vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../../js/subagent_constructor.js'),'utf8'),s);
  const api=s.C8O.constructorRunner;
  assert.equal(api.managedVibeLineOf('  var MANAGED_VIBE_LINE = "3.2";\n  var MANAGED_VIBE_MINIMUM = "3.2.2";'),'3.2');
  assert.equal(api.managedVibeLineOf('nothing here'),'');
  const source=fs.readFileSync(path.resolve(__dirname,'../../js/subagent_constructor.js'),'utf8');
  assert.match(source,/runtimeSeries: host.vibeRuntimeSeries \? host.vibeRuntimeSeries\(\) : ""/);
  assert.equal(runner.normalizeConfig({vibeBin:'/v',templateHome:'/t',outDir:'/o',workdir:'/w',model:'m',task:'t',project:'p',runtimeSeries:' 3.2 '}).runtimeSeries,'3.2');
});
test('profile whitelist contains no shell, web, process or nested agent tool; unknown servers are refused', () => {
  assert.deepEqual(policy.allowedTools({server:'Convertigo',nativeFileToolsAllowed:true}),['Convertigo_*','todo','skill','read_file','write_file','edit']);
  assert.deepEqual(policy.allowedTools({server:'convertigo-flow',pack:'flow'}),['convertigo-flow_*','todo','skill']);
  assert.throws(()=>policy.allowedTools({server:'*'}),/Unsupported/);
  const text=runner.childConfig('enabled_tools = ["*"]\nenable_auto_approve = false\nbypass_tool_permissions = true\nenable_background_processes = true\nenable_subagents = true\n[[models]]\nname="x"', {model:'x',server:'Convertigo'});
  assert.equal((text.match(/^enabled_tools =/gm)||[]).length,1);
  assert.match(text,/enable_background_processes = false/);
  assert.match(text,/enable_auto_approve = true/);
  assert.doesNotMatch(text,/enable_auto_approve = false|bypass_tool_permissions = true/);
  assert.doesNotMatch(text,/enabled_tools = \["\*"\]|enable_subagents = true/);
});
test('headless launch only uses the prepared wrapper and a nonempty explicit tool list', () => {
  const source = fs.readFileSync(path.resolve(__dirname,'../../node/vibe_subagent_runner.cjs'),'utf8');
  assert.match(source,/var launch = taskSandbox.prepare\(config, home, deps\)/);
  assert.match(source,/spawn\)\(launch.bin, launch.prefix.concat\(args\)/);
  assert.match(source,/taskSandbox.policyLines\(config\)/);
  assert.match(source,/args.push\("--enabled-tools", tool\)/);
  assert.match(source,/"--agent", "accept-edits"/);
  assert.equal((source.match(/childProcess.spawn\)/g)||[]).length,1);
});
test('an external Python grants its executable and libraries, never its entire installation prefix', () => {
  const {dir, config, home}=fixture();
  const prefix=path.join(dir,'python-prefix');
  const runtime=path.join(dir,'runtime','.venv');
  fs.mkdirSync(path.join(prefix,'bin'),{recursive:true});
  fs.mkdirSync(path.join(prefix,'lib','python3.14'),{recursive:true});
  fs.mkdirSync(path.join(runtime,'bin'),{recursive:true});
  fs.writeFileSync(path.join(prefix,'bin','python3'),'');
  fs.symlinkSync(path.join(prefix,'bin','python3'),path.join(runtime,'bin','python3'));
  config.vibeBin=path.join(runtime,'bin','vibe');
  try {
    const plan=policy.prepare(config,home,{platform:'linux',spawnSync:(_bin,args)=>({status:0,stdout:args.includes('--probe')?'1\n':'3.1.0\n'})});
    const ro=plan.prefix.filter((v,i,a)=>a[i-1]==='--ro');
    const canonicalPrefix=fs.realpathSync(prefix);
    assert.ok(ro.includes(path.join(canonicalPrefix,'bin','python3')));
    assert.ok(ro.includes(path.join(canonicalPrefix,'lib','python3.14')));
    assert.ok(!ro.includes(prefix));
    assert.ok(!ro.includes(path.join(prefix,'lib')));
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
for(const platform of ['darwin','win32'])test('trusted local Studio owner can run on '+platform+' with an explicit warning',()=>{
 const {dir,config,home}=fixture();config.executionScope='studio-owner';const seen=[];
 try{const p=policy.prepare(config,home,{platform,spawnSync:(bin,args)=>{seen.push({bin,args});return {status:0,stdout:'3.1.0\n'}}});assert.equal(p.confined,false);assert.equal(p.scope,'studio-owner');assert.equal(p.bin,config.vibeBin);assert.deepEqual(p.prefix,[]);assert.match(p.warning,/operating-system permissions/);assert.equal(seen.length,1);assert.deepEqual(seen[0].args,['--version']);assert.deepEqual(JSON.parse(p.env.VIBE_ENABLED_TOOLS),policy.allowedTools(config));}
 finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('a Linux Studio owner still uses Landlock when available and can fall back explicitly when unavailable',()=>{
 const {dir,config,home}=fixture();config.executionScope='studio-owner';
 try{for(const abi of [0,8]){const p=policy.prepare(config,home,{platform:'linux',spawnSync:(_b,a)=>({status:0,stdout:a.includes('--probe')?String(abi)+'\n':'3.1.0\n'})});assert.equal(p.confined,abi>0);assert.equal(Boolean(p.warning),abi===0);}}
 finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('the host grants the Studio exception only from verified author credentials and engine mode',()=>{
 const vm=require('node:vm');const s={C8O:{}};vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../../js/subagent_constructor.js'),'utf8'),s);const api=s.C8O.constructorRunner;
 for(const kind of ['managed','durable'])assert.equal(api.isStudioOwner({authenticated:true,kind,scope:'mcp:full',user:'admin'},true),true);
 for(const [auth,mode]of [[{authenticated:true,kind:'nocode',scope:'mcp:full',user:'studio'},true],[{authenticated:true,kind:'managed',scope:'mcp:full',user:'studio'},false],[{authenticated:false,kind:'managed',scope:'mcp:full'},true],[{authenticated:true,kind:'managed',scope:'mcp:readonly'},true],[{},true]])assert.equal(api.isStudioOwner(auth,mode),false);
 const source=fs.readFileSync(path.resolve(__dirname,'../../js/subagent_constructor.js'),'utf8');assert.match(source,/executionScope: host.executionScope \? host.executionScope\(\) : "shared"/);assert.doesNotMatch(source,/executionScope: (?:inputs|params)\./);
});

test('unconfined Studio owners have MCP-only tools even if raw flags ask for native files',()=>{
 const {dir,config,home}=fixture();config.executionScope='studio-owner';config.nativeFileToolsAllowed=true;
 try{const p=policy.prepare(config,home,{platform:'darwin',spawnSync:()=>({status:0,stdout:'3.1.0\n'})});
 assert.deepEqual(policy.allowedTools(config),['Convertigo_*','todo','skill']);
 assert.deepEqual(JSON.parse(p.env.VIBE_ENABLED_TOOLS),['Convertigo_*','todo','skill']);
 const text=runner.childConfig('',config);assert.match(text,/enabled_tools = \["Convertigo_\*","todo","skill"\]/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('task inputs cannot turn a shared host into a Studio owner',()=>{
 const vm=require('node:vm'),s={C8O:{}};vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../../js/subagents.js'),'utf8'),s);vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../../js/subagent_constructor.js'),'utf8'),s);
 const host={projectDir:()=>'/fixture/App',callerBearer:()=> 'fixture',vibeTemplate:()=>({home:'/fixture/template',mcpTokenEnv:'CONVERTIGO_MCP_TOKEN'}),nodePath:()=>'/fixture/node',runnerScript:()=>'/fixture/runner',vibeBin:()=>'/fixture/vibe',executionScope:()=> 'shared'};
 const p=s.C8O.constructorRunner.runner.prepare({project:'App',userId:'studio',executionScope:'studio-owner',inputs:{project:'App',executionScope:'studio-owner',nativeFileToolsAllowed:true}}, {model:'fixture',limits:{maxSteps:2,timeBudgetSec:30,maxCostUsd:1}}, {},host);
 assert.equal(p.config.executionScope,'shared');assert.equal(p.config.nativeFileToolsAllowed,undefined);
});
