// Run with Node after a production build. Use the actual script URLs requested
// by each static page and assume a persistent cache across route transitions.
import { strict as assert } from 'node:assert'
import { readFileSync, readdirSync } from 'node:fs'
import { Script } from 'node:vm'
import { gzipSync } from 'node:zlib'

const build = process.env.NEXT_BUILD_DIR || '.next'
const dir = build + '/static/chunks/'
const bundles = new Map(readdirSync(dir).filter(f => f.endsWith('.js')).map(file => {
  const js = readFileSync(dir + file, 'utf8')
  return [file, { js, bytes: Buffer.byteLength(js), gzip: gzipSync(js).length, chart: js.includes('recharts-wrapper') }]
}))
const chartChunks = names => Array.from(names).filter(name => bundles.get(name).chart)
const totals = names => {
  const list = Array.from(names, name => bundles.get(name))
  return { chunks: list.length, bytes: list.reduce((a, b) => a + b.bytes, 0), gzip: list.reduce((a, b) => a + b.gzip, 0) }
}

const check = process.argv.includes('--check')
const seen = new Set()
for (const page of ['reports', 'goals', 'family', 'debt', 'installments', 'emergency-fund']) {
  const html = readFileSync(build + '/server/app/finance/' + page + '.html', 'utf8')
  const chunks = new Set(Array.from(html.matchAll(/<script [^>]*src="\/_next\/static\/chunks\/([^"]+\.js)"/g), m => m[1]))
  if (!chunks.size) throw new Error('No JavaScript found for ' + page)
  console.log(page, totals(chunks), chartChunks(chunks))
  if (check) assert.equal(chartChunks(chunks).length, 1, 'Expected a single Recharts chunk for ' + page)
  for (const name of chunks) seen.add(name)
}
console.log('Unique page scripts', totals(seen))
console.log('Chart scripts on these routes', totals(chartChunks(seen)))
console.log('Chart scripts in build', totals(chartChunks(bundles.keys())))
console.log('All scripts in build', totals(bundles.keys()))
// One cold compilation per unique URL in a fresh Node process. Do not
// execute browser modules or include filesystem and gzip time.
const start = performance.now()
for (const name of seen) new Script(bundles.get(name).js, { filename: name })
console.log('Cold V8 compile (ms)', (performance.now() - start).toFixed(2))
if (check) {
  assert.equal(chartChunks(bundles.keys()).length, 1, 'Recharts was duplicated across production chunks')
  const chartFile = chartChunks(seen)[0]
  for (const page of ['finance', 'finance/transactions', 'finance/login']) {
    const html = readFileSync(build + '/server/app/' + page + '.html', 'utf8')
    assert.ok(!html.includes(chartFile), 'Unexpected Recharts dependency on ' + page)
  }
}
