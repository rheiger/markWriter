import { updateReceiptPath, verifyUpdateReceipt } from './installed-update-receipts.mjs'
import assert from 'node:assert/strict'
import { readFile, writeFile, readdir, mkdir, copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, basename, relative } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { installedFenceFixture, verifyExplicitExport } from './explicit-fence-acceptance.mjs'
import { verifyReleaseAssets, verifyInstalledEditor, peArchitecture } from './release-integrity.mjs'
import { verifyDesktopIconSources } from './icon-integrity.mjs'
import { assertGutterRows } from './editor-gutter-geometry.mjs'
import { verifyMathAssets } from './math-assets.mjs'
import { releaseChecksFor, releasePolicy, rollbackBaselineFor, draftReleaseArgs, includesMixedFenceRollback, includesNativeSampleDownload } from './release-policy.mjs'
import { verifyShellPreviewAssets } from './shell-preview-assets.mjs'
import { verifyNoAcceptanceMarkers } from './acceptance-marker-guard.mjs'
import { readSampleEntries } from './samples/fixtures.mjs'
import { includesBackupQualification } from './backup-acceptance.mjs'
import { expectedPackageLicenses } from './package-licenses.mjs'
const root=resolve(import.meta.dirname,'..'), assets=join(root,'release-assets'), args=process.argv.slice(2)
const thirdPartyNotices = join(root, 'frontend/public/THIRD_PARTY_NOTICES.txt')
const sha=data=>createHash('sha256').update(data).digest('hex')
const json=async path=>JSON.parse(await readFile(join(root,path),'utf8'))
const version=(await json('frontend/package.json')).version
const targetDir=resolve(root,process.env.CARGO_TARGET_DIR??'src-tauri/target')
function command(file,args){return execFileSync(file,args,{encoding:'utf8',cwd:root}).trim()}
async function files(path){const result=[];for(const entry of await readdir(path,{withFileTypes:true})){const name=join(path,entry.name);if(entry.isDirectory())result.push(...await files(name));else result.push(name)}return result}
async function check(){
 assert.equal((await json('package.json')).version,version);assert.equal((await json('frontend/package-lock.json')).version,version);assert.equal((await json('frontend/package-lock.json')).packages[''].version,version);assert.equal((await json('src-tauri/tauri.conf.json')).version,version)
 for(const path of ['src-tauri/Cargo.toml','src-tauri/Cargo.lock'])assert.ok((await readFile(join(root,path),'utf8')).replaceAll('\r\n','\n').includes(`name = "markwriter"\nversion = "${version}"`),'Native version '+path)
 assert.equal(version,releasePolicy.version)
 rollbackBaselineFor(version)
 {
  assert.equal((await json('src-tauri/tauri.conf.json')).bundle.macOS.signingIdentity,null,'Tauri must build without a signing identity')
  for(const name of ['APPLE_CERTIFICATE','APPLE_CERTIFICATE_PASSWORD','APPLE_SIGNING_IDENTITY','APPLE_ID','APPLE_PASSWORD','APPLE_API_KEY','APPLE_API_ISSUER','TAURI_SIGNING_PRIVATE_KEY']) assert.ok(!process.env[name],'Credential-backed signing is forbidden: '+name)
 }
 await verifyDesktopIconSources(root)
 if(process.env.GITHUB_REF_TYPE==='tag')assert.equal(process.env.GITHUB_REF_NAME,'v'+version)
 console.log('All application version metadata:',version)
}
async function checkFrontend(){
 await check();const paths=await files(join(root,'frontend/dist'))
 assert.ok(paths.some(path=>basename(path)==='THIRD_PARTY_NOTICES.txt'),'Bundled notices required')
 for(const path of paths){assert.ok(!/\.(?:py|pyc|pyd)$/i.test(path));verifyNoAcceptanceMarkers(await readFile(path),path)}
 const workers=paths.filter(path=>/^dotWorker-[^/]+\.js$/.test(basename(path)));assert.equal(workers.length,1,'One local worker bundle')
 await verifyMathAssets(join(root,'frontend/dist/assets'),join(root,'frontend/node_modules/katex/dist/fonts'))
 const mathWorkers=paths.filter(path=>/^mathWorker-[^/]+\.js$/.test(basename(path)));assert.equal(mathWorkers.length,1,'One local math worker bundle')
 console.log('Production frontend contains one bundled math worker, one bundled DOT worker and no acceptance bridge/Python assets')
}
async function collectBackupReceipt(executableSha256, packageSha256) {
 const macOS = process.platform === 'darwin'
 const path = macOS ? 'editor-export/backup-generations.json' : 'backup-generations.json'
 const bytes = await readFile(join(root, 'package-acceptance-results', path))
 const receipt = JSON.parse(bytes)
 assert.equal(receipt.passed, true)
 assert.equal(receipt.platform, process.platform)
 assert.equal(receipt.arch, process.arch)
 assert.equal(receipt.source, process.env.GITHUB_SHA)
 assert.equal(receipt.executableSha256, executableSha256)
 if (macOS) assert.equal(receipt.packageSha256, packageSha256)

 const observations = new Map(receipt.observations.map(observation => [observation.phase, observation]))
 assert.equal(observations.size, receipt.observations.length, 'Unique backup acceptance phases')
 const expected = [
  ['opened', 'A', []],
  ['save-B', 'B', ['A']],
  ['save-C', 'C', ['B', 'A']],
  ['save-D', 'D', ['C', 'B']],
  ['repeat-D', 'D', ['C', 'B']],
  ['restarted', 'D', ['C', 'B']],
 ]
 if (!macOS) {
  expected.push(
   ['crash-recovered', 'D', ['C', 'B']],
   ['crash-discarded', 'D', ['C', 'B']],
   ['discard-restarted', 'D', ['C', 'B']],
  )
 }
 expected.push(['restored-copy-opened', 'D', ['C', 'B']])
 if (!macOS) {
  expected.push(
   ['dirty-owner-save-stopped', 'B', ['C', 'B']],
   ['deliberate-reload', 'B', ['C', 'B']],
   ['disabled', 'B', ['C', 'B']],
  )
 }
 assert.deepEqual(receipt.observations.map(({phase}) => phase), expected.map(([phase]) => phase), 'Installed backup acceptance order')
 const initial = 'Backup A.\r\n\r\nGrüße  \r\nNo final newline'
 const digests = new Map([
  ['A', sha(initial)],
  ['B', sha('B ' + initial)],
  ['C', sha('C B ' + initial)],
  ['D', sha('D C B ' + initial)],
 ])
 for (const [phase, state, prior] of expected) {
  const observed = observations.get(phase)
  assert.equal(observed?.current, state, phase)
  assert.equal(observed.sha256, digests.get(state), phase)
  assert.deepEqual(observed.generations, prior.map(state => ({state, sha256: digests.get(state)})), phase)
 }
 if (!macOS) {
  const recovered = observations.get('crash-recovered').recovery
  const discarded = observations.get('crash-discarded').recovery
  const restarted = observations.get('discard-restarted').recovery
  assert.ok(typeof recovered.documentId === 'string' && recovered.documentId)
  assert.equal(recovered.draftSha256, sha('Crash probe D C B ' + initial))
  assert.equal(recovered.savedBaselineSha256, digests.get('D'))
  assert.ok(Number.isInteger(recovered.terminatedPid) && recovered.terminatedPid > 0)
  assert.equal(discarded.retiredDocumentId, recovered.documentId)
  assert.equal(restarted.retiredDocumentId, recovered.documentId)
  assert.ok(typeof restarted.reopenedDocumentId === 'string' && restarted.reopenedDocumentId)
  assert.notEqual(restarted.reopenedDocumentId, recovered.documentId)
  assert.equal(restarted.savedBaselineSha256, digests.get('D'))
  assert.ok(Number.isInteger(restarted.terminatedPid) && restarted.terminatedPid > 0)
 }
 assert.equal(receipt.restoredSha256, digests.get('B'), 'Restored generation matches B')
 const verified = { backupGenerations: {path, sha256: sha(bytes)} }
 if (macOS && version.startsWith('2.27.')) {
  const rollbackPath = 'editor-export/backup-profile-rollback.json'
  const rollbackBytes = await readFile(join(root, 'package-acceptance-results', rollbackPath))
  const rollback = JSON.parse(rollbackBytes)
  assert.equal(rollback.passed, true)
  assert.equal(rollback.platform, process.platform)
  assert.equal(rollback.arch, process.arch)
  assert.equal(rollback.source, process.env.GITHUB_SHA)
  assert.equal(rollback.baselineVersion, '2.26.2')
  assert.equal(rollback.baselinePackageSha256, '19a973faf02977851a18340c1deb14c8ed27aa9960af15d042159fb326032f80')
  assert.equal(rollback.baselineExecutableSha256, '07834c9689e27cca4d29035f6861d1d0067f92987e573b955da00afb82389653')
  assert.equal(rollback.candidatePackageSha256, packageSha256)
  assert.equal(rollback.candidateExecutableSha256, executableSha256)
  assert.equal(rollback.originalSha256, digests.get('D'))
  assert.equal(rollback.restoredSha256, digests.get('B'))
  assert.deepEqual(rollback.retainedGenerationSha256, ['C', 'B'].map(state => digests.get(state)))
  assert.equal(rollback.olderAppOpenedBothWithExactBaselines, true)
  assert.equal(rollback.olderAppPreservedTrialGenerationBytes, true)
  assert.equal(rollback.candidateRediscoveredOriginalProfile, true)
  assert.equal(rollback.replacementAfterQuitSha256, digests.get('B'))
  verified.backupProfileRollback = {path: rollbackPath, sha256: sha(rollbackBytes)}
 }
 return verified
}

async function collectSampleHelpReceipt(source) {
 const path = process.platform === 'darwin' ? 'editor-export/sample-help.json' : 'sample-help.json'
 const results = join(root, 'package-acceptance-results')
 const bytes = await readFile(join(results, path))
 const archive = await readFile(join(results, 'sample-pack', `MarkWriter-${version}-samples.zip`))
 const archiveSha256 = sha(archive)
 assert.deepEqual(JSON.parse(bytes), {
  passed: true, source, version, archiveSha256,
  fixtureSha256: sha(await readFile(join(root, 'tools/fixtures/source-fidelity/installed.input.md'))),
 })
 return {path, sha256: sha(bytes), archiveSha256}
}

async function collectSampleDownloadReceipt(source, executableSha256, packageSha256) {
 const macOS = process.platform === 'darwin'
 const path = `${macOS ? 'editor-export/' : ''}sample-download.json`
 const results = join(root, 'package-acceptance-results')
 const bytes = await readFile(join(results, path))
 const receipt = JSON.parse(bytes)
 const name = `MarkWriter-${version}-samples.zip`
 const archiveSha256 = sha(await readFile(join(results, 'sample-pack', name)))
 for (const [field, value] of Object.entries({ passed: true, source, version, executableSha256, archiveSha256, savedSha256: archiveSha256 })) {
  assert.equal(receipt[field], value, `Installed sample download: ${field}`)
 }
 if (macOS) assert.equal(receipt.packageSha256, packageSha256)
 else {
  assert.equal(receipt.platform, process.platform)
  assert.equal(receipt.arch, process.arch)
 }
 assert.deepEqual(receipt.cases, [
  'chooser-dismissed', 'changed-destination', 'checksum-failure-preserved-existing', 'cancelled-preserved-existing',
  'unavailable', 'truncated', 'oversized', 'invalid-zip', 'disconnect', 'timeout', ...(macOS ? ['offline-sandbox'] : []),
 ])
 const requests = await json('package-acceptance-results/staged-sample-requests.json')
 const route = `/rheiger/markWriter/releases/download/v${version}/`
 assert.ok(requests.every(request => [route + name, route + 'SHA256SUMS'].includes(request.path)))
 assert.deepEqual(requests.filter(request => request.scenario === 'valid').map(request => request.path), [route + 'SHA256SUMS', route + name])
 return { path, sha256: sha(bytes), archiveSha256 }
}

async function collectEditorLineNumbersReceipt(source, executableSha256, packageSha256) {
 const macOS = process.platform === 'darwin'
 const path = `${macOS ? 'editor-export/' : ''}editor-line-numbers.json`
 const bytes = await readFile(join(root, 'package-acceptance-results', path))
 const receipt = JSON.parse(bytes)
 const input = await readFile(join(root, 'tools/fixtures/editor-gutters/source.md'), 'utf8')
 const fixtureSha256 = sha(input)
 const crlfSha256 = sha(input.replace(/\n$/, '').replaceAll('\n', '\r\n'))
 assert.equal(receipt.passed, true, 'Installed editor line numbers qualification required')
 assert.equal(receipt.source, source)
 assert.equal(receipt.executableSha256, executableSha256)
 assert.equal(receipt.fixtureSha256, fixtureSha256)
 if (macOS) {
  assert.equal(receipt.packageSha256, packageSha256)
  assert.equal(receipt.crlfSha256, crlfSha256)
  assert.equal(receipt.previewToggleVerified, true, 'Native standalone Preview toggle required')
 } else {
  assert.equal(receipt.platform, process.platform)
  assert.equal(receipt.arch, process.arch)
  const observations = receipt.observations
  for (const phase of ['splitRawOnly', 'toggleOff', 'toggleAcrossModes', 'previewToggleOff',
   'splitRetainsOffWithoutRenderedGutter', 'splitRetainsRawOnly']) assert.equal(observations[phase], true, phase)
  for (const phase of ['sourceStartsOn', 'crlfWithoutFinalNewline']) {
   assert.deepEqual(observations[phase].numbers.slice(0, 5), ['1', '2', '3', '4', '5'], phase)
   assert.equal(observations[phase].align, 'right', phase)
  }
  assert.ok(observations.wrappingKeepsOneNumber.wrapped > observations.wrappingKeepsOneNumber.unit * 1.5)
  assert.deepEqual(observations.snippetLocalInLight.snippet, ['1', '2'])
  assert.ok(observations.diagramGapInDark.source.includes('19'))
  assert.ok([14, 15, 16, 17].every(line => !observations.diagramGapInDark.source.includes(String(line))))
  assert.deepEqual(observations.previewSnippet.snippet, ['1', '2'])
  assert.ok(observations.previewResumesAfterDiagram.source.includes('19'))
  assert.ok([14, 15, 16, 17, 21, 22, 23].every(line =>
   !observations.previewResumesAfterDiagram.source.includes(String(line)) &&
   !observations.previewResumesAfterDiagram.fallback.includes(String(line))))
  assert.ok(['30', '31'].every(line => observations.previewReadableFallback.fallback.includes(line)))
  assertGutterRows('fallback', observations.previewReadableFallback.rows)
  const longCode = await json('package-acceptance-results/long-code-evidence.json')
  assertGutterRows('python', longCode.gutterRows)
  assert.ok(observations.crlfPreviewWithoutFinalNewline.source.includes('19'))
  assert.deepEqual(observations.unchangedFiles, {
   lfSha256: fixtureSha256, crlfSha256, lfSavedSha256: fixtureSha256, crlfSavedSha256: crlfSha256,
  })
 }
 return { path, sha256: sha(bytes), fixtureSha256 }
}

async function collectMixedFenceReceipt(source, executableSha256, packageSha256) {
 const releaseResults = 'package-acceptance-results'
 const prefix = process.platform === 'darwin' ? 'editor-export/' : ''
 const path = `${prefix}mixed-fence-evidence.json`
 const bytes = await readFile(join(root, releaseResults, path))
 const receipt = JSON.parse(bytes)
 assert.equal(receipt.passed, true)
 assert.equal(receipt.platform, process.platform)
 assert.equal(receipt.arch, process.arch)
 assert.equal(receipt.source, source)
 assert.equal(receipt.executableSha256, executableSha256)
 const fixture = await installedFenceFixture()
 const crlf = fixture.replaceAll('\n', '\r\n')
 assert.equal(receipt.fixtureSha256, sha(crlf))
 const exports = {}
 const phases = Object.entries({enabled: 'enabled', disabled: 'disabled'})
 if (process.platform === 'darwin' && includesMixedFenceRollback(version)) phases.push(['globalOff', 'global-off'])
 for (const [phase, filename] of phases) {
  const htmlPath = `${prefix}mixed-fence-${filename}.html`
  const html = await readFile(join(root, releaseResults, htmlPath))
  verifyExplicitExport(html.toString('utf8'), fixture, phase !== 'globalOff')
  const digest = sha(html)
  assert.equal(digest, receipt[`${phase}Export`])
  exports[phase] = {path: htmlPath, sha256: digest}
 }
 assert.notEqual(exports.enabled.sha256, exports.disabled.sha256)
 if (process.platform === 'darwin') {
  assert.equal(receipt.packageSha256, packageSha256)
  if (includesMixedFenceRollback(version)) {
   const currentBaseline = releaseChecksFor(version).baseline
   const baseline = currentBaseline ? {
    version: currentBaseline.version,
    ...currentBaseline.packages['macos-arm64'],
   } : version.startsWith('2.35.') ? {
    version: '2.34.0',
    packageSha256: '0a18ac3e72001f3d8ce12b20cf39a4c4bea882be7813c75f95cf1058aae7a4ea',
    executableSha256: '8c6d6fb6791c48ac8b4159170a6bd6dd71cb86c141356e1fce5138b57dacb97e',
   } : version.startsWith('2.34.') ? {
    version: '2.33.3',
    packageSha256: 'e3e9853eacf5ca35b06c9141f0ce544693bb96bc7dd587e031e00cc802025bca',
    executableSha256: '2259097226dd3d0e7800d18d662456d67b5fa92425ccebb2856ccacd80e23318',
   } : version.startsWith('2.33.') ? {
    version: '2.32.3',
    packageSha256: 'ea6e14fdec99a8f3ebcc115092e90dbe6b95b17cca0b31a314a9b00976d62e15',
    executableSha256: '6fef4e7308affb399ad838f7f2dbd674b5715c9599be1a8a23fd8d270a3ca21c',
   } : version.startsWith('2.32.') ? {
    version: '2.31.9',
    packageSha256: 'fc7cf680e82ca3b8536d2c89726798206db39a8321f5d8d554b2b80895582c35',
    executableSha256: '7d732eb0322ad092940e0f5eb6a70314f97be14ff33d98878e5fae8046ada0f1',
   } : version.startsWith('2.31.') ? {
    version: '2.30.2',
    packageSha256: 'eebe8594f0b7a2412feeef8ffd3e09e378e5bda3a1dbcc6580fb209495762e0b',
    executableSha256: 'ed43cc3d063b4f003768d5e5ac747603b84ed5e85e7aacf16575febb2cf1650e',
   } : {
    version: '2.29.3',
    packageSha256: '70d8a4808f2160b41bf1f67eb6ce7c47a1fed93146c93afe47437d16099a0ed1',
    executableSha256: '2c0b04fb16c83434ef7bbaeed92d3dedde24b7b04eba5065d989a1345988f55a',
   }
   assert.equal(receipt.baselineVersion, baseline.version)
   assert.equal(receipt.baselinePackageSha256, baseline.packageSha256)
   assert.equal(receipt.baselineExecutableSha256, baseline.executableSha256)
   assert.equal(receipt.rollbackVerifiedDetectionOffInSettings, true)
   assert.ok(typeof receipt.rollbackDocumentId === 'string' && receipt.rollbackDocumentId)
   assert.notEqual(exports.globalOff.sha256, exports.disabled.sha256)
  } else {
   assert.equal(receipt.baselinePackageSha256, '28bea20243485cdb985293d26a9b3061d8527240c3da1867012f1d6194833fb4')
   assert.equal(receipt.baselineExecutableSha256, 'fdc1a06e9b1ffe2ca0050558c83b7f86dde3e306842801f0d9a2df5481eedca7')
  }
  assert.equal(receipt.rollbackPreservedDetectionOff, true)
  assert.equal(receipt.rollbackSavedKnownPreference, true)
  assert.equal(receipt.rollbackPreservedLineNumbersDefault, true, 'Native line-number default must survive rollback and return')
  const edited = crlf.replace(/^# /, '# Recovered ')
  assert.equal(receipt.recoveredSha256, sha(edited))
  assert.equal(receipt.savedSha256, receipt.recoveredSha256)
 } else {
  assert.deepEqual(receipt.ids, ['late-dockerfile', 'alias-python', 'explicit-sed', 'explicit-rpm', 'unrelated-spec'])
  assert.equal(receipt.savedSha256, receipt.fixtureSha256)
  assert.ok(Number.isFinite(receipt.typingMs) && receipt.typingMs >= 0)
 }
 return {path, sha256: sha(bytes), exports, baselineVersion: receipt.baselineVersion, explicitFences: true}
}

if(args.includes('--check'))await check()
if(args.includes('--check-frontend'))await checkFrontend()
if(args.includes('--collect')){
 await checkFrontend();await mkdir(assets,{recursive:true});const platform=args[args.indexOf('--collect')+1]
 const expected={ 'macos-arm64':['darwin','arm64','.dmg'], 'windows-x64':['win32','x64','.exe'], 'ubuntu-26.04-x64':['linux','x64','.deb'] }[platform];assert.ok(expected)
 assert.equal(process.platform,expected[0]);assert.equal(process.arch,expected[1])
 const file=`MarkWriter-${version}-${platform}${expected[2]}`
 const packagePath=join(assets,file)
 if(process.platform!=='darwin'){
  const packageName=`MarkWriter_${version}_${{'windows-x64':'x64-setup','ubuntu-26.04-x64':'amd64'}[platform]}${expected[2]}`
  // Cargo caches can contain previous-version packages. Select the exact current Tauri filename.
  const packages=(await files(join(targetDir,'release/bundle'))).filter(path=>basename(path)===packageName)
  assert.equal(packages.length,1,'Exactly one requested installation format')
  await copyFile(packages[0],packagePath)
 }
 const data=await readFile(packagePath);const acceptance=await json('package-acceptance-results/result.json');assert.equal(acceptance.passed,true)
 const source = process.env.GITHUB_SHA ?? command('git',['rev-parse','HEAD'])
 verifyInstalledEditor(acceptance, {platform, version, source})
 const packageSha256 = sha(data)
 acceptance.packageLicenses = await json('package-acceptance-results/package-licenses.json')
 assert.deepEqual(acceptance.packageLicenses, await expectedPackageLicenses({
  platform, version, source, packageSha256,
 }), 'Offline license receipt must match the exact installer and source files')
 const iconSources=await verifyDesktopIconSources(root)
 let baseline,signing,binaryInspection,iconInspection
 if(process.platform==='darwin'){
  const binary=join(acceptance.installed,'MarkWriter.app/Contents/MacOS/markwriter')
  assert.equal(command('lipo',['-archs',binary]),'arm64')
  binaryInspection={format:'Mach-O',architecture:'arm64',sha256:sha(await readFile(binary)),details:command('file',['-b',binary])}
  baseline={os:command('sw_vers',[]),webview:command('/usr/bin/defaults',['read','/System/Library/Frameworks/WebKit.framework/Resources/Info','CFBundleVersion'])}
  const app=join(acceptance.installed,'MarkWriter.app')
  assert.equal(acceptance.packageSha256,packageSha256,'Final macOS DMG must match the installed receipt')
  async function verifyReceipt(path, expectedHashes) {
   const receiptBytes=await readFile(join(root,'package-acceptance-results',path))
   const receipt=JSON.parse(receiptBytes)
   assert.equal(receipt.passed,true,'Required macOS qualification: '+path)
   for(const [field,hash] of Object.entries(expectedHashes)){
    assert.equal(receipt[field],hash,`Qualification hash mismatch for ${path} (${field})`)
   }
   return { path, sha256:sha(receiptBytes) }
  }
  const renderer=join(app,'Contents/PlugIns/MarkWriterQuickLook.appex/Contents/Resources/quicklook-render.js')
  const exportedHtml=await readFile(join(root,'package-acceptance-results/editor-export/export.html'))
  assert.ok(exportedHtml.length,'Retained native HTML export required')
  const exportSha256=sha(exportedHtml)
  acceptance.hostedMacOS={
   directFinderGutters:await verifyReceipt('quicklook-gutters.json',{rendererSha256:sha(await readFile(renderer))}),
   directQuickLook:await verifyReceipt('quicklook-plantuml-package.json',{rendererSha256:sha(await readFile(renderer))}),
   finderDbml:await verifyReceipt('finder-dbml/result.json',{packageSha256}),
   finderPlantUml:await verifyReceipt('finder-plantuml/result.json',{packageSha256}),
   installedAppExport:{
    ...await verifyReceipt('editor-export/result.json',{packageSha256,executableSha256:binaryInspection.sha256,exportSha256}),
    html:{path:'editor-export/export.html',sha256:exportSha256},
   },
  }
  if (releaseChecksFor(version).archivePreview) {
   acceptance.hostedMacOS.coldOpen = await verifyReceipt('cold-open.json', {packageSha256, executableSha256: binaryInspection.sha256})
   const path = 'editor-export/sample-markdown-previews.json'
   const receipt = await readFile(join(root, 'package-acceptance-results', path))
   const expected = (await readSampleEntries())
    .filter(({ name }) => /\.(md|markdown|mdown|mkd)$/i.test(name))
    .map(({ name, data }) => [name, sha(data)])
   const observed = JSON.parse(receipt).map(({ filename, sha256 }) => [filename, sha256])
   assert.deepEqual(observed.sort(), expected.sort(), 'Each distributed Markdown sample opened in offline native Preview')
   acceptance.hostedMacOS.sampleMarkdownPreviews = { path, sha256: sha(receipt), files: observed.length }
  }
  const details=await readFile(join(root,'package-acceptance-results/signature.txt'),'utf8')
  const quickLookDetails=await readFile(join(root,'package-acceptance-results/quicklook-signature.txt'),'utf8')
  for(const signature of [details,quickLookDetails]){
   assert.match(signature,/^Signature=adhoc$/m)
   assert.match(signature,/^TeamIdentifier=not set$/m)
   assert.match(signature,/^Sealed Resources version=2 /m)
  }
  signing={status:'ad-hoc',sealed:true,strictVerified:true,trusted:false,notarized:false,details,quickLookDetails}
  const iconName=command('plutil',['-extract','CFBundleIconFile','raw',join(app,'Contents/Info.plist')]);assert.equal(iconName,'icon.icns')
  const installedIcon=join(app,'Contents/Resources',iconName),iconHash=sha(await readFile(installedIcon))
  assert.equal(iconHash,iconSources.find(icon=>icon.path.endsWith('.icns')).sha256,'Installed macOS icon bytes')
  iconInspection={verified:true,method:'Installed bundle CFBundleIconFile and source-byte equality',installed:[{path:installedIcon,sha256:iconHash}],sources:iconSources}
 }else if(process.platform==='linux'){
  const binary=process.env.MARKWRITER_BINARY,details=command('file',['-b',binary])
  assert.ok(details.startsWith('ELF 64-bit LSB') && details.includes('x86-64'),'Installed ELF architecture')
  binaryInspection={format:'ELF',architecture:'x64',sha256:sha(await readFile(binary)),details}
  baseline={os:await readFile('/etc/os-release','utf8'),kernel:command('uname',['-r']),webview:command('pkg-config',['--modversion','webkit2gtk-4.1'])};assert.ok(baseline.os.includes('VERSION_ID="26.04"'))
  baseline.packageName=command('dpkg-deb',['--field',packagePath,'Package'])
  assert.equal(baseline.packageName,'mark-writer')
  signing={status:'unsigned',trusted:false};assert.ok(command('dpkg-deb',['--field',packagePath,'Version']).includes(version));assert.equal(command('dpkg-deb',['--field',packagePath,'Architecture']),'amd64')
  const desktopPath='/usr/share/applications/MarkWriter.desktop',desktop=await readFile(desktopPath,'utf8')
  assert.match(desktop,/^Icon=markwriter$/m,'Desktop entry native icon identity')
  const installed=[]
  for(const icon of iconSources.filter(icon=>icon.dimensions)){
   // Tauri 2.8.3 keeps physical PNG dimensions and adds @2 for retina filenames.
   // https://github.com/tauri-apps/tauri/blob/tauri-cli-v2.8.3/crates/tauri-bundler/src/bundle/linux/freedesktop/mod.rs
   const size=icon.dimensions[0],density=icon.path.includes('@2x')?'@2':'',path=`/usr/share/icons/hicolor/${size}x${size}${density}/apps/markwriter.png`,hash=sha(await readFile(path))
   assert.equal(hash,icon.sha256,'Installed Linux icon bytes: '+path);installed.push({path,sha256:hash,dimensions:icon.dimensions})
  }
  iconInspection={verified:true,method:'Installed hicolor icon bytes and desktop entry',desktop:{path:desktopPath,sha256:sha(desktop)},installed,sources:iconSources}
 }else{
  const installedBinary=await readFile(process.env.MARKWRITER_BINARY);assert.equal(peArchitecture(installedBinary),'x64');binaryInspection={format:'PE',architecture:peArchitecture(installedBinary),sha256:sha(installedBinary)}
  assert.ok(acceptance.actualWebviewPaths?.every(p=>p.toLowerCase()===process.env.MARKWRITER_WEBVIEW_RUNTIME?.toLowerCase()) && acceptance.actualWebviewPaths.length)
  baseline=JSON.parse(command('pwsh',['-NoProfile','-Command',`$o=Get-CimInstance Win32_OperatingSystem;$w=Get-Item -LiteralPath $env:MARKWRITER_WEBVIEW_RUNTIME;@{os=$o.Caption;version=$o.Version;build=$o.BuildNumber;webview=$w.VersionInfo.FileVersion;webviewPath=$w.FullName}|ConvertTo-Json -Compress`]))
  const status=command('pwsh',['-NoProfile','-Command',`(Get-AuthenticodeSignature -LiteralPath '${packagePath.replaceAll("'","''")}').Status.ToString()`]);assert.equal(status,'NotSigned');signing={status:'unsigned',authenticode:status,trusted:false}
  const nativeIcon=JSON.parse(command('pwsh',['-NoProfile','-File',join(root,'tools/verify-installed-icon-windows.ps1'),'-Binary',process.env.MARKWRITER_BINARY,'-Reference',join(root,'src-tauri/icons/32x32.png'),'-Output',join(root,'package-acceptance-results/native-associated-icon.png')]))
  assert.equal(nativeIcon.verified,true)
  iconInspection={...nativeIcon,sources:iconSources,sha256:sha(await readFile(nativeIcon.preview))}
 }
 if (includesBackupQualification(version)) {
  Object.assign(acceptance, await collectBackupReceipt(binaryInspection.sha256, packageSha256))
 }
 if (version.startsWith('2.29.') || includesMixedFenceRollback(version)) {
  acceptance.mixedFences = await collectMixedFenceReceipt(source, binaryInspection.sha256, packageSha256)
 }
 if (releaseChecksFor(version).sampleHelp) acceptance.sampleHelp = await collectSampleHelpReceipt(source)
 if (includesNativeSampleDownload(version)) {
  acceptance.sampleDownload = await collectSampleDownloadReceipt(source, binaryInspection.sha256, packageSha256)
  acceptance.editorLineNumbers = await collectEditorLineNumbersReceipt(source, binaryInspection.sha256, packageSha256)
 }
 const frontend=[];for(const path of await files(join(root,'frontend/dist')))frontend.push({path:relative(join(root,'frontend/dist'),path).split(/[\\/]/).join('/'),sha256:sha(await readFile(path))})
 const publicVersion = process.env.MARKWRITER_PUBLIC_VERSION
 acceptance.updateChecks = { publicVersion }
 for (const network of ['offline', 'online']) {
  const path = updateReceiptPath(platform, network)
  const bytes = await readFile(join(root, 'package-acceptance-results', path))
  verifyUpdateReceipt(JSON.parse(bytes), {
   platform, network, version, publicVersion, source, executableSha256: binaryInspection.sha256,
  })
  acceptance.updateChecks[network] = { path, sha256: sha(bytes) }
 }
 const manifest={schemaVersion:1,product:'MarkWriter',technology:'Tauri 2',version,source,buildRun:process.env.GITHUB_RUN_ID??null,buildUrl:process.env.GITHUB_RUN_ID?`https://github.com/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`:null,platform,architecture:process.arch,asset:{name:file,size:data.length,sha256:packageSha256},signing,iconInspection,baseline,binaryInspection,runner:{image:process.env.ImageOS??null,imageVersion:process.env.ImageVersion??null},toolchain:{node:process.version,rust:command('rustc',['--version']),tauriCli:JSON.parse(await readFile(join(root,'frontend/node_modules/@tauri-apps/cli/package.json'),'utf8')).version},frontend,acceptance}
 await writeFile(join(assets,`${platform}.manifest.json`),JSON.stringify(manifest,null,2)+'\n')
 await copyFile(thirdPartyNotices,join(assets,'THIRD_PARTY_NOTICES.txt'))
 // Checkout line endings vary by OS; this shared release asset must have one
 // deterministic byte representation when the platform artifacts are merged.
 const installationGuide=await readFile(join(root,releasePolicy.installationGuide),'utf8')
 await writeFile(join(assets,'INSTALL-UPGRADE-ROLLBACK.md'),installationGuide.replaceAll('\r\n','\n'))
 console.log('Collected',file,manifest.asset.sha256)
}
if(args.includes('--attach-profile-rollback')){
 assert.equal(version, releasePolicy.version)
 const platforms = {win32: 'windows-x64', linux: 'ubuntu-26.04-x64'}
 const platform = platforms[process.platform]
 const rollbackBaseline = rollbackBaselineFor(version)
 const baseline = rollbackBaseline.packages[platform]
 assert.ok(baseline && process.arch === 'x64')
 const manifestPath = join(assets, `${platform}.manifest.json`)
 const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
 const path = 'profile-rollback.json'
 const bytes = await readFile(join(root, 'package-acceptance-results', path))
 const receipt = JSON.parse(bytes)
 const fixture = '# Profile rollback\r\n\r\nGrüße, café 🧪.  \r\nFinal line'
 assert.match(process.env.GITHUB_SHA, /^[0-9a-f]{40}$/)
 assert.equal(manifest.version, version)
 assert.equal(manifest.source, process.env.GITHUB_SHA)
 assert.equal(manifest.platform, platform)
 assert.equal(manifest.acceptance.passed, true)
 for (const [field, value] of Object.entries({
  passed: true, source: manifest.source, platform: process.platform, arch: process.arch,
  candidateVersion: version, candidatePackageSha256: manifest.asset.sha256,
  candidateExecutableSha256: manifest.binaryInspection.sha256,
  baselineVersion: rollbackBaseline.version, baselineSource: rollbackBaseline.source,
  baselinePackageSha256: baseline.packageSha256, baselineExecutableSha256: baseline.executableSha256,
  fixtureSha256: sha(fixture), recoveredSha256: sha('Z' + fixture), savedSha256: sha('Z' + fixture),
  rollbackPreservedDetectionOff: true, rollbackSavedKnownPreference: true, candidateReturnVerified: true, originalProfilePreserved: true,
  candidateSavedLineNumbersOff: true, baselinePreservedLineNumbersDefault: true, returnedLineNumbersDefault: true,
 })) assert.equal(receipt[field], value, `Installed profile rollback receipt: ${field}`)
 manifest.acceptance.profileRollback = {path, sha256: sha(bytes), baselineVersion: receipt.baselineVersion}
 await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
}
async function stageSampleArchive(source) {
 assert.equal(command('git', ['rev-parse', 'HEAD']), source, 'Build samples from the qualified release checkout')
 assert.equal(command('git', ['status', '--porcelain', '--untracked-files=no']), '', 'Release inputs must match the qualified revision')
 const name = `MarkWriter-${version}-samples.zip`
 const scratch = await mkdtemp(join(tmpdir(), 'markwriter-release-samples-'))
 try {
  const builds = [join(scratch, 'first'), join(scratch, 'second')]
  const archives = []
  for (const output of builds) {
   await mkdir(output)
   command(process.execPath, ['tools/build-samples.mjs', output])
   assert.deepEqual(await readdir(output), [name], 'One versioned sample archive is required')
   archives.push(await readFile(join(output, name)))
  }
  assert.ok(archives[0].equals(archives[1]), 'The sample archive must rebuild byte-for-byte')
  assert.ok(archives[0].length > 0)
  await writeFile(join(assets, name), archives[0])
  return {name, version, source, size: archives[0].length, sha256: sha(archives[0])}
 } finally {
  await rm(scratch, {recursive: true, force: true})
 }
}

if(args.includes('--aggregate')){
 const manifests=await Promise.all((await readdir(assets)).filter(name=>name.endsWith('.manifest.json')).map(async name=>JSON.parse(await readFile(join(assets,name),'utf8'))))
 await verifyReleaseAssets(assets,manifests,{version,source:process.env.GITHUB_SHA})
 const notices = await readFile(join(assets, 'THIRD_PARTY_NOTICES.txt'))
 assert.ok(notices.equals(await readFile(thirdPartyNotices)), 'Public notices must match the offline package notices')
 const shellPreviews=await verifyShellPreviewAssets(assets,{version,source:process.env.GITHUB_SHA})
 const samples = await stageSampleArchive(process.env.GITHUB_SHA)
 for (const manifest of manifests) {
  const receipt = manifest.acceptance.sampleHelp
  const path = manifest.platform === 'macos-arm64' ? 'editor-export/sample-help.json' : 'sample-help.json'
  assert.equal(receipt?.path, path, 'Installed sample walkthrough required')
  assert.match(receipt.sha256, /^[a-f0-9]{64}$/)
  assert.equal(receipt.archiveSha256, samples.sha256, 'Installed walkthrough must use the staged archive bytes')
  if (includesNativeSampleDownload(version)) {
   assert.equal(manifest.acceptance.sampleDownload.archiveSha256, samples.sha256, 'Native download must use the staged archive bytes')
  }
 }
 await writeFile(join(assets,'release-manifest.json'),JSON.stringify({schemaVersion:1,version,source:process.env.GITHUB_SHA,prerelease:releasePolicy.prerelease,makeLatest:releasePolicy.makeLatest,platforms:manifests,shellPreviews,samples},null,2)+'\n')
 const sums=[];for(const name of (await readdir(assets)).filter(n=>n!=='SHA256SUMS').sort())sums.push(`${sha(await readFile(join(assets,name)))}  ${name}`)
 await writeFile(join(assets,'SHA256SUMS'),sums.join('\n')+'\n')
 console.log('Verified final assets and generated SHA256SUMS')
}
if(args.includes('--create-draft')){
 await check()
 assert.equal(process.env.GITHUB_REF_TYPE,'tag')
 command('gh',draftReleaseArgs(version,(await readdir(assets)).sort()))
}
