import assert from 'node:assert/strict'
import test from 'node:test'
import { summarizeFinderLogs } from './summarize-finder-logs.mjs'
const path = '/test/MarkWriter.app/QuickLookPrototype'
const id = '01234567-89AB-CDEF-0123-456789ABCDEF'
const other = 'AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA'
const event = (message, time, pid = 7, executable = path) => JSON.stringify({ processImagePath: executable, processID: pid, timestamp: time, eventMessage: message })
const start = event(`request=${id} start`, '2026-11-26T12:00:00Z')
const complete = event(`request=${id} completed elapsed_ms=2000`, '2026-11-26T12:00:02Z')
test('pairs exactly one request from the tested executable', () => {
  const result = summarizeFinderLogs([start, complete].join('\n'), path)
  assert.equal(result.elapsedMs, 2000)
  assert.equal(result.requestId, id)
  assert.equal(result.outcome, 'completed')
})
test('rejects interleaved requests even in the same process', () => {
  assert.throws(() => summarizeFinderLogs([start, event(`request=${other} start`, '2026-11-26T12:00:01Z'), complete].join('\n'), path))
})
test('rejects another provider, missing identity and mismatched PID', () => {
  const foreign = event(`request=${other} start`, '2026-11-26T12:00:01Z', 8, '/other')
  assert.throws(() => summarizeFinderLogs([start, foreign, complete].join('\n'), path), /different or unidentified provider/)
  assert.throws(() => summarizeFinderLogs(JSON.stringify({ processImagePath: path, timestamp: '2026-11-26T12:00:02Z', eventMessage: `request=${id} start` }), path))
  assert.throws(() => summarizeFinderLogs([start, event(`request=${id} completed elapsed_ms=2`, '2026-11-26T12:00:02Z', 8)].join('\n'), path))
})
test('distinguishes fallback from completed output', () => {
  const fallback = event(`request=${id} fallback elapsed_ms=8000`, '2026-11-26T12:00:08Z')
  assert.equal(summarizeFinderLogs([start, fallback].join('\n'), path).outcome, 'fallback')
})

test('correlates the deadline to the exact request, PID and selection interval', () => {
  const end = event(`request=${id} fallback elapsed_ms=8002`, '2026-11-26T12:00:08.002Z')
  const time = '2026-11-26T12:00:08.001Z'
  const verify = events => summarizeFinderLogs(events.join('\n'), path, undefined, true)
  const timeout = event(`request=${id} timeout`, time)
  assert.equal(verify([start, timeout, end]).timeout, time)
  for (const events of [
    [start, end], [start, end, timeout], [start, timeout, timeout, end],
    [start, event(`request=${other} timeout`, time), end],
    [start, event(`request=${id} timeout`, time, 8), end],
    [start, event(`request=${id} timeout`, '2026-11-26T12:00:09Z'), end],
    [start, timeout, complete],
  ]) assert.throws(() => verify(events))
})
