import { spawnSync } from 'node:child_process'
import { accessSync, constants, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

export const MONA_MODEL = 'gpt-6.3-astra'
export const monaArgs = [
  'exec',
  '--model',
  MONA_MODEL,
  '--ignore-user-config',
  '--skip-git-repo-check',
  '--ephemeral',
  '-s',
  'read-only',
  '--disable',
  'shell_tool',
  '--disable',
  'apps',
  '-c',
  'web_search="disabled"',
  '-c',
  'model_reasoning_effort="high"',
]

// Background npm jobs on WSL can inherit a PATH that only finds Windows npm's
// Codex shim. Prefer the native user installation, with an explicit override.
/** @param {Partial<NodeJS.ProcessEnv>} env */
export function resolveCodexBinary(env = process.env, home = homedir()) {
  if (env.CODEX_BIN) return env.CODEX_BIN
  const native = join(home, '.local', 'bin', 'codex')
  try {
    accessSync(native, constants.X_OK)
    return native
  } catch {
    return 'codex'
  }
}

export function runCodexPrompt(prompt, { env = process.env, run = spawnSync } = {}) {
  const binary = resolveCodexBinary(env)
  const workDir = mkdtempSync(join(tmpdir(), 'mona-chat-'))
  const outFile = join(workDir, 'answer.txt')
  try {
    const result = run(binary, [...monaArgs, '-C', workDir, '-o', outFile, '-'], {
      input: prompt,
      env,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      timeout: 240000,
    })
    if (result.error) throw new Error(`Codex (${binary}): ${result.error.message}`)
    if (result.status !== 0) {
      // Avoid logging the prompt/financial context printed in Codex's stderr.
      const detail = (result.stderr || '').match(/Error: Missing optional dependency [@a-z0-9_./-]+/i)?.[0]
      throw new Error(
        `Codex (${binary}) exit ${result.status}${result.signal ? ` (${result.signal})` : ''}${detail ? `: ${detail.trim()}` : ''}`,
      )
    }
    let answer = ''
    try {
      answer = readFileSync(outFile, 'utf8').trim()
    } catch {
      /* checked below */
    }
    if (!answer) throw new Error(`Codex (${binary}): empty answer`)
    return answer
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}
