import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { readFile, writeFile, mkdtemp } from 'node:fs/promises'
import { createServer as httpServer } from 'node:http'
import { createServer as httpsServer } from 'node:https'
import { connect } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'

const origin = 'github.com'
const loopback = '127.0.0.1'
const digest = bytes => createHash('sha256').update(bytes).digest('hex')

async function qualificationCertificates(directory) {
  const openssl = process.platform === 'win32'
    ? join(process.env.ProgramFiles, 'Git', 'usr', 'bin', 'openssl.exe') : 'openssl'
  const ca = join(directory, 'qualification-ca.pem')
  const caKey = join(directory, 'qualification-ca.key')
  const key = join(directory, 'qualification-server.key')
  const cert = join(directory, 'qualification-server.pem')
  const csr = join(directory, 'qualification-server.csr')
  const config = join(directory, 'certificate.cnf')
  await writeFile(config, `[req]
  distinguished_name = dn
  prompt = no
  [dn]
  CN = MarkWriter staged qualification
  [ca]
  basicConstraints = critical,CA:true
  keyUsage = critical,keyCertSign,cRLSign
  [server]
  basicConstraints = critical,CA:false
  keyUsage = critical,digitalSignature,keyEncipherment
  extendedKeyUsage = serverAuth
  subjectAltName = DNS:${origin}
`, { flag: 'wx' })
  const command = args => execFileSync(openssl, args, { stdio: 'pipe', timeout: 15_000 })
  command(['req', '-new', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-keyout', caKey,
    '-out', ca, '-config', config, '-extensions', 'ca'])
  command(['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-out', csr, '-keyout', key, '-config', config])
  command(['x509', '-req', '-in', csr, '-CA', ca, '-CAkey', caKey, '-CAcreateserial', '-days', '1',
    '-out', cert, '-extfile', config, '-extensions', 'server'])
  return { ca, key: await readFile(key), cert: await readFile(cert) }
}

async function listen(server) {
  server.listen({ host: loopback, port: 0 })
  await once(server, 'listening')
  return server.address().port
}

export async function openStagedSampleDelivery(version, archivePath, checksumsPath) {
  assert.match(version, /^\d+\.\d+\.\d+$/)
  const directory = await mkdtemp(join(tmpdir(), 'markwriter-staged-delivery-'))
  const [archive, checksums, certs] = await Promise.all([
    readFile(archivePath), readFile(checksumsPath), qualificationCertificates(directory),
  ])
  const archiveName = `MarkWriter-${version}-samples.zip`
  const base = `/rheiger/markWriter/releases/download/v${version}/`
  const archiveSha256 = digest(archive)
  assert.equal(checksums.toString('utf8'), `${archiveSha256}  ${archiveName}\n`, 'Exact staged ZIP checksum required')
  const scenarioPath = join(directory, 'scenario')
  await writeFile(scenarioPath, 'valid', { flag: 'wx' })
  const requests = []
  const sockets = new Set()
  function track(server) {
    server.on('connection', socket => {
      sockets.add(socket)
      socket.once('close', () => sockets.delete(socket))
    })
  }
  function send(response, bytes, status = 200, length = bytes.length) {
    response.writeHead(status, { 'content-length': length, 'connection': 'close' })
    response.end(bytes)
  }
  const tls = httpsServer({ key: certs.key, cert: certs.cert }, (request, response) => {
    void (async () => {
      if (request.method !== 'GET' || request.headers.host !== origin ||
          ![base + 'SHA256SUMS', base + archiveName].includes(request.url)) {
        response.writeHead(404).end()
        return
      }
      const scenario = (await readFile(scenarioPath, 'utf8')).trim()
      requests.push({ scenario, path: request.url })
      assert.ok(requests.length <= 128, 'Unexpected repeated requests during staged sample qualification')
      if (scenario === 'unavailable') {
        response.writeHead(404).end()
        return
      }
      if (scenario === 'disconnect') {
        response.destroy()
        return
      }
      const invalid = Buffer.from('This is not a ZIP.\n')
      if (request.url.endsWith('/SHA256SUMS')) {
        const body = scenario === 'invalid-zip' ? Buffer.from(`${digest(invalid)}  ${archiveName}\n`) : checksums
        send(response, body)
        return
      }
      switch (scenario) {
        case 'valid': send(response, archive); break
        case 'invalid-zip': send(response, invalid); break
        case 'bad-checksum': send(response, Buffer.concat([archive, Buffer.from('changed')])); break
        case 'truncated': send(response, archive.subarray(0, 16), 200, archive.length); break
        case 'oversized': send(response, Buffer.alloc(0), 200, 32 * 1024 * 1024); break
        case 'slow': {
          response.writeHead(200, { 'content-length': archive.length })
          response.write(archive.subarray(0, 64))
          const timer = setTimeout(() => response.end(archive.subarray(64)), 35_000)
          response.once('close', () => clearTimeout(timer))
          break
        }
        default: response.destroy(); break
      }
    })().catch(() => response.destroy())
  })
  track(tls)
  const tlsPort = await listen(tls)
  const proxy = httpServer((_request, response) => response.writeHead(403).end())
  proxy.on('connect', (request, client, head) => {
    if (request.url !== `${origin}:443`) {
      client.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    const upstream = connect({ host: loopback, port: tlsPort })
    client.on('error', () => upstream.destroy())
    upstream.on('error', () => client.destroy())
    client.once('close', () => upstream.destroy())
    upstream.once('close', () => client.destroy())
    upstream.once('connect', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      upstream.write(head)
      upstream.pipe(client).pipe(upstream)
    })
  })
  track(proxy)
  const proxyPort = await listen(proxy)
  const env = { ...process.env }
  const isolated = new Set(['https_proxy', 'all_proxy', 'no_proxy', 'ssl_cert_file', 'ssl_cert_dir'])
  for (const name of Object.keys(env)) if (isolated.has(name.toLowerCase())) delete env[name]
  Object.assign(env, {
    HTTPS_PROXY: `http://${loopback}:${proxyPort}`,
    NO_PROXY: 'localhost,127.0.0.1,::1',
    SSL_CERT_FILE: certs.ca,
    MARKWRITER_STAGED_SAMPLE_SCENARIO: scenarioPath,
  })
  return {
    env, requests, archiveSha256, scenarioPath,
    setScenario: scenario => writeFile(scenarioPath, scenario),
    close: async () => {
      for (const socket of sockets) socket.destroy()
      await Promise.all([proxy, tls].map(server => new Promise(resolveClose => server.close(resolveClose))))
    },
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [version, archive, program, ...args] = process.argv.slice(2)
  assert.ok(version && archive && program, 'Usage: staged-sample-delivery.mjs VERSION ZIP PROGRAM [ARGS]')
  const delivery = await openStagedSampleDelivery(version, archive, join(dirname(archive), 'SHA256SUMS'))
  try {
    const subprocess = spawn(program, args, { cwd: process.cwd(), env: delivery.env, stdio: 'inherit' })
    const [code] = await once(subprocess, 'exit')
    process.exitCode = code ?? 1
  } finally {
    await writeFile(resolve('package-acceptance-results/staged-sample-requests.json'), JSON.stringify(delivery.requests, null, 2) + '\n')
    await delivery.close()
  }
}
