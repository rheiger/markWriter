import { codeFixtureCases } from './code-fixtures.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// Extend the installed test only. The downloadable archive and detector corpus
// retain their original bytes and the last line still has no newline.
export async function installedFenceFixture() {
  const dir = new URL('./fixtures/mixed-fences/', import.meta.url)
  const mixed = await readFile(new URL('mixed.md', dir), 'utf8')
  const explicit = await readFile(new URL('explicit.md', dir), 'utf8')
  return mixed + '\n\n' + explicit.trimEnd()
}

const tokens = {
  'explicit-sed': [['keyword', 's'], ['regexp', 'example'], ['symbol', 'replacement'], ['meta', 'g']],
  'explicit-rpm': [['attr', 'Name'], ['attr', 'Version'], ['attr', 'Release'], ['comment', '# offline'],
    ['keyword', '%description'], ['variable', '%{name}'], ['keyword', '%build']],
  'unrelated-spec': [],
}

export function verifyExplicitExport(html, fixture, enabled) {
  for (const [id, expected] of Object.entries(tokens)) {
    // Only inspect this controlled fixture's code, never the stylesheet or another block.
    const section = html.split('>' + id + '</h2>')[1]?.split('<h2')[0]
    const code = section?.match(/<pre[^>]*><code[^>]*>([\s\S]*?)<\/code><\/pre>/)?.[1]
    assert.ok(code, 'Missing installed export for ' + id)
    const [, , body] = codeFixtureCases(fixture.split('## ' + id + '\n')[1])[0]
    const observed = []
    const plain = code.replace(/<span class="hljs-([\w-]+)">([^<]*)<\/span>/g, (_, scope, token) => {
      observed.push([scope, token])
      return token
    })
    assert.equal(plain.replaceAll('&quot;', '"'), body + '\n', 'Exact installed code for ' + id)
    assert.deepEqual(observed, enabled ? expected : [], 'Installed token ranges for ' + id)
  }
}
