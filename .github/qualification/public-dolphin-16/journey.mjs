// Supplemental module for a disposable copy of the tag harness. No product patches.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, realpath, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { ownedDescendants, processInventory } from './owned-process.mjs'
const exec=promisify(execFile)
const sha=b=>createHash('sha256').update(b).digest('hex')
const exists=async p=>{try{await lstat(p);return true}catch(e){if(e.code==='ENOENT')return false;throw e}}
const action='Download and open Dolphin package…'
const handoff='Sent the Dolphin thumbnails request to the system handler. Installation is unconfirmed.'
const cancellation='Setup cancelled. Previous diagnostics are unchanged.'
const expected='# S8 public test\n\nPreserve this **editor** path.\n'
export async function verifyUbuntuPreviewSetup(ctx){
  const {root,profile,dir,artifacts,version,driverPid,binary,run,click,wait,menu,open,mode,dialog,screenshot}=ctx
  const publicId=JSON.parse(await readFile(join(root,'public.json'),'utf8'))
  assert.equal(process.env.GITHUB_SHA,publicId.source)
  assert.equal(version,'2.36.16')
  assert.equal(await realpath(binary),'/usr/bin/markwriter')
  assert.equal(sha(await readFile(binary)),publicId.elf)
  assert.ok(process.getuid()>0 && process.env.USER==='mwdolphin16')
  const write=(n,b)=>writeFile(join(artifacts,n),b,{flag:'wx'})
  const shot=async n=>write(n+'.png',Buffer.from(await screenshot(),'base64'))
  const json=(n,j)=>write(n+'.json',JSON.stringify(j,null,2)+'\n')
  const text=s=>run('return document.body.innerText.includes(arguments[0])',s)
  const button=async label=>{
    const path='//dialog[@open and @aria-label="Preview Setup"]//button[normalize-space(.)="'+label+'"]'
    await wait(()=>run('const e=document.evaluate(arguments[0],document,null,XPathResult.FIRST_ORDERED_NODE_TYPE,null).singleNodeValue;return !!e && !e.disabled && e.getAttribute("aria-disabled")!=="true"',path),'available '+label)
    await click(path)
  }
  const cache=join(profile,'preview-packages')
  const pkg=join(cache,publicId.name)
  const diag=join(profile,'preview-setup.json')
  const viewer=join(process.env.XDG_DATA_HOME,'sushi/viewers/markwriterMarkdown.js')
  const prefs=join(process.env.XDG_CONFIG_HOME,'dolphinrc')
  const mime=join(process.env.XDG_CONFIG_HOME,'mimeapps.list')
  const inventory=async()=>Promise.all([diag,viewer,prefs,mime].map(async p=>await exists(p)?sha(await readFile(p)):null))
  const before=await inventory()
  assert.deepEqual(before,[null,null,null,null])
  assert.ok(!await exists(cache))
  const owned=async()=>{
    const actual=ownedDescendants(await processInventory(),driverPid).filter(r=>r.path===binary)
    assert.equal(actual.length,1)
    return actual[0].pid
  }
  const pid=await owned()
  const decisions=[]
  async function respond(label,key){
    const buttonAt=async (how,name)=>JSON.parse((await exec('/usr/bin/python3',['-B',join(root,'tools/preview-setup-native-linux.py'),how,String(pid),name],{timeout:18000})).stdout)
    const a=await buttonAt('observe','Download and open')
    const b=await buttonAt('observe','Cancel')
    assert.equal(a.window,b.window)
    assert.equal(await owned(),pid)
    await exec('scrot',[join(artifacts,key+'.png')],{timeout:4500})
    const result=await buttonAt('choose',label)
    assert.equal(result.window,a.window);assert.equal(result.button,label)
    decisions.push({pid,window:result.window,button:result.button})
    await json(key,decisions.at(-1))
  }
  const help=async()=>{
    await menu('Help','Preview Setup…')
    await wait(()=>text(action),'detected Dolphin and eligible package')
  }
  await help()
  await shot('eligible')
  await button(action)
  await respond('Cancel','cancel')
  await wait(()=>text(cancellation),'observed first cancellation')
  await shot('cancelled')
  // Capture a real, completed recheck before retrying through Help. Retain both busy edges.
  assert.equal(await run(`
    const d=document.querySelector('dialog[open][aria-label="Preview Setup"]')
    const b=Array.from(d.querySelectorAll('button')).find(e=>e.textContent.trim()==='Recheck setup')
    if (!b || b.disabled || b.getAttribute('aria-disabled')!=='false') return false
    const m={clicks:0,states:[]}
    const observer=new MutationObserver(changes=>{for (const c of changes) m.states.push(c.oldValue)})
    observer.observe(b,{attributes:true,attributeFilter:['aria-disabled'],attributeOldValue:true})
    b.addEventListener('click',e=>{if (e.isTrusted) m.clicks++},{once:true})
    window.__s8PublicRead=()=>({clicks:m.clicks,states:m.states,ready:b.isConnected&&b.getAttribute('aria-disabled')==='false'&&d.innerText.includes('Detected file managers')})
    return true`),true)
  await button('Recheck setup')
  const settled=await wait(async()=>{
    const r=await run('return window.__s8PublicRead()')
    return r.ready && r.states.length>=2 && r
  },'completed setup recheck')
  assert.deepEqual(settled,{clicks:1,states:['false','true'],ready:true})
  await json('recheck',settled)
  assert.ok(!await exists(cache))
  assert.deepEqual(await inventory(),before)
  await button('Close')
  const file=join(dir,'s8-public.md')
  const output=join(dir,'s8-public.html')
  await writeFile(file,'',{flag:'wx'})
  await open(file,'s8-public.md')
  await mode(true)
  assert.equal(await run('const p=document.querySelector("[data-active=true] .cm-content");p.focus();return document.execCommand("insertText",false,arguments[0])',expected),true)
  await menu('File','Save')
  await wait(async()=>await readFile(file,'utf8')===expected,'exact native save')
  await menu('File','Export as HTML...')
  await dialog(output)
  await wait(async()=>await exists(output)&&(await readFile(output,'utf8')).includes('<strong>editor</strong>'),'real HTML export')
  const html=await readFile(output)
  await shot('saved')
  const owner=()=>run('const doc=document.querySelector("[data-active=true]");return [doc.dataset.documentId,Array.from(doc.querySelectorAll(".cm-content .cm-line")).map(l=>l.textContent).join("\\n")]')
  const original=await owner()
  assert.ok(original[0] && original[1].includes('Preserve this **editor** path.'))
  await help()
  await button(action)
  await respond('Download and open','download')
  // No clicks, key presses or other UI input beyond this point.
  await wait(()=>text(handoff),'explicit unconfirmed desktop handoff',80000)
  const handler=JSON.parse((await exec('/usr/bin/python3',['-B',join(root,'window.py'),pkg,artifacts],{timeout:48000})).stdout)
  assert.equal(handler.uid,process.getuid())
  await json('handler',handler)
  const visible=await run('const e=document.querySelector(\'dialog[open][aria-label="Preview Setup"]\');return e?.innerText')
  assert.ok(visible.includes(handoff) && !visible.includes('Optional setup failed.') && !visible.includes(cancellation))
  await write('feedback.txt',visible)
  await run(`const e=document.querySelector('[aria-label="Dolphin thumbnails package result"]')
    if(e)e.scrollIntoView({block:'center'})`)
  await shot('handoff')
  assert.deepEqual(await readdir(cache),[publicId.name])
  const st=await lstat(pkg)
  assert.ok(st.isFile() && st.uid===process.getuid() && st.nlink===1 && !(st.mode&0o022))
  assert.equal(await realpath(pkg),pkg)
  const bytes=await readFile(pkg)
  assert.equal(bytes.length,publicId.size)
  assert.equal(sha(bytes),publicId.companion)
  const fields=(await exec('/usr/bin/dpkg-deb',['--show','--showformat=${Package}:${Architecture}:${Version}',pkg])).stdout
  assert.equal(fields,'markwriter-dolphin-preview:amd64:2.36.16')
  await write(publicId.name,bytes)
  assert.deepEqual(await inventory(),before)
  assert.equal(await owned(),pid)
  assert.deepEqual(await owner(),original)
  assert.equal(await readFile(file,'utf8'),expected)
  assert.deepEqual(await readFile(output),html)
  await write('saved.md',await readFile(file))
  await write('exported.html',html)
  await json('result',{passed:true,stage:'observed-unconfirmed-handoff',uid:st.uid,pid,publicId,fields,
    decisions,cache:pkg,owner:original[0],before,after:await inventory(),saved:sha(await readFile(file)),html:sha(html),handler})
}
