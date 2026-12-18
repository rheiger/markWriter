import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { recoveredMarkdown, savedMarkdown, sha256 } from './profile-rollback-acceptance.mjs'
import { releasePolicy, rollbackBaselineFor } from './release-policy.mjs'

const platform = process.platform
const windows = platform === 'win32'
const linux = platform === 'linux'
const env = process.env
assert.ok((windows || linux) && process.arch === 'x64' && env.GITHUB_ACTIONS === 'true' &&
  env.RUNNER_ENVIRONMENT === 'github-hosted' && env.RUNNER_OS === (windows ? 'Windows' : 'Linux'),
'An ordinary disposable GitHub-hosted x64 Windows or Ubuntu job is required')
assert.match(env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/)
assert.ok(env.RUNNER_TEMP && resolve(env.RUNNER_TEMP) === env.RUNNER_TEMP, 'Absolute hosted runner temporary directory required')
if (linux) {
  assert.notEqual(process.getuid(), 0, 'Run Ubuntu qualification from the ordinary hosted account')
  const distribution = await readFile('/etc/os-release', 'utf8')
  assert.match(distribution, /^ID=ubuntu$/m)
  assert.match(distribution, /^VERSION_ID="26\.04"$/m)
}

const platformName = windows ? 'windows-x64' : 'ubuntu-26.04-x64'
const binary = windows ? join(env.ProgramFiles, 'MarkWriter', 'markwriter.exe') : '/usr/bin/markwriter'
assert.equal(await realpath(env.MARKWRITER_BINARY), await realpath(binary), 'Use the ordinary installed package path')
if (windows) assert.ok(env.MARKWRITER_GSUDO && env.MARKWRITER_NATIVE_DRIVER, 'Use the qualified Windows desktop driver')
const rollbackBaseline = rollbackBaselineFor(releasePolicy.version)
const { version: baselineVersion, source: baselineSource } = rollbackBaseline
const {
  packageSha256: baselinePackageSha256,
  executableSha256: baselineExecutableSha256,
} = rollbackBaseline.packages[platformName]
const suffix = windows ? '.exe' : '.deb'
const root = resolve(import.meta.dirname, '..')
const assets = join(root, 'release-assets')
const results = join(root, 'package-acceptance-results')
const diagnostics = join(results, 'profile-rollback')
await mkdir(diagnostics, { recursive: true })
const receiptPath = join(results, 'profile-rollback.json')
const receipt = {
  passed: false, source: env.GITHUB_SHA, platform, arch: process.arch,
  baselineVersion, baselineSource, baselinePackageSha256, baselineExecutableSha256,
  operations: [],
}
const saveReceipt = () => writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n')
await saveReceipt()

const workspace = await mkdtemp(join(env.RUNNER_TEMP, 'markwriter-profile-rollback-'))
const profile = join(workspace, 'profile')
const trial = join(workspace, 'trial')
const binaryHash = async () => sha256(await readFile(binary))
const readJson = async path => JSON.parse(await readFile(path, 'utf8'))
function command(program, args, extraEnv = {}) {
  return execFileSync(program, args, { cwd: root, stdio: 'inherit', env: { ...env, ...extraEnv }, timeout: 180_000 })
}

const invokeInstaller = (filename, hostPhase) => {
  if (windows) {
    command('pwsh', ['-NoProfile', '-File', join(root, 'tools/profile-rollback-windows.ps1'), '-Phase', hostPhase, '-Installer', filename])
  } else {
    command('sudo', ['dpkg', '--install', filename])
  }
}

async function install(filename, expectedSha256, expectedExecutable, hostPhase, label) {
  assert.equal(sha256(await readFile(filename)), expectedSha256, 'Installer changed before native setup')
  invokeInstaller(filename, hostPhase)
  assert.equal(await binaryHash(), expectedExecutable, label + ' must launch the exact verified binary')
  receipt.operations.push(label)
  await saveReceipt()
}

async function exercise(phase, version, executableSha256) {
  const launchEnvironment = {
    MARKWRITER_ROLLBACK_WORKSPACE: workspace,
    MARKWRITER_PROFILE_DIR: phase === 'seed' ? profile : trial,
    MARKWRITER_BINARY: binary,
  }
  const argumentsForHarness = [join(root, 'tools/installed-package-acceptance.mjs'), '--profile-rollback', phase]
  if (windows) {
    command(env.MARKWRITER_GSUDO, ['--integrity', 'Medium', process.execPath, ...argumentsForHarness], launchEnvironment)
  } else {
    command('sudo', [
      '--preserve-env=MARKWRITER_BINARY,MARKWRITER_PROFILE_DIR,MARKWRITER_ROLLBACK_WORKSPACE,PATH,GITHUB_SHA,GITHUB_ACTIONS,RUNNER_ENVIRONMENT',
      'unshare', '--net', 'bash', join(root, 'tools/package-test-linux.sh'), '--profile-rollback', phase,
    ], launchEnvironment)
  }
  const report = await readJson(join(diagnostics, phase + '.json'))
  assert.ok(report.passed && report.phase === phase && report.aboutVersion === version &&
    report.executableSha256 === executableSha256 && report.source === env.GITHUB_SHA)
  assert.equal(report.platform, platform)
  assert.equal(report.arch, process.arch)
  assert.ok(report.documentId && Number.isInteger(report.interruptedPid))
  assert.equal(await binaryHash(), executableSha256)
  receipt.operations.push(phase)
  await saveReceipt()
  return report
}

try {
  const { version } = await readJson(join(root, 'src-tauri/tauri.conf.json'))
  assert.equal(version, releasePolicy.version)
  const manifest = await readJson(join(assets, platformName + '.manifest.json'))
  assert.equal(manifest.version, version)
  assert.equal(manifest.source, env.GITHUB_SHA)
  assert.equal(manifest.asset.name, `MarkWriter-${version}-${platformName}${suffix}`)
  assert.equal(manifest.binaryInspection.architecture, 'x64')
  assert.match(manifest.asset.sha256, /^[a-f0-9]{64}$/)
  assert.match(manifest.binaryInspection.sha256, /^[a-f0-9]{64}$/)
  receipt.candidateVersion = version
  receipt.candidatePackageSha256 = manifest.asset.sha256
  receipt.candidateExecutableSha256 = manifest.binaryInspection.sha256
  await saveReceipt()

  const candidate = join(assets, manifest.asset.name)
  const previous = join(workspace, `MarkWriter-${baselineVersion}-${platformName}${suffix}`)
  const response = await fetch(`https://github.com/rheiger/markWriter/releases/download/v${baselineVersion}/${basename(previous)}`,
    { signal: AbortSignal.timeout(60_000) })
  assert.ok(response.ok, 'Download exact public rollback package: ' + response.status)
  const previousBytes = Buffer.from(await response.arrayBuffer())
  assert.equal(sha256(previousBytes), baselinePackageSha256)
  await writeFile(previous, previousBytes, { flag: 'wx' })
  receipt.operations.push('verified public rollback installer')
  await saveReceipt()

  await mkdir(profile)
  await install(candidate, manifest.asset.sha256, manifest.binaryInspection.sha256, 'SeedCandidate', 'installed exact candidate')
  const seed = await exercise('seed', version, manifest.binaryInspection.sha256)
  const fixtureSha256 = sha256(savedMarkdown)
  const recoveredSha256 = sha256(recoveredMarkdown)
  assert.equal(seed.fixtureSha256, fixtureSha256)
  assert.equal(seed.recoveredSha256, recoveredSha256)
  assert.equal(seed.rollbackPreservedDetectionOff, true)
  assert.equal(seed.candidateSavedLineNumbersOff, true)
  await cp(profile, trial, { recursive: true, force: false, errorOnExist: true })
  const profileFiles = ['workspace.json', 'preferences.json']
  const originalProfileBytes = await Promise.all(profileFiles.map(name => readFile(join(profile, name))))
  for (const [index, name] of profileFiles.entries()) {
    assert.deepEqual(await readFile(join(trial, name)), originalProfileBytes[index], 'Exact clean profile copy before rollback')
  }
  await install(previous, baselinePackageSha256, baselineExecutableSha256, 'Rollback', 'installed exact public baseline')
  const recovered = await exercise('recover', baselineVersion, baselineExecutableSha256)
  assert.equal(recovered.documentId, seed.documentId)
  assert.equal(recovered.recoveredSha256, recoveredSha256)
  assert.equal(recovered.savedSha256, recoveredSha256)
  assert.equal(recovered.rollbackPreservedDetectionOff, true)
  assert.equal(recovered.rollbackSavedKnownPreference, true)
  assert.equal(recovered.baselinePreservedLineNumbersDefault, true)
  await install(candidate, manifest.asset.sha256, manifest.binaryInspection.sha256, 'ReturnCandidate', 'reinstalled exact candidate')
  const returned = await exercise('return', version, manifest.binaryInspection.sha256)
  assert.equal(returned.documentId, seed.documentId)
  assert.equal(returned.savedSha256, recoveredSha256)
  assert.equal(returned.rollbackPreservedDetectionOff, true)
  assert.equal(returned.rollbackSavedKnownPreference, true)
  assert.equal(returned.returnedLineNumbersDefault, true)
  for (const [index, name] of profileFiles.entries()) {
    assert.deepEqual(await readFile(join(profile, name)), originalProfileBytes[index], 'Original profile preserved during trial')
  }
  const inputBytes = await readFile(join(workspace, 'rollback-input.md'))
  const savedBytes = await readFile(join(workspace, 'rollback-saved.md'))
  assert.equal(sha256(inputBytes), fixtureSha256)
  assert.equal(sha256(savedBytes), recoveredSha256)
  await writeFile(join(diagnostics, 'rollback-input.md'), inputBytes)
  await writeFile(join(diagnostics, 'rollback-saved.md'), savedBytes)
  Object.assign(receipt, {
    passed: true, fixtureSha256, recoveredSha256, savedSha256: recovered.savedSha256,
    rollbackPreservedDetectionOff: true, rollbackSavedKnownPreference: true,
    candidateSavedLineNumbersOff: true, baselinePreservedLineNumbersDefault: true, returnedLineNumbersDefault: true,
    candidateReturnVerified: true, originalProfilePreserved: true,
  })
} catch (error) {
  receipt.error = String(error)
  throw error
} finally {
  await saveReceipt()
}
