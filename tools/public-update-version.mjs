// Independent CI expectation. The installed app still makes its own anonymous requests.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

export function highestPublicVersion(releases) {
  let best
  for (const { draft, prerelease, tag_name: tag } of releases) {
    if (draft !== false || prerelease !== false || typeof tag !== 'string') continue
    if (!/^v?(0|[1-9][0-9]{0,19})(\.(0|[1-9][0-9]{0,19})){2}$/.test(tag)) continue
    const parts = tag.replace(/^v/, '').split('.').map(BigInt)
    if (parts.some(part => part >= 2n ** 64n)) continue
    const diff = best ? parts.findIndex((part, i) => part !== best[i]) : -1
    if (!best || (diff !== -1 && parts[diff] > best[diff])) best = parts
  }
  assert.ok(best, 'No public numeric stable release to check against')
  return best.join('.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pages = execFileSync('gh', [
    'api', '--paginate', 'repos/rheiger/markWriter/releases?per_page=100',
    '--jq', '.[] | {tag_name, draft, prerelease} | @json',
  ], { encoding: 'utf8', timeout: 60_000, maxBuffer: 1024 * 1024 })
  console.log(highestPublicVersion(pages.trim().split(/\r?\n/).map(line => JSON.parse(line))))
}
