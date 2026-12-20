import { includesNativeSampleDownload, releaseChecksFor } from './release-policy.mjs'
import { verifyMarkdownComparison } from './comparison-acceptance.mjs'
import { createInstalledBackupExercise, includesBackupQualification } from './backup-acceptance.mjs'
import { verifyUpdateCheck } from './update-check-acceptance.mjs'
import { verifyRegex } from './regex-acceptance.mjs'
// Runs the installed, ordinary release executable. No acceptance bridge/imports.
import { verifyTechnicalWriting } from './technical-writing-acceptance.mjs'
import { verifyPlantUmlComponent } from './plantuml-component-acceptance.mjs'
import { verifyLongCode } from './long-code-acceptance.mjs'
import { verifyInstalledMixedFences } from './mixed-fence-installed-acceptance.mjs'
import { verifyInstalledLineNumbers } from './editor-gutters-installed-acceptance.mjs'
import { verifyInstalledSampleDownload } from './sample-download-installed-acceptance.mjs'
import { verifyUbuntuPreviewSetup } from './ubuntu-preview-setup-acceptance.mjs'
import { openStagedSampleDelivery } from './staged-sample-delivery.mjs'
import { exerciseProfileRollback, profileRollbackPhases, sha256 } from './profile-rollback-acceptance.mjs'
import { tomlEditorFixture, tomlLargeRenderedFixture } from './toml-fixtures.mjs'
import { sqlHighlightFixture } from './sql-highlight-fixtures.mjs'
import { workflowSchema } from './fixtures/sql-import/workflow-schema.mjs'
import assert from 'node:assert/strict'
import { codeFixtureCases } from './code-fixtures.mjs'
import { spawn } from 'node:child_process'
import { stopOwnedApplication, processInventory, ownedDescendants } from './owned-process.mjs'
import { clickInstalledLinuxMenu } from './linux-installed-menu-input.mjs'
import { verifyNativeWorkerResponse } from './worker-response-acceptance.mjs'
import { appendFile, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir, homedir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
const root=resolve(import.meta.dirname,'..')
const rollbackPhase = process.argv[2] === '--profile-rollback' ? process.argv[3] : undefined
const online = process.argv[2] === '--update-online'
const previewSetup = process.argv[2] === '--preview-setup'
const previewWorkspace = process.env.MARKWRITER_PREVIEW_WORKSPACE
if (previewSetup) {
 assert.ok(process.argv.length === 3 && process.platform === 'linux' && process.arch === 'x64' && process.getuid() !== 0 &&
   process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
   previewWorkspace && /^\/tmp\/markwriter-preview-setup\.[A-Za-z0-9]+$/.test(previewWorkspace) &&
   process.env.MARKWRITER_PROFILE_DIR === join(previewWorkspace, 'profile') &&
   process.env.XDG_DATA_HOME === join(previewWorkspace, 'data') &&
   process.env.XDG_CONFIG_HOME === join(previewWorkspace, 'config') && process.env.MARKWRITER_BINARY === '/usr/bin/markwriter',
 'Preview setup requires an ordinary installed editor and private XDG paths on a disposable Ubuntu runner')
} else if (online) {
 assert.equal(process.argv.length, 3, 'Online discovery is a separate journey')
 assert.ok(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted',
   'Online update discovery requires a disposable hosted runner')
 assert.ok(process.env.MARKWRITER_PUBLIC_VERSION && !process.env.MARKWRITER_STAGED_SAMPLE_SCENARIO,
   'Supply the expected public version outside the staged sample proxy')
} else if (process.argv.length > 2) {
 assert.ok(profileRollbackPhases.includes(rollbackPhase) && process.argv.length === 4 && process.env.MARKWRITER_ROLLBACK_WORKSPACE &&
   process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted',
 'Profile rollback requires a dedicated workspace on a disposable hosted runner')
}
const journey = rollbackPhase ? 'profile-rollback' : online ? 'update-online' : previewSetup ? 'ubuntu-preview-setup' : ''
const artifacts = join(root, 'package-acceptance-results', journey)
const diagnostics = rollbackPhase ? join(artifacts, rollbackPhase) : artifacts
const fixture=await mkdtemp(join(previewSetup ? previewWorkspace : tmpdir(),'markwriter-installed-'))
if (online) {
 const isolated = await mkdtemp(join(tmpdir(), 'markwriter-update-online-'))
 await writeFile(join(isolated, 'preferences.json'), JSON.stringify({ version: 1, config: { automaticUpdateChecks: false } }), { flag: 'wx' })
 process.env.MARKWRITER_PROFILE_DIR = isolated
}
const profile=process.env.MARKWRITER_PROFILE_DIR
assert.ok(profile && resolve(profile)===profile,'Explicit isolated production profile required')
await mkdir(diagnostics,{recursive:true}); await mkdir(profile,{recursive:true})
if (previewSetup) {
 await writeFile(join(profile, 'preferences.json'),
   JSON.stringify({ version: 1, config: { automaticUpdateChecks: false } }), { flag: 'wx' })
}
const binary=process.env.MARKWRITER_BINARY; assert.ok(binary,'Installed binary path required')
const { version } = JSON.parse(await readFile(join(root, 'src-tauri/tauri.conf.json'), 'utf8'))
const nativeSamples = !journey && includesNativeSampleDownload(version)
const delivery = nativeSamples && await openStagedSampleDelivery(version,
 join(artifacts, 'sample-pack', `MarkWriter-${version}-samples.zip`), join(artifacts, 'sample-pack', 'SHA256SUMS'))
const source='# Installed package\n\nA paragraph with **same** and a [link](https://example.invalid).\n\n```mermaid\nflowchart LR\n A --> B\n```\n\n```dot\ndigraph {rankdir=LR; a [label=" a ",shape=box]; a -> b}\n```\n\n~~~~graphviz\ndigraph { offline -> ready }\n~~~~\n\n| Key | Value |\n| --- | --- |\n| one | two |\n'
const original=join(fixture,'original.md'), saved=join(fixture,'saved.md'), exported=join(fixture,'export.html')
await writeFile(original,source)
const driver=spawn(join(homedir(),'.cargo','bin',`tauri-driver${process.platform==='win32'?'.exe':''}`),['--port','4444','--native-port','4445',...(process.env.MARKWRITER_NATIVE_DRIVER?['--native-driver',process.env.MARKWRITER_NATIVE_DRIVER]:[])],{stdio:['ignore','pipe','pipe'],detached:process.platform!=='win32',env:delivery ? delivery.env : process.env})
let log='',session,launchError;driver.on('error',e=>launchError=e)
for(const stream of [driver.stdout,driver.stderr])stream.on('data',c=>log=(log+c).slice(-30000))
async function request(method,path,body){const r=await fetch('http://127.0.0.1:4444'+path,{method,headers:{'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(60000)});const v=await r.json();if(!r.ok||v.value?.error)throw new Error(JSON.stringify(v));return v.value}
const run=(script,...args)=>request('POST',`/session/${session}/execute/sync`,{script,args})
async function wait(check,name,timeout=30000){const end=Date.now()+timeout;let error;while(Date.now()<end){if(launchError)throw launchError;try{const v=await check();if(v)return v}catch(e){error=e}await delay(100)}throw new Error('Timed out: '+name+(error?': '+error:''))}
async function click(xpath){const e=await request('POST',`/session/${session}/element`,{using:'xpath',value:xpath});await request('POST',`/session/${session}/element/${e['element-6066-11e4-a52e-4f735466cecf']}/click`,{})}
const clickViewport = (id, { x, y }) => request('POST', `/session/${session}/actions`, { actions: [{
 type: 'pointer', id, parameters: { pointerType: 'mouse' },
 actions: [{ type: 'pointerMove', duration: 0, origin: 'viewport', x, y },
   { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }],
}] })
async function closeMenu(){
 // Exercise outside-click dismissal using real pointer input at a viewport
 // edge; the overlay center can overlap the dropdown at 800px.
 const point=await run('return {x:innerWidth-8,y:innerHeight-8}')
 await clickViewport('menu-dismiss',point)
 await wait(()=>run('return !document.querySelector(".menu-overlay,.menu-dropdown")'),'ordinary menu dismissed by outside click')
}
async function clickLinuxMenu(xpath, label) {
 let initial, observed
 const native = {}
 try {
  const observe = (requireHover = false) => wait(async () => {
   observed = await run(`
    const target = document.evaluate(arguments[0], document, null, XPathResult.FIRST_ORDERED_NODE_TYPE).singleNodeValue;
    const inert = !!target?.closest('[inert]');
    const modal = document.querySelector('dialog[open]')?.getAttribute('aria-label') ?? null;
    const dialogOpen = !!document.querySelector('dialog[open]');
    const rect = target?.getBoundingClientRect();
    const x = rect ? Math.floor(rect.left + rect.width / 2) : -1;
    const y = rect ? Math.floor(rect.top + rect.height / 2) : -1;
    const hit = document.elementFromPoint(x, y);
    const hitTarget = !!target && (target === hit || target.contains(hit));
    const animating = !!target?.closest('.menu-dropdown')?.getAnimations()
      .some(animation => animation.pending || animation.playState === 'running');
    const ready = !!target && !inert && !dialogOpen && !target.disabled &&
      rect.width > 0 && rect.height > 0 && hitTarget && !animating;
    return { x, y, width: innerWidth, height: innerHeight, scale: devicePixelRatio,
      title: [...(document.querySelector('.document-title .title')?.textContent || 'MarkWriter')].slice(0, 240).join(''),
      hovered: !!target?.matches(':hover'), ready, inert, modal, dialogOpen, animating, hitTarget,
      found: !!target, disabled: target?.disabled, focus: document.hasFocus(),
      hitClass: hit?.getAttribute('class'), activeTab: document.querySelector('[role=tab][aria-selected=true]')?.textContent.trim(),
      openMenu: document.querySelector('.menu-trigger.active')?.textContent.trim() };`, xpath)
   initial ??= observed
   return observed.ready && (!requireHover || observed.hovered) && observed
  }, 'ready Ubuntu menu control: ' + label, 5000)
  await clickInstalledLinuxMenu({ driverPid: driver.pid, binary, observe, evidence: native })
  if (!initial.ready || !initial.focus || native.activeBefore !== native.window) {
   await appendFile(join(diagnostics, 'ubuntu-menu-readiness.jsonl'), JSON.stringify({ label, initial, observed, native }) + '\n')
  }
 } catch (error) {
  await writeFile(join(diagnostics, 'ubuntu-menu-failure.json'), JSON.stringify({ label, xpath, initial, observed, native }, null, 2))
  throw error
 }
}
async function menu(name,option){
 const trigger = `//button[normalize-space(.)="${name}"]`
 const entry = `//button[normalize-space(.)="${option}" or .//span[normalize-space(.)="${option}"]]`
 if(process.platform==='linux'){
  const linuxTrigger = `//button[contains(concat(" ",normalize-space(@class)," ")," menu-trigger ") and normalize-space(.)="${name}"]`
  const linuxEntry = `${linuxTrigger}/following-sibling::div[contains(concat(" ",normalize-space(@class)," ")," menu-dropdown ")]${entry}`
  await clickLinuxMenu(linuxTrigger,name+' → '+option+' (trigger)')
  await clickLinuxMenu(linuxEntry,name+' → '+option)
 } else {
  await click(trigger)
  await click(entry)
 }
}
async function newDocument(){
 const previous=await run('return document.querySelector("[data-active=true]")?.getAttribute("data-document-id")')
 await menu('File','New')
 await wait(()=>run('const id=document.querySelector("[data-active=true]")?.getAttribute("data-document-id");return !!id&&id!==arguments[0]',previous),'new native document visible before editor interaction')
}
async function dialog(path, sampleAction){await new Promise((res,rej)=>{const p=spawn(process.platform==='win32'?'pwsh':'bash',process.platform==='win32'?['-NoProfile','-File',join(root,'tools/package-dialog-windows.ps1'),'-Path',path,...(sampleAction?['-SampleAction',sampleAction]:[])]:[join(root,'tools/package-dialog-linux.sh'),path,...(sampleAction?[sampleAction]:[])],{stdio:['ignore','pipe','pipe'],env:rollbackPhase||previewSetup?{...process.env,MARKWRITER_PACKAGE_DIALOG_EVIDENCE:diagnostics}:process.env});let text='';p.stdout.on('data',c=>text+=c);p.stderr.on('data',c=>text+=c);p.on('error',rej);p.on('exit',code=>code===0?res():rej(new Error('OS dialog automation failed: '+text)))})}
const typeNativeKey = value => request('POST', `/session/${session}/actions`, { actions: [{
  type: 'key', id: 'mixed-fence-typing', actions: [{ type: 'keyDown', value }, { type: 'keyUp', value }],
}] })
async function mode(markdown){
 // A new tab's editor commits before its passive mode notification updates the
 // shared toolbar. Observe both surfaces settled before deciding to toggle.
 await wait(()=>run(`const s=document.querySelector('button[role=switch]'),a=document.querySelector('[data-active=true]');if(!s||!a)return false;const m=s.getAttribute('aria-checked')==='true',e=a.querySelector(m?'.cm-content':'.tiptap');return !!e&&e.getBoundingClientRect().height>0`),'active editor and toolbar mode agree')
 const current=await run(`return document.querySelector('button[role=switch]').getAttribute('aria-checked')==='true'`)
 if(current!==markdown)await click('//button[@role="switch"]')
 await wait(()=>run(`const s=document.querySelector('button[role=switch]'),e=document.querySelector(arguments[0]);return s.getAttribute('aria-checked')===String(arguments[1])&&!!e&&e.getBoundingClientRect().height>0`,markdown?'[data-active=true] .cm-content':'[data-active=true] .tiptap',markdown),'editor mode')
}
async function diagrams(){await wait(()=>run('return document.querySelectorAll("[data-active=true] .markwriter-preview svg").length===3'),'offline Mermaid and DOT Preview')}
async function openDocument(path,title){
 const expectedPath=process.platform==='linux'?await realpath(path):null
 await menu('File','Open...');await dialog(path)
 await wait(()=>run(`const tab = document.querySelector('[role=tab][aria-selected=true]');
   return tab?.textContent.includes(arguments[0]) && (!arguments[1] || tab.title === arguments[1]);`,
   title,expectedPath),'ordinary OS Open '+title)
}
async function closeCurrentDocument(){
 const id=await run('return document.querySelector("[data-active=true]")?.getAttribute("data-document-id")')
 await menu('File','Close Tab')
 await wait(()=>run('return document.querySelector("[data-active=true]")?.getAttribute("data-document-id")!==arguments[0]',id),'view-only code tab closes cleanly')
}
async function verifyNewRenderedBlockInput() {
 const initial = '# Sample title\n\n'
 const scenarios = [
  { name: 'Heading 2', dropdown: true, selector: 'h2', markdown: '## Ok' },
  { name: 'Numbered List', selector: 'ol li', markdown: '1.  Ok' },
  { name: 'Bullet List', selector: 'ul li', markdown: '-   Ok' },
  { name: 'Code Block', dropdown: true, selector: 'pre code', markdown: '```\nOk\n```' },
 ]
 for (const [index, scenario] of scenarios.entries()) {
  const title = `new-rendered-block-${index + 1}.md`
  const path = join(fixture, title)
  await writeFile(path, initial)
  await openDocument(path, title)
  await mode(false)
  assert.equal(await run(`
    const editor = document.querySelector('[data-active=true] .tiptap');
    const title = editor.querySelector('h1')?.firstChild;
    if (title?.nodeValue !== 'Sample title') return false;
    editor.focus();
    getSelection().collapse(title, title.length);
    return true;`), true)
  await typeNativeKey('\uE007')
  await wait(() => run(`return !!document.querySelector('[data-active=true] .tiptap > h1 + p')`), 'split the installed WYSIWYG title')
  if (scenario.dropdown) {
   await click('//button[@title="Headings"]')
   await click(`//button[normalize-space(.)="${scenario.name}"]`)
  } else {
   await click(`//button[@title="${scenario.name}"]`)
  }
  const check = text => wait(() => run(`
    const active = document.querySelector('[data-active=true]');
    const block = active.querySelector('.tiptap ' + arguments[0]);
    const selection = getSelection();
    return block?.textContent === arguments[1] && block.isContentEditable &&
      document.activeElement === block.closest('.tiptap') && selection.isCollapsed &&
      block.contains(selection.anchorNode) &&
      !active.querySelector('[aria-label="Review Markdown formatting"]');`, scenario.selector, text), `${scenario.name} accepts ${text} without formatting review`)
  await check('')
  await typeNativeKey('O')
  await check('O')
  await typeNativeKey('k')
  await check('Ok')
  await mode(true)
  await menu('File', 'Save')
  await wait(async () => await readFile(path, 'utf8') === initial + scenario.markdown + '\n\n', `${scenario.name} saves exact Markdown after mode change`)
  await closeCurrentDocument()
 }
 return scenarios.map(scenario => scenario.name)
}
async function codePresentation(code,highlighted,markdown,label){
 await mode(markdown)
 await wait(()=>run(`const active=document.querySelector('[data-active=true]'),text=active?.querySelector(arguments[2]?' .markwriter-preview pre code':' .tiptap pre code'),editor=active?.querySelector(arguments[2]?'.cm-content':'.tiptap pre code');return !!text&&!!editor&&text.textContent.replace(/\\n$/,'')===arguments[0]&&!!text.querySelector('[class*=hljs-]')===arguments[1]&&!!editor.querySelector('[class*=hljs-]')===arguments[1]`,code,highlighted,markdown),label)
 assert.equal(await run('return typeof window.__codeExecuted'),'undefined','Highlighted escaped code must remain inert')
}
async function syntaxHighlighting(enabled,surface){
 const current=await run('return document.querySelector("button[aria-label=\\"Syntax highlighting\\"]").getAttribute("aria-pressed")==="true"')
 if(current!==enabled){if(surface==='menu')await menu('View','Syntax highlighting');else await click('//button[@aria-label="Syntax highlighting"]')}
 await wait(()=>run('return document.querySelector("button[aria-label=\\"Syntax highlighting\\"]").getAttribute("aria-pressed")===String(arguments[0])',enabled),'ordinary syntax toolbar preference')
 await click('//button[normalize-space(.)="View"]')
 assert.equal(await run(`return [...document.querySelectorAll('button[role=menuitemcheckbox]')]
  .find(button => button.firstElementChild?.textContent === 'Syntax highlighting')?.getAttribute('aria-checked')`),String(enabled),'View and toolbar syntax controls agree')
 await closeMenu()
}
async function themeChoice(name){
 await menu('View',name)
 await wait(()=>run('return (document.documentElement.getAttribute("data-theme")||"system")===arguments[0]',name==='Auto'?'system':name.toLowerCase()),'ordinary '+name+' theme')
 await click('//button[normalize-space(.)="View"]')
 assert.deepEqual(await run('return [...document.querySelectorAll("button[role=menuitemradio][aria-checked=true]")].map(e=>e.querySelector("span").textContent)'),[name],'Exclusive theme menu selection')
 await closeMenu()
 const style=await run(`const toolbar=document.querySelector('.toolbar'),s=getComputedStyle(toolbar),dark=arguments[0]==='Dark'||arguments[0]==='Auto'&&matchMedia('(prefers-color-scheme: dark)').matches;return {theme:arguments[0],dark,background:s.backgroundColor,expectedBackground:dark?'rgb(45, 45, 45)':'rgb(248, 249, 250)',text:s.color,expectedText:dark?'rgb(255, 255, 255)':'rgb(33, 37, 41)',fontBackground:getComputedStyle(toolbar.querySelector('select')).backgroundColor,expectedFontBackground:dark?'rgb(26, 26, 26)':'rgb(255, 255, 255)'}`,name)
 assert.equal(style.background,style.expectedBackground,'Toolbar follows '+name+' theme')
 assert.equal(style.text,style.expectedText,'Toolbar text follows '+name+' theme')
 assert.equal(style.fontBackground,style.expectedFontBackground,'Toolbar font picker follows '+name+' theme')
 return style
}
async function launch(){session=(await request('POST','/session',{capabilities:{alwaysMatch:{'tauri:options':{application:binary}}}})).sessionId;await request('POST',`/session/${session}/timeouts`,{script:30000});await wait(()=>run('return !!document.querySelector("button[role=switch]")'),'production startup');assert.equal(await run('return typeof window.__MARKWRITER_ACCEPTANCE__'),'undefined','No bridge in installed package')}
async function restartOwnedApplication() {
  const pid = await stopOwnedApplication(driver.pid, binary)
  const previousSession = session
  await request('DELETE', `/session/${previousSession}`).catch(() => {})
  session = undefined
  await launch()
  assert.notEqual(session, previousSession, 'Restart uses a new installed WebDriver session')
  return pid
}
const viewFixture = join(fixture, 'viewport.md')
await writeFile(viewFixture, '# Start of viewport fixture\n\n' +
  Array.from({ length: 160 }, (_, index) => 'Paragraph ' + index + '\n\n').join('') + 'End of viewport fixture\n')
const renderedScroll = () => run(
  'const editor=document.querySelector("[data-active=true] .tiptap");const scroller=editor?.parentElement?.parentElement;' +
  'if(!editor?.textContent.includes("End of viewport fixture")||!scroller||scroller.scrollHeight-scroller.clientHeight<1400)return null;' +
  'return scroller.scrollTop')
let renderedReadingPosition
async function verifyViewport(firstOpen) {
 await openDocument(viewFixture, 'viewport.md')
 await mode(false)
 await wait(async()=>await renderedScroll()!==null,'rendered viewport fixture has a scrollable layout')
 if(firstOpen){
  assert.equal(await renderedScroll(),0,'First native Open starts at the top of the document')
  // Use native navigation so focus changes and viewport movement match a reader.
  await click('//*[@data-active="true"]//h1[normalize-space(.)="Start of viewport fixture"]')
  await request('POST',`/session/${session}/actions`,{actions:[{type:'key',id:'reading',
    actions:[{type:'keyDown',value:'\uE00F'},{type:'keyUp',value:'\uE00F'}]}]})
  let prior
  renderedReadingPosition=await wait(async()=>{
   const top=await renderedScroll()
   const settled=top>100&&Math.abs(top-prior)<4
   prior=top
   return settled&&top
  },'ordinary Page Down scroll settled')
 } else {
  await wait(async()=>Math.abs(await renderedScroll()-renderedReadingPosition)<4,'reopened native document restores the rendered position')
 }
 await closeCurrentDocument()
 if(firstOpen) await wait(async()=>{
  const workspace=JSON.parse(await readFile(join(profile,'workspace.json'),'utf8'))
  const record=workspace.fileViews?.find(file=>file.path.endsWith('viewport.md'))
  return Math.abs(record?.viewState.renderedScroll-renderedReadingPosition)<4
 },'closed rendered reading position persisted')
}
async function verifyWrappedSourceViewport() {
 const path = join(fixture, 'wrapped-viewport.md')
 await writeFile(path, Array.from({ length: 900 }, (_, index) => 'wrapped-token-' + index).join(' '))
 await openDocument(path, 'wrapped-viewport.md')
 await mode(true)
 const scroller = (target = null) => run(
  'const e=document.querySelector("[data-active=true] .cm-scroller");if(!e||e.scrollHeight-e.clientHeight<1200)return null;' +
  'if(arguments[0]!==null)e.scrollTop=arguments[0];return e.scrollTop', target)
 await wait(async()=>await scroller()!==null,'one logical source line wraps to a scrollable layout')
 assert.ok(await scroller()<2,'New wrapped source opens at the top')
 await scroller(1000)
 await wait(async()=>Math.abs(await scroller()-1000)<16,'ordinary wrapped source scrolled')
 await closeCurrentDocument()
 const record = await wait(async()=>{
  const snapshot=JSON.parse(await readFile(join(profile,'workspace.json'),'utf8'))
  return snapshot.fileViews?.find(file=>file.path.endsWith('wrapped-viewport.md'))
 },'closed wrapped-source position persisted')
 assert.ok(record.sourceViewportAnchor>0,'Wrapped row requires a position inside the logical line')
 await openDocument(path, 'wrapped-viewport.md')
 await mode(true)
 await wait(async()=>Math.abs(await scroller()-record.viewState.sourceScroll)<36,'reopened wrapped source stays at the same reading position')
 await closeCurrentDocument()
}
async function verifyDesktopViewControls() {
 const path = join(fixture, 'desktop-view-controls.md')
 const original = '# Desktop View controls\r\n\r\nExact source.\r\n'
 await writeFile(path, original)
 await openDocument(path, 'desktop-view-controls.md')
 const focus = selector => wait(() => run(
  'const e=document.activeElement;return e?.matches(arguments[0]) && e.getBoundingClientRect().height>0', selector), selector + ' focus')
 const dirty = () => run('return !!document.querySelector("[role=tab][aria-selected=true] [aria-label=Unsaved]")')
 // Read the actual native flags. Windows can restore a different viewport
 // than WebDriver requested when resizing against the desktop work area.
 const stateHistory = {}
 const expectWindowState = (phase, maximized, fullscreen) => wait(async () => {
  const state = await run(`
   const window = globalThis;
   const { invoke } = window.__TAURI_INTERNALS__;
   return Promise.all([invoke('plugin:window|is_maximized', {label:'main'}),
     invoke('plugin:window|is_fullscreen', {label:'main'})]).then(([maximized, fullscreen]) =>
     ({maximized, fullscreen, width:innerWidth, height:innerHeight}));`)
  stateHistory[phase] = state
  await writeFile(join(artifacts, 'desktop-view-window.json'), JSON.stringify(stateHistory, null, 2))
  return state.maximized === maximized && state.fullscreen === fullscreen
 }, phase)
 await menu('View', 'Source'); await focus('.cm-content')
 assert.equal(await run('return document.querySelector("[data-active=true] .markwriter-preview").getBoundingClientRect().height'), 0)
 await run(`return document.execCommand('insertText',false,'Dirty ')`)
 await wait(dirty, 'ordinary Source edit makes tab dirty')
 await verifyMarkdownComparison({ menu, run, wait, click })
 await menu('View', 'Preview'); await focus('.markwriter-preview')
 await wait(() => run(`return document.activeElement.textContent.includes('Dirty') &&
  document.querySelector('[data-active=true] .cm-content').getBoundingClientRect().height===0`), 'read-only Preview renders unsaved change')
 await click('//button[normalize-space(.)="View"]')
 assert.equal(await run(`return document.querySelector('.menu-dropdown button[aria-pressed=true] span').textContent`), 'Preview')
 await closeMenu()
 await menu('View', 'Split'); await focus('.cm-content')
 await wait(() => run(`return document.querySelector('[data-active=true] .markwriter-preview').getBoundingClientRect().height>0`), 'Split displays both panes')
 await expectWindowState('initial window', false, false)
 await click('//button[normalize-space(.)="Window"]')
 await wait(() => run(`return [...document.querySelectorAll('.menu-dropdown button')].some(b=>!b.disabled&&b.textContent.includes('Enter Full Screen'))`), 'enabled Window fullscreen')
 assert.equal(await run(`return [...document.querySelectorAll('.menu-dropdown button')].find(b=>b.textContent.trim()==='Minimize').disabled`), false)
 await click('//button[normalize-space(.)="Maximize / Restore"]')
 await expectWindowState('native maximize', true, false)
 await focus('.cm-content')
 await menu('Window', 'Maximize / Restore')
 await expectWindowState('native restore', false, false)
 await menu('Window', 'Enter Full Screen')
 await expectWindowState('native fullscreen', false, true)
 await click('//button[normalize-space(.)="Window"]')
 await wait(() => run(`return [...document.querySelectorAll('.menu-dropdown button')].some(b=>!b.disabled&&b.textContent.includes('Exit Full Screen'))`), 'fullscreen menu offers exit')
 await click('//button[normalize-space(.)="Exit Full Screen" or .//span[normalize-space(.)="Exit Full Screen"]]')
 await expectWindowState('native fullscreen exit', false, false)
 // Press the production shortcut from the editor with the X11/Windows driver.
 const f11 = () => request('POST', `/session/${session}/actions`, { actions: [{ type: 'key', id: 'fullscreen', actions: [
  { type: 'keyDown', value: '\uE03B' }, { type: 'keyUp', value: '\uE03B' },
 ] }] })
 await focus('.cm-content'); await f11()
 await expectWindowState('F11 enters fullscreen from editor focus', false, true)
 await f11()
 await expectWindowState('F11 exits fullscreen', false, false)
 assert.equal(await dirty(), true)
 await menu('Edit', 'Undo')
 await wait(async () => !(await dirty()), 'source Undo after ordinary view/window commands')
 assert.deepEqual(await readFile(path), Buffer.from(original))
 await closeCurrentDocument()
}
async function verifyLargeSqlImport() {
 const sql=workflowSchema(), sqlBytes=Buffer.byteLength(sql)
 const sqlPath=join(fixture,'workflow-schema.sql'), notesPath=join(fixture,'workflow-notes.md')
 const notes='# Workflow notes\n\nThis document keeps its original spacing.'
 assert.ok(sqlBytes>100*1024 && sqlBytes<=128*1024,'Fixture exercises the new SQL input range')
 await writeFile(sqlPath,sql)
 await writeFile(notesPath,notes)
 await openDocument(notesPath,'workflow-notes.md')
 await mode(true)
 await menu('Insert','Import SQL DDL…')
 const dialogQuery='dialog[open][aria-label="Import SQL as DBML"]'
 await wait(()=>run('return !!document.querySelector(arguments[0])',dialogQuery),'SQL import modal')
 await run(`const select=document.querySelector(arguments[0]+' select');select.value='postgresql';select.dispatchEvent(new Event('change',{bubbles:true}))`,dialogQuery)
 await click('//dialog[@aria-label="Import SQL as DBML"]//button[normalize-space(.)="Choose SQL file…"]')
 const started=performance.now()
 await dialog(sqlPath)
 const preview=await wait(()=>run(`const modal=document.querySelector(arguments[0]), dbml=modal?.querySelector('textarea'), alert=modal?.querySelector('[role=alert]');return dbml?{dbml:dbml.value, warnings:modal.querySelectorAll('li').length}:alert?{error:alert.textContent}:null`,dialogQuery),'large SQL conversion result')
 const pickerAndConversionMs=Math.round(performance.now()-started)
 assert.ok(preview.dbml,preview.error)
 assert.match(preview.dbml,/^Table public\.training \{/m,'Conversion reaches the final table')
 assert.match(preview.dbml,/^  summary "varchar\(255\)" \[not null\]$/m,'Conversion reaches the final field')
 assert.equal(preview.warnings,380)
 await click('//dialog[@aria-label="Import SQL as DBML"]//button[normalize-space(.)="Append DBML"]')
 const appended=await wait(()=>run(`const modal=document.querySelector(arguments[0]), error=modal?.querySelector('[role=alert]');return error?{error:error.textContent}:!modal&&[...document.querySelectorAll('[data-active=true] .markwriter-preview [data-type=dbml] svg text')].some(label=>label.textContent==='training')?{rendered:true}:null`,dialogQuery),'appended DBML diagram')
 assert.equal(appended.rendered,true,appended.error)
 const expected=notes+'\n\n```dbml\n'+preview.dbml.trimEnd()+'\n```\n'
 await menu('File','Save')
 await wait(async()=>await readFile(notesPath,'utf8')===expected,'appended DBML saved exactly')
 await menu('Edit','Undo')
 await wait(()=>run('return !document.querySelector("[data-active=true] .markwriter-preview [data-type=dbml]")'),'one Undo removes only the appended diagram')
 await menu('File','Save')
 await wait(async()=>await readFile(notesPath,'utf8')===notes,'one Undo restores saved destination bytes')
 assert.equal(await readFile(sqlPath,'utf8'),sql,'Native SQL import leaves the source file intact')
 await closeCurrentDocument()
 await writeFile(join(artifacts,'large-sql-import-evidence.json'),JSON.stringify({
  sqlBytes,dbmlBytes:Buffer.byteLength(preview.dbml),warnings:preview.warnings,pickerAndConversionMs,
 },null,2))
}

const backups = includesBackupQualification(version) ? createInstalledBackupExercise({
 profile, dir: fixture, artifacts, binary, run, wait, menu, click, dialog, mode, open: openDocument, close: closeCurrentDocument,
}) : undefined
const cases=[]
const alpha3CodeCases=[],alpha3Themes=[]
let renderedBlockInput
let actualWebviewPaths=[],workerPolicy
async function verifyInstalledSamples(version) {
 const dir = join(artifacts, 'sample-pack')
 const path = join(dir, 'source-fidelity.md')
 const bytes = await readFile(path)
 const archive = await readFile(join(dir, `MarkWriter-${version}-samples.zip`))
 assert.deepEqual(bytes, await readFile(join(root, 'tools/fixtures/source-fidelity/installed.input.md')))
 await menu('Help', 'User Guide')
 await wait(() => run('return document.querySelector(".help-dialog[open]")?.textContent.includes("A guide available offline")'), 'native offline User Guide')
 await run(`const input = document.querySelector(".help-dialog input[type=search]");
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, arguments[0]);
   input.dispatchEvent(new Event("input", { bubbles: true }))`, nativeSamples ? 'download sample files' : 'download sample documents')
 await wait(() => run(`return document.querySelector(".help-dialog [aria-live=polite]")?.textContent.trim() === "1 topic found"
   && (arguments[0] ? document.querySelector(".help-dialog article")?.textContent.includes("Download Sample Files")
     : [...document.querySelectorAll(".help-dialog article button")]
       .some(button => button.textContent.trim() === "Download sample documents" && !button.disabled))`, nativeSamples), 'download guidance exposed by Help search')
 await click('//dialog[contains(@class,"help-dialog")]//button[normalize-space(.)="Close"]')
 await openDocument(path, 'source-fidelity.md')
 const copy = join(fixture, 'sample-copy.md')
 await menu('File', 'Save As...')
 await dialog(copy)
 await wait(async () => (await readFile(copy).catch(() => null))?.equals(bytes), 'Save As preserves extracted sample bytes')
 await closeCurrentDocument()
 await writeFile(join(artifacts, 'sample-help.json'), JSON.stringify({
  passed: true, source: process.env.GITHUB_SHA, version, fixtureSha256: sha256(bytes), archiveSha256: sha256(archive),
 }) + '\n')
}

async function installedUpdates(network) {
 return verifyUpdateCheck({
  dir: fixture, artifacts, binary, version, network, publicVersion: online ? process.env.MARKWRITER_PUBLIC_VERSION : undefined,
  run, click, menu, mode, open: openDocument, wait, request, session,
  saveAs: async path => { await menu('File', 'Save As...'); await dialog(path) },
  save: () => menu('File', 'Save'),
 })
}

async function verifyInstalledPackage(){
 await verifyDesktopViewControls(); cases.push('View menu compares CRLF saved/current Markdown in side-by-side and full unified layouts'); cases.push('dirty Source, read-only Preview and Split focus, maximize/restore, fullscreen menu and F11, and byte-exact Undo')
 await verifyViewport(true); await verifyViewport(false); cases.push('first Open at top and closed-tab viewport restored')
 await verifyWrappedSourceViewport(); cases.push('wrapped Markdown source reopens within the same logical line')
 if(process.platform==='win32'){
   const rows=ownedDescendants(await processInventory(),driver.pid)
   actualWebviewPaths=[...new Set(rows.filter(p=>p.path?.toLowerCase().endsWith('msedgewebview2.exe')).map(p=>p.path))]
   assert.ok(actualWebviewPaths.length,'Actual launched WebView process must be observed')
   assert.ok(actualWebviewPaths.every(p=>p.toLowerCase()===process.env.MARKWRITER_WEBVIEW_RUNTIME?.toLowerCase()),'Actual WebView must match driver baseline and firewall restriction')
 }
 await menu('Help','About MarkWriter');const version=JSON.parse(await readFile(join(root,'frontend/package.json'),'utf8')).version
 assert.ok(await run('return document.querySelector("dialog[open]").textContent.includes(arguments[0])','Version '+version));assert.ok(await run(`return document.querySelector('dialog[open]').textContent.includes("This program was completely built using vibe coding under the direction of 'Richie'.")`));await click('//dialog//button[normalize-space(.)="Close"]');cases.push('installed native/bundled About and credit')
 if (version.startsWith('2.31.') || nativeSamples) {
  await verifyInstalledSamples(version)
  cases.push('offline User Guide search and exact Save As of an extracted sample')
 }
 if (delivery) cases.push(await verifyInstalledSampleDownload({
  version, artifacts, dir: fixture, executable: binary, delivery, menu, click, run, wait,
  sampleDialog: (action, path) => dialog(path, action),
 }))
 if (includesNativeSampleDownload(version)) cases.push(await verifyInstalledLineNumbers({
  root, artifacts, dir: fixture, executable: binary, run, wait, menu,
  open: openDocument, close: closeCurrentDocument, screenshot: () => request('GET', `/session/${session}/screenshot`),
  saveAs: async path => { await menu('File', 'Save As...'); await dialog(path) },
 }))
 if (releaseChecksFor(version).renderedBlockInput) {
  renderedBlockInput = await verifyNewRenderedBlockInput()
  cases.push('ordinary installed WYSIWYG toolbar heading, numbered list, bullet list and code block accept continued typing and save exact Markdown')
 }
 await menu('File','Open...');await dialog(original);await wait(()=>run('return document.querySelector("[role=tab][aria-selected=true]")?.textContent.includes("original.md")'),'native document after OS Open');await mode(true);await diagrams();cases.push('ordinary OS Open dialog and offline diagrams')
 workerPolicy=await verifyNativeWorkerResponse(request,session,join(root,'frontend/dist/assets'));cases.push('installed production worker response bytes, MIME and exact CSP')
 await run(`const text=document.querySelector('[data-active=true] .markwriter-preview [data-mw-text]').firstChild,range=document.createRange();range.setStart(text,0);range.setEnd(text,3);getSelection().removeAllRanges();getSelection().addRange(range)`)
 await click('(//*[@data-active="true"]//*[@data-type="dot"]/*[local-name()="svg"])[1]');await wait(()=>run(`return document.querySelector('[data-active=true] .markwriter-preview [data-type=dot]')?.closest('[data-mw-block]')?.classList.contains('correspondence-block')`),'DOT click selects source block after prior Preview text selection');cases.push('DOT Preview source correspondence after native text selection')
 for(let i=0;i<3;i++){await mode(false);await wait(()=>run('return document.querySelectorAll("[data-active=true] .tiptap [data-type=dot] svg").length===2'),'opaque DOT nodes');await mode(true);await diagrams()}
 await menu('File','Save As...');await dialog(saved);await wait(async()=>await readFile(saved,'utf8').catch(()=>null)===source,'byte-identical ordinary Save As');cases.push('mode cycles and exact native Save As')
 await menu('Edit','Replace...');await wait(()=>run('return !!document.querySelector("[role=search]")'),'source Find')
 // Exercise actual controlled inputs; replace source once, then undo as one operation.
 await run(`for(const [index,text] of [[0,'same'],[1,'changed']]){const e=document.querySelectorAll('[role=search] textarea')[index];Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,text);e.dispatchEvent(new Event('input',{bubbles:true}))}`)
 await wait(()=>run('return document.querySelector("[role=search] output").textContent.includes("1 match")'),'source search result');await click('//button[normalize-space(.)="Replace All"]');await click('//button[normalize-space(.)="Close Find"]');await menu('File','Save');await wait(async()=>await readFile(saved,'utf8')===source.replace('same','changed'),'native changed revision save');await menu('Edit','Undo');await menu('File','Save');await wait(async()=>await readFile(saved,'utf8')===source,'native Undo save');cases.push('source Find Replace All saved change then one Undo saved restoration')
 await mode(false);await menu('Edit','Find...');await wait(()=>run('return document.querySelector("[role=search] output").textContent.includes("1 match")'),'rendered Find');await click('//button[normalize-space(.)="Close Find"]');cases.push('rendered Find')
 await menu('File','Export as HTML...');await dialog(exported);await wait(async()=>!!(await readFile(exported,'utf8').catch(()=>null)),'ordinary Export dialog');const html=await readFile(exported,'utf8');assert.equal((html.match(/<svg\b/g)??[]).length,3);assert.ok(!/<script|data-mw-|data-chart|data-source-fence|javascript:/.test(html));cases.push('ordinary OS Export dialog and static sanitized SVG')
 const dbmlText=await readFile(join(root,'tools/fixtures/dbml-2.7.md'),'utf8')
 const dbmlPath=join(fixture,'schema.md'),dbmlSaved=join(fixture,'schema-copy.md'),dbmlExport=join(fixture,'schema.html')
 await writeFile(dbmlPath,dbmlText);await openDocument(dbmlPath,'schema.md')
 const dbmlPolicy=await verifyNativeWorkerResponse(request,session,join(root,'frontend/dist/assets'),'dbml')
 await writeFile(join(artifacts,'dbml-worker-policy.json'),JSON.stringify(dbmlPolicy,null,2))
 await mode(true)
 await wait(()=>run('return document.querySelector("[data-active=true] .markwriter-preview [data-type=dbml] svg")?.textContent.includes("Länderkennung")'),'installed DBML Preview composite endpoint')
 await mode(false)
 await wait(()=>run('return !!document.querySelector("[data-active=true] .tiptap [data-type=dbml] svg")'),'installed rendered DBML atom')
 await menu('File','Save As...');await dialog(dbmlSaved)
 await wait(async()=>await readFile(dbmlSaved,'utf8').catch(()=>null)===dbmlText,'DBML exact native Save As')
 await wait(()=>run('return document.querySelector("[role=tab][aria-selected=true]")?.textContent.includes("schema-copy.md")'),'DBML Save As adopted captured path')
 await menu('File','Export as HTML...');await dialog(dbmlExport)
 const dbmlHtml=await wait(()=>readFile(dbmlExport,'utf8').catch(()=>null),'DBML ordinary HTML export')
 assert.match(dbmlHtml,/<svg\b[\s\S]*Länderkennung/)
 assert.doesNotMatch(dbmlHtml,/<script|data-(?:mw-|chart|source-fence)|javascript:/)
 await closeCurrentDocument()
 cases.push('installed DBML worker policy, Preview and opaque node, exact OS Save As and static OS HTML export')
 await verifyLargeSqlImport();cases.push('ordinary native SQL picker, conversion and DBML append of a file over 100 KiB, and exact single Undo')
 // Real OS Open on each small block avoids CodeMirror viewport virtualization
 // hiding later languages. No test bridge, editor commands or store calls.
 const syntaxSource=await readFile(join(root,'tools/fixtures/code-highlighting-alpha3.md'),'utf8')
 const syntaxBlocks=codeFixtureCases(syntaxSource)
 assert.equal(syntaxBlocks.length,31,'All requested language/alias/plain/detection fixture cases')
 await syntaxHighlighting(true,'toolbar')
 for(const [index,block] of syntaxBlocks.entries()){
  const info=block[1],code=block[2],highlighted=!['plaintext','unknown'].includes(info)&&!(info===''&&code==='x = 1')
  const title=`code-case-${String(index+1).padStart(2,'0')}.md`,path=join(fixture,title)
  await writeFile(path,block[0]+'\n');await openDocument(path,title)
  await codePresentation(code,highlighted,true,'installed source/Preview '+(info||'automatic')+' case '+(index+1))
  await codePresentation(code,highlighted,false,'installed rendered '+(info||'automatic')+' case '+(index+1))
  alpha3CodeCases.push({index:index+1,info,highlighted,source:true,preview:true,rendered:true})
  await closeCurrentDocument()
 }
 cases.push('ordinary OS Open of 31 code fixtures, explicit languages including sed, aliases/plain/unknown/detection, both editors and Preview')
 const syntaxOriginal=join(fixture,'syntax-original.md'),syntaxCycled=join(fixture,'syntax-view-cycles.md')
 await writeFile(syntaxOriginal,syntaxSource);await openDocument(syntaxOriginal,'syntax-original.md');await mode(true)
 await wait(()=>run('return !!document.querySelector("[data-active=true] .cm-content [class*=hljs-]")'),'highlighted installed source')
 await syntaxHighlighting(false,'toolbar')
 await wait(()=>run('return !document.querySelector("[data-active=true] .cm-content [class*=hljs-],[data-active=true] .markwriter-preview [class*=hljs-]")'),'toolbar disables source and Preview syntax')
 await mode(false);await wait(()=>run('return !document.querySelector("[data-active=true] .tiptap [class*=hljs-]")'),'toolbar disables rendered syntax')
 await syntaxHighlighting(true,'menu');await wait(()=>run('return !!document.querySelector("[data-active=true] .tiptap [class*=hljs-]")'),'View menu enables rendered syntax')
 for(const markdown of [true,false]){
  await mode(markdown)
  for(const name of ['Light','Dark','Auto'])alpha3Themes.push({mode:markdown?'markdown':'wysiwyg',...await themeChoice(name)})
 }
 const syntaxShot=await request('GET',`/session/${session}/screenshot`);await writeFile(join(artifacts,'alpha3-code-theme.png'),Buffer.from(syntaxShot,'base64'))
 await themeChoice('Dark');await syntaxHighlighting(false,'menu');await mode(true)
 await menu('File','Save As...');await dialog(syntaxCycled);await wait(async()=>await readFile(syntaxCycled,'utf8').catch(()=>null)===syntaxSource,'fresh Save As after syntax/theme/mode cycles preserves all fixture bytes')
 await wait(async()=>{const c=JSON.parse(await readFile(join(profile,'preferences.json'),'utf8')).config;return c.syntaxHighlighting===false&&c.theme==='dark'},'native syntax and theme preference persistence')
 await closeCurrentDocument()
 cases.push('toolbar/View syntax synchronization and Auto/Light/Dark toolbar themes in both modes with exact fresh Save As')
 await menu('File','Settings…');await run(`for(const [name,value] of [['Source text size','18'],['Rendered text size','24']]){const label=[...document.querySelectorAll('dialog label')].find(e=>e.textContent.startsWith(name));const select=label.querySelector('select');select.value=value;select.dispatchEvent(new Event('change',{bubbles:true}))}`);await click('//dialog//button[normalize-space(.)="Apply"]');await wait(async()=>JSON.parse(await readFile(join(profile,'preferences.json'),'utf8')).config.renderedFontSize===24,'native preferences file');cases.push('independent font Settings persistence')
 await backups?.rotate()
 const draftSource='# Interrupted DOT draft\n\n```dot\ndigraph { recovered -> ready }\n```\n\n```math\n\\frac{1}{2}+x^2\n```\n\nInline `a  b` and `   `.\n'
 await newDocument();await mode(true);await run(`const e=document.querySelector('[data-active=true] .cm-content');e.focus();document.execCommand('insertText',false,arguments[0])`,draftSource)
 const recovery=await wait(async()=>{const data=JSON.parse(await readFile(join(profile,'workspace.json'),'utf8'));return data.documents.find(d=>d.content.includes('Interrupted DOT draft'))},'flushed draft recovery');assert.equal(recovery.content,draftSource,'Real multiline DOT draft persisted exactly')
 const shot=await request('GET',`/session/${session}/screenshot`).catch(()=>null);if(shot)await writeFile(join(artifacts,'installed.png'),Buffer.from(shot,'base64'))
 // Abruptly end only the installed test process after its real recovery snapshot exists.
 const firstTerminatedPid=await restartOwnedApplication()
 await wait(()=>run('return document.body.textContent.includes("Interrupted DOT draft")'),'draft restored in ordinary UI');await mode(true);await wait(()=>run('return !!document.querySelector("[data-active=true] .markwriter-preview [data-type=dot] svg")'),'recovered offline DOT');await wait(()=>run('return !!document.querySelector("[data-active=true] .markwriter-preview [data-type=math] .katex")'),'recovered offline math')
 assert.equal(await run(`return document.querySelector('select[aria-label="Text size"]').value`),'18','Restored source font is active in ordinary UI')
 const recovered=join(fixture,'recovered.md');await menu('File','Save As...');await dialog(recovered);await wait(async()=>await readFile(recovered,'utf8').catch(()=>null)===draftSource,'recovered draft saved through real OS dialog byte-identically')
 await mode(false);assert.equal(await run(`return document.querySelector('select[aria-label="Text size"]').value`),'24','Restored rendered font is active in ordinary UI')
 if (backups) {
  await backups.recoverAndDiscard(firstTerminatedPid)
  const secondTerminatedPid=await restartOwnedApplication()
  cases.push(await backups.reopen(secondTerminatedPid))
 }
 await verifyViewport(false); cases.push('closed-file viewport survives app restart')
 await click('//button[@role="tab" and contains(.,"saved.md")]');await mode(true);await diagrams();cases.push('tabs, abrupt restart, byte-identical recovered draft Save As and restored UI fonts')
 assert.equal(await run('return document.querySelector("button[aria-label=\\"Syntax highlighting\\"]").getAttribute("aria-pressed")'),'false','Syntax-off preference restored in ordinary toolbar')
 assert.equal(await run('return document.documentElement.getAttribute("data-theme")'),'dark','Dark preference restored in ordinary UI')
 assert.equal(await run('return getComputedStyle(document.querySelector(".toolbar")).backgroundColor'),'rgb(45, 45, 45)','Restored toolbar uses Dark background')
 await openDocument(syntaxOriginal,'syntax-original.md')
 for(const markdown of [true,false]){await mode(markdown);await wait(()=>run('return !document.querySelector("[data-active=true] [class*=hljs-]")'),'restored syntax-off in '+(markdown?'source/Preview':'rendered'))}
 const syntaxRestored=join(fixture,'syntax-restored.md');await menu('File','Save As...');await dialog(syntaxRestored);await wait(async()=>await readFile(syntaxRestored,'utf8').catch(()=>null)===syntaxSource,'restored syntax preference remains view-only through real Save As')
 await syntaxHighlighting(true,'toolbar');await themeChoice('Auto');await closeCurrentDocument()
 cases.push('abrupt restart retains syntax-off and Dark preferences in ordinary UI and both engines without changing saved bytes')
 cases.push(await verifyInstalledMixedFences({ root, dir: fixture, artifacts, profile, binary, open: openDocument,
   close: closeCurrentDocument, mode, menu, click, run, wait, syntaxHighlighting, restart: restartOwnedApplication,
   saveAs: async path => { await menu('File', 'Save As...'); await dialog(path) },
   exportHtml: async path => { await menu('File', 'Export as HTML...'); await dialog(path) },
   type: typeNativeKey,
 }))
 for(const markdown of [true,false]){
   const observations=[]
   await newDocument();await mode(markdown);await menu('Insert','DOT')
   await wait(()=>run('return document.querySelectorAll(arguments[0]).length===1',markdown?'[data-active=true] .markwriter-preview [data-type=dot] svg':'[data-active=true] .tiptap [data-type=dot] svg'),'offline DOT starter in '+(markdown?'source':'rendered'))
   const starterPath=join(fixture,'starter-'+markdown+'.md');await menu('File','Save As...');await dialog(starterPath);const inserted=await wait(()=>readFile(starterPath,'utf8').catch(()=>null),'native starter Save As');assert.ok(inserted.includes('start -> finish;'))
   await mode(!markdown);await mode(markdown)
   const cyclePath=join(fixture,'starter-cycled-'+markdown+'.md');await menu('File','Save As...');await dialog(cyclePath);await wait(async()=>await readFile(cyclePath,'utf8').catch(()=>null)===inserted,'fresh Save As proves view-only starter byte preservation')
   // A file can appear before Save As finishes adopting its captured path.
   // Establish completion before beginning the next independent user action.
   await wait(()=>run(`const t=document.querySelector('[role=tab][aria-selected=true]');return t?.textContent.includes(arguments[0])&&!t.querySelector('[aria-label=Unsaved]')&&!document.querySelector('.status-item.loading')`,'starter-cycled-'+markdown+'.md'),'starter Save As completed in ordinary UI')
   await menu('Edit','Undo')
   await wait(()=>run(`return document.querySelector('.status-right')?.textContent.includes('Characters: 0')&&!!document.querySelector('[role=tab][aria-selected=true] [aria-label=Unsaved]')`),'single starter Undo completed in ordinary UI')
   const observe=async phase=>{
     const ui=await run(`const tab=document.querySelector('[role=tab][aria-selected=true]'),active=document.querySelector('[data-active=true]'),focus=document.activeElement;return {tab:tab?.textContent,path:document.querySelector('.status-item.path')?.title,documentId:active?.getAttribute('data-document-id'),markdown:document.querySelector('button[role=switch]')?.getAttribute('aria-checked'),dirty:!!tab?.querySelector('[aria-label=Unsaved]'),status:document.querySelector('.status-right')?.textContent,loading:!!document.querySelector('.status-item.loading'),error:document.querySelector('.error-message')?.textContent,focus:{tag:focus?.tagName,role:focus?.getAttribute('role'),label:focus?.getAttribute('aria-label')}}`).catch(error=>({observationError:String(error)}))
     const file=await readFile(cyclePath).then(bytes=>({bytes:bytes.length}),error=>({error:String(error)}))
     observations.push({phase,at:new Date().toISOString(),ui,file})
     await writeFile(join(artifacts,`starter-save-${markdown}.json`),JSON.stringify(observations,null,2))
   }
   await observe('before Save')
   await menu('File','Save')
   await wait(async()=>{await observe('waiting for Save');return (await readFile(cyclePath,'utf8'))===''},'one starter Undo saves empty original')
   await observe('saved')
 }
 cases.push('both-editor DOT menu starter, native Save As, mode cycles and single Undo')
 const regex=await verifyRegex({dir:fixture,run,click,menu,mode,open:openDocument,
   saveAs:async path=>{await menu('File','Save As...');await dialog(path)},save:()=>menu('File','Save'),wait,request,session})
 cases.push(...regex.cases)
 const regexWorkerPolicy=await verifyNativeWorkerResponse(request,session,join(root,'frontend/dist/assets'),'regex');cases.push('regex worker exact installed bytes, MIME and network-denying CSP')
 await writeFile(join(artifacts,'regex-worker-evidence.json'),JSON.stringify(regexWorkerPolicy,null,2))
 const technical=await verifyTechnicalWriting({root,artifacts,dir:fixture,run,click,menu,mode,open:openDocument,close:closeCurrentDocument,
   saveAs:async path=>{await menu('File','Save As...');await dialog(path)},save:()=>menu('File','Save'),
   exportHtml:async path=>{await menu('File','Export as HTML...');await dialog(path)},wait,request,session,assets:join(root,'frontend/dist/assets')})
 cases.push(...technical.cases)
 cases.push(...await verifyPlantUmlComponent({
   dir: fixture, artifacts, run, click, menu, open: openDocument, close: closeCurrentDocument,
   saveAs: async path => { await menu('File', 'Save As...'); await dialog(path) }, save: () => menu('File', 'Save'),
   exportHtml: async path => { await menu('File', 'Export as HTML...'); await dialog(path) }, wait,
 }))
 const longCode=await verifyLongCode({qualifyGutter:true,dir:fixture,artifacts,run,click,menu,mode,open:openDocument,close:closeCurrentDocument,
   saveAs:async path=>{await menu('File','Save As...');await dialog(path)},
   exportHtml:async path=>{await menu('File','Export as HTML...');await dialog(path)},wait,syntax:syntaxHighlighting,request,session})
 cases.push(...longCode.cases)
 const longToml = await verifyLongCode({dir:fixture,artifacts,run,click,menu,mode,open:openDocument,close:closeCurrentDocument,
   saveAs:async path=>{await menu('File','Save As...');await dialog(path)},
   exportHtml:async path=>{await menu('File','Export as HTML...');await dialog(path)},wait,syntax:syntaxHighlighting,request,session,fixture:tomlEditorFixture(),name:'long-toml',label:'long explicit TOML'})
 cases.push(...longToml.cases)
 await writeFile(join(artifacts,'toml-evidence.json'),JSON.stringify(longToml,null,2))
 if (process.platform === 'linux') {
   const largeToml = await verifyLongCode({dir:fixture,artifacts,run,click,menu,mode,open:openDocument,close:closeCurrentDocument,
     saveAs:async path=>{await menu('File','Save As...');await dialog(path)},
     exportHtml:async path=>{await menu('File','Export as HTML...');await dialog(path)},wait,syntax:syntaxHighlighting,request,session,
     fixture:tomlLargeRenderedFixture(),name:'large-toml',label:'large explicit TOML',verifyUndo:true})
   cases.push(...largeToml.cases)
   await writeFile(join(artifacts,'large-toml-evidence.json'),JSON.stringify(largeToml,null,2))
 }
 const longSql = await verifyLongCode({dir:fixture,artifacts,run,click,menu,mode,open:openDocument,close:closeCurrentDocument,
   saveAs:async path=>{await menu('File','Save As...');await dialog(path)},
   exportHtml:async path=>{await menu('File','Export as HTML...');await dialog(path)},wait,syntax:syntaxHighlighting,request,session,
   fixture:sqlHighlightFixture(),name:'long-sql',label:'large explicit SQL',verifyUndo:true})
 cases.push(...longSql.cases)
 await writeFile(join(artifacts,'sql-highlight-evidence.json'),JSON.stringify(longSql,null,2))
 const updateCheck=await installedUpdates('offline')
 cases.push(...updateCheck.cases)

 const windowCommand = (method, path = '', body) => request(method, `/session/${session}/window${path}`, body)
 const currentWindow = await windowCommand('GET')
 await menu('Window', 'New Window')
 const secondWindow = await wait(async () => (await windowCommand('GET', '/handles')).find(handle => handle !== currentWindow),
   'independent installed editor window')
 await windowCommand('POST', '', { handle: secondWindow })
 await wait(() => run('return !!document.querySelector(".app-main") && !document.querySelector(".app-workspace[inert]")'), 'independent installed window loaded')
 assert.equal(await run('return typeof window.__MARKWRITER_ACCEPTANCE__'), 'undefined', 'No bridge in the second installed window')
 assert.equal(await run('return document.querySelectorAll(".document-tab").length'), 0, 'New window has a separate workspace')
 await menu('Window', 'Close Window')
 await wait(async () => !(await windowCommand('GET', '/handles')).includes(secondWindow), 'independent installed window closed')
 await windowCommand('POST', '', { handle: currentWindow })
 assert.ok(await run('return !!document.querySelector(".document-tab")'), 'Closing a second window retained the original tabs')
 cases.push('installed native window opens and closes with an independent workspace')
 await writeFile(join(artifacts,'long-code-evidence.json'),JSON.stringify(longCode,null,2))
 await writeFile(join(artifacts,'technical-writing-evidence.json'),JSON.stringify(technical,null,2))
 await writeFile(join(artifacts,'result.json'),JSON.stringify({passed:true,platform:process.platform,arch:process.arch,binary,version,source:process.env.GITHUB_SHA??null,profile,cases,renderedBlockInput,alpha3CodeCases,alpha3Themes,actualWebviewPaths,workerPolicy,recoverySource:recovery.content,os:process.env.ImageOS??null,imageVersion:process.env.ImageVersion??null},null,2))
 console.log('Installed package accepted:',cases.length,'cases')
}
try{
 await wait(async()=>(await request('GET','/status')).ready,'driver');await launch()
 if (rollbackPhase) {
  await exerciseProfileRollback({
   phase: rollbackPhase, state: process.env.MARKWRITER_ROLLBACK_WORKSPACE, profile, artifacts, binary,
   candidateVersion: version, menu, click, run, wait, mode, open: openDocument, dialog, type: typeNativeKey,
   stop: () => stopOwnedApplication(driver.pid, binary),
  })
 } else if (online) {
  await installedUpdates('online')
  console.log('Installed online update discovery passed')
 } else if (previewSetup) {
  await verifyUbuntuPreviewSetup({
   root, profile, dir: fixture, artifacts, version, driverPid: driver.pid, binary,
   run, click, wait, menu, open: openDocument, mode, dialog, restart: restartOwnedApplication,
   screenshot: () => request('GET', `/session/${session}/screenshot`),
  })
  console.log('Installed Ubuntu Preview Setup passed')
 } else await verifyInstalledPackage()
}catch(error){if(session){const alert=await request('GET',`/session/${session}/alert/text`).catch(()=>null);if(alert)await writeFile(join(diagnostics,'native-alert.json'),JSON.stringify({alert},null,2));const html=await request('GET',`/session/${session}/source`).catch(()=>null);if(html)await writeFile(join(diagnostics,'failure.html'),html);const shot=await request('GET',`/session/${session}/screenshot`).catch(()=>null);if(shot)await writeFile(join(diagnostics,'failure.png'),Buffer.from(shot,'base64'))}throw error}
finally{if(session)await request('DELETE',`/session/${session}`).catch(()=>{});if(driver.pid){try{if(process.platform==='win32')driver.kill();else process.kill(-driver.pid,'SIGTERM')}catch{}}driver.stdout.destroy();driver.stderr.destroy();await writeFile(join(diagnostics,'driver.log'),log)
 if (delivery) {
  await delivery.close()
  await writeFile(join(artifacts,'staged-sample-requests.json'),JSON.stringify(delivery.requests,null,2)+'\n')
 }
}
