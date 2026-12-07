import assert from 'node:assert/strict'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sha256 } from './profile-rollback-acceptance.mjs'

export async function verifyInstalledSampleDownload({ version, artifacts, dir, executable, delivery, menu, click, run, wait, sampleDialog }) {
  const filename = `MarkWriter-${version}-samples.zip`
  const destination = join(dir, 'chosen-sample-folder')
  await mkdir(destination)
  const saved = join(destination, filename)
  const staged = await readFile(join(artifacts, 'sample-pack', filename))
  const receipt = {
    passed: false, source: process.env.GITHUB_SHA, version, platform: process.platform, arch: process.arch,
    executableSha256: sha256(await readFile(executable)), archiveSha256: delivery.archiveSha256, cases: [],
  }
  const receiptPath = join(artifacts, 'sample-download.json')
  const record = async name => {
    if (name) receipt.cases.push(name)
    await writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n')
  }
  const choose = () => menu('Help', 'Download Sample Files…')
  const status = text => wait(() => run(`return document.querySelector('.sample-download')?.textContent.includes(arguments[0]);`, text), text)
  await record()
  await choose()
  await sampleDialog('dismiss-chooser', destination)
  await status('cancelled')
  assert.deepEqual(await readdir(destination), [])
  await record('chooser-dismissed')

  await choose()
  await sampleDialog('choose-folder', destination)
  await status('Sample ZIP saved')
  assert.deepEqual(await readFile(saved), staged)
  assert.equal(sha256(staged), delivery.archiveSha256)
  await record('changed-destination')

  await delivery.setScenario('bad-checksum')
  await choose()
  await sampleDialog('choose-folder', destination)
  await sampleDialog('replace', destination)
  await status('did not match')
  assert.deepEqual(await readFile(saved), staged)
  await record('checksum-failure-preserved-existing')

  await delivery.setScenario('slow')
  await choose()
  await sampleDialog('choose-folder', destination)
  await sampleDialog('replace', destination)
  await status('Downloading sample files')
  await click('//section[@aria-label="Sample download"]//button[normalize-space(.)="Cancel Download"]')
  await status('cancelled')
  assert.deepEqual(await readFile(saved), staged)
  assert.deepEqual(await readdir(destination), [filename])
  await record('cancelled-preserved-existing')

  const rejected = join(dir, 'rejected-sample-folder')
  await mkdir(rejected)
  for (const [scenario, message] of [
    ['unavailable', 'unavailable on GitHub'],
    ['truncated', 'ended before all bytes'],
    ['oversized', 'size limit'],
    ['invalid-zip', 'not a valid MarkWriter sample ZIP'],
    ['disconnect', 'Could not reach GitHub'],
    ['slow', 'timed out'],
  ]) {
    await delivery.setScenario(scenario)
    await choose()
    await sampleDialog('choose-folder', rejected)
    await wait(() => run(`return document.querySelector('.sample-download [role=alert]')?.textContent.includes(arguments[0]);`, message), message, 40_000)
    assert.deepEqual(await readdir(rejected), [])
    assert.deepEqual(await readFile(saved), staged)
    await record(scenario === 'slow' ? 'timeout' : scenario)
  }
  await click('//section[@aria-label="Sample download"]//button[normalize-space(.)="Dismiss"]')
  receipt.passed = true
  receipt.savedSha256 = sha256(await readFile(saved))
  await record()
  return 'Native Help download saved the exact staged ZIP in the selected folder and retained it after checksum failure and cancellation'
}
