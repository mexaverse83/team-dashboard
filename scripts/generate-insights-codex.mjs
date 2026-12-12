#!/usr/bin/env node
// Generates AI insights via Codex CLI (ChatGPT-subscription auth — no API key)
// and writes them to the finance_insights_cache table that the dashboard reads.
//
// Usage: npm run insights:codex
//        node scripts/generate-insights-codex.mjs [--base-url http://localhost:3000]
//
// Requires: `codex login` done (ChatGPT sign-in), .env.local with Supabase URL
// + anon key, and NEXT_PUBLIC_AUTH_BYPASS=1 so the local summary API is open.
// If no dev server is running at the base URL, one is started and stopped.
// With FINANCE_API_KEY set, the brief is stored through POST /api/finance/insights
// and every run (ok or failed) lands in the automation ledger, so the app's
// health panel shows when the home-PC brief stops arriving (AUTO-02, AUTO-06).

import { spawn, spawnSync } from 'node:child_process'
import { accessSync, constants, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, dirname, delimiter } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MONA_MODEL, monaArgs } from '../src/lib/codex-cli.mjs'
import { buildInsightsPrompt, normalizeInsights, parseInsightsResponse } from '../src/lib/insights-prompt.mjs'

// The shared CONTROLLABLE set (Node 22.18+/23.6+ strips the TS types natively).
// Older Node falls back to the prompt's own "not fixed" rule.
const { CONTROLLABLE } = await import('../src/lib/controllable-categories.ts').catch(() => ({ CONTROLLABLE: null }))

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

function loadEnvLocal() {
  const env = {}
  const raw = readFileSync(join(repoRoot, '.env.local'), 'utf8')
  for (const line of raw.split('\n')) {
    const m = line.replace(/\r$/, '').match(/^([A-Z0-9_]+)=(.*)$/)
    if (m) env[m[1]] = m[2]
  }
  return env
}

const env = loadEnvLocal()
const SUPABASE_URL = env.NEXT_PUBLIC_SUPABASE_URL
const SUPABASE_KEY = env.NEXT_PUBLIC_SUPABASE_ANON_KEY
if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local')
  process.exit(1)
}

// Prefer the production summary: it runs with the service role and sees
// RLS-hidden tables (finance_recurring_income holds the salaries!). The local
// dev server only has the anon key, which understates income by ~$195k/mo and
// makes every cash-flow insight a false alarm. Requires FINANCE_API_KEY in .env.local
// (the service-role key is not an API key); falls back to localhost otherwise.
const PROD_URL = env.INSIGHTS_SUMMARY_URL || 'https://finance.autonomis.co'
const API_KEY = env.FINANCE_API_KEY || ''

const baseUrlArg = process.argv.indexOf('--base-url')
const BASE_URL = baseUrlArg > -1 ? process.argv[baseUrlArg + 1] : 'http://localhost:3000'
const useProd = Boolean(API_KEY) && baseUrlArg === -1

async function fetchSummary() {
  const url = `${useProd ? PROD_URL : BASE_URL}/api/finance/summary?months=3`
  const res = await fetch(url, { headers: useProd ? { 'x-api-key': API_KEY } : {}, signal: AbortSignal.timeout(20000), redirect: 'error' })
  if (!res.ok) throw new Error(`summary ${res.status}: ${(await res.text()).slice(0, 200)}`)
  return res.json()
}

// WEST readiness data is enrichment — generation proceeds without it.
async function fetchOptional(path) {
  try {
    const url = `${useProd ? PROD_URL : BASE_URL}/api/finance/${path}`
    const res = await fetch(url, { headers: useProd ? { 'x-api-key': API_KEY } : {}, signal: AbortSignal.timeout(20000), redirect: 'error' })
    return res.ok ? await res.json() : null
  } catch {
    return null
  }
}

// Task Scheduler runs a non-login shell whose PATH finds the Windows npm shim
// (/mnt/c/.../npm/codex), which fails with "Missing optional dependency
// @openai/codex-linux-x64". Prefer the native ~/.local/bin binary, then any
// PATH entry outside /mnt/c (AUTO-02). CODEX_BIN overrides both.
function resolveCodexBinary(env = process.env) {
  const executable = (file) => {
    try {
      accessSync(file, constants.X_OK)
      return true
    } catch {
      return false
    }
  }
  if (env.CODEX_BIN && executable(env.CODEX_BIN)) return env.CODEX_BIN
  const local = join(env.HOME || homedir(), '.local', 'bin', 'codex')
  if (executable(local)) return local
  for (const dir of String(env.PATH || '').split(delimiter)) {
    if (!dir || dir.startsWith('/mnt/c/')) continue
    const candidate = join(dir, 'codex')
    if (executable(candidate)) return candidate
  }
  return null
}

// Run ledger (API key only — the anon key never writes automation tables).
async function logRun(status, error, details) {
  if (!API_KEY) return
  try {
    await fetch(`${useProd ? PROD_URL : BASE_URL}/api/finance/automation/runs`, {
      method: 'POST',
      headers: { 'x-api-key': API_KEY, 'Content-Type': 'application/json', 'x-automation-trigger': 'codex' },
      body: JSON.stringify({ job: 'insights', status, error: error ? String(error).slice(0, 1000) : null, started_at: startedAt.toISOString(), details }),
    })
  } catch {
    // The ledger is best-effort; the brief itself already failed or succeeded.
  }
}

const startedAt = new Date()

async function serverIsUp() {
  try {
    const res = await fetch(`${BASE_URL}/api/finance/summary?months=3`, { method: 'HEAD' })
    return res.status < 500
  } catch {
    return false
  }
}

async function main() {
  // 1. Ensure a local server is available for the summary API
  let devServer = null
  if (useProd) {
    console.log(`Using production summary at ${PROD_URL} (service-role numbers).`)
  } else if (!(await serverIsUp())) {
    console.log(`No server at ${BASE_URL} — starting npm run dev ...`)
    devServer = spawn('npm', ['run', 'dev'], { cwd: repoRoot, detached: true, stdio: 'ignore' })
    const deadline = Date.now() + 120_000
    while (!(await serverIsUp())) {
      if (Date.now() > deadline) throw new Error('dev server did not become ready within 120s')
      await new Promise((r) => setTimeout(r, 2000))
    }
  }

  try {
    // 2. Fetch summary and build the MONA prompt
    console.log('Fetching finance summary ...')
    const data = await fetchSummary()
    const [west, retirement, planner, wealth, rates] = await Promise.all(['investments/west-projection', 'retirement', 'planner', 'net-worth?days=210', 'mortgage-rates'].map(fetchOptional))
    console.log(west ? 'WEST projection included.' : 'WEST projection unavailable — continuing without it.')
    let prompt = buildInsightsPrompt(data, west, { controllable: CONTROLLABLE ?? undefined, lang: env.FINANCE_LOCALE })
    if (west && retirement) {
      // The scheduled brief can also run on older versions of Node without native TS.
      const context = await import('../src/lib/mona-context.mjs').catch(() => null)
      if (context) prompt += '\n\n' + context.familyContext(data, west, retirement, planner, wealth, rates) +
        '\nWEST OCTOBER PAYOFF is the primary decision for full payment in October 2027. Distinguish later handover from payment. Use its verdict and disclose any changes to retirement or furnishings, never treat a projection as a verified quote. If missing, state that and do not estimate a loan from delivery assets. An aggregate WEST projection includes tentative funding. Never infer cash sufficiency from it. A simulation is not a signed loan or a transfer. Keep the required JSON output and category counts.'
    }
    console.log(`Prompt built (${prompt.length.toLocaleString()} chars). Running codex exec ...`)

    // 3. Run through Codex CLI — billed to the ChatGPT subscription
    const workDir = mkdtempSync(join(tmpdir(), 'wolff-insights-'))
    const outFile = join(workDir, 'last-message.txt')
    const instructions =
      'You are generating data for an API, not chatting. Do not run commands or read files. ' +
      'Respond with ONLY the JSON array requested below — no markdown fences, no commentary.\n\n' + prompt
    const codex = resolveCodexBinary({ ...process.env, CODEX_BIN: env.CODEX_BIN || process.env.CODEX_BIN })
    if (!codex) throw new Error('codex binary not found: install it natively (~/.local/bin/codex) or set CODEX_BIN')
    console.log(`Using ${codex} with ${MONA_MODEL}`)
    const result = spawnSync(
      codex,
      [...monaArgs, '-C', workDir, '-o', outFile, '-'],
      { input: instructions, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    )
    if (result.status !== 0) {
      throw new Error(`codex exec failed (exit ${result.status})`)
    }

    const text = readFileSync(outFile, 'utf8')
    rmSync(workDir, { recursive: true, force: true })
    // Keep the raw response around until the cache insert succeeds, so a
    // failed insert never wastes a generation.
    const rawBackup = join(tmpdir(), 'wolff-insights-raw.txt')
    writeFileSync(rawBackup, text)
    const valid = normalizeInsights(parseInsightsResponse(text))
    if (valid.length < 7) {
      throw new Error(`Only ${valid.length} valid insights parsed — raw response saved to ${rawBackup}`)
    }
    console.log(`Parsed ${valid.length} insights.`)

    // 4. Store the brief. Preferred: the API (service role, logs the run).
    // Fallback without FINANCE_API_KEY: the cache table via the anon key.
    // Live schema: (id, insights_json, generated_at, period_month NOT NULL, expires_at NOT NULL)
    if (API_KEY) {
      // The 7:30 run often starts as the PC wakes up, so a network drop
      // ("fetch failed") must not throw away a finished brief: retry a few times.
      let res
      for (let attempt = 1; ; attempt++) {
        try {
          res = await fetch(`${useProd ? PROD_URL : BASE_URL}/api/finance/insights`, {
            method: 'POST',
            headers: { 'x-api-key': API_KEY, 'Content-Type': 'application/json', 'x-automation-trigger': 'codex' },
            body: JSON.stringify({ insights: valid }),
          })
          if (res.status < 500 || attempt >= 5) break
        } catch (err) {
          if (attempt >= 5) throw new Error(`brief upload failed after ${attempt} tries (${err.message}) — raw response saved to ${rawBackup}`)
        }
        console.log(`Upload attempt ${attempt} failed; retrying in ${attempt * 30}s ...`)
        await new Promise(r => setTimeout(r, attempt * 30_000))
      }
      if (!res.ok) throw new Error(`brief upload failed (${res.status}): ${(await res.text()).slice(0, 300)} — raw response saved to ${rawBackup}`)
    } else {
      const now = new Date()
      const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit' })
        .formatToParts(now).map(p => [p.type, p.value]))
      const res = await fetch(`${SUPABASE_URL}/rest/v1/finance_insights_cache`, {
        method: 'POST',
        headers: {
          apikey: SUPABASE_KEY,
          Authorization: `Bearer ${SUPABASE_KEY}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify({
          insights_json: valid,
          generated_at: now.toISOString(),
          period_month: `${parts.year}-${parts.month}-01`,
          expires_at: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
        }),
      })
      if (!res.ok) throw new Error(`cache insert failed (${res.status}): ${(await res.text()).slice(0, 300)} — raw response saved to ${rawBackup}`)
    }
    rmSync(rawBackup, { force: true })
    console.log('✅ Insights cached — the dashboard will serve them for the next 24h.')
  } finally {
    if (devServer?.pid) {
      try { process.kill(-devServer.pid) } catch { /* already gone */ }
    }
  }
}

main().catch(async (err) => {
  console.error('❌', err.message)
  await logRun('error', err.message)
  process.exit(1)
})
