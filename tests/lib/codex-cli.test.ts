// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveCodexBinary, runCodexPrompt } from '@/lib/codex-cli.mjs'

const homes: string[] = []
afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
})

describe('Mona Codex execution', () => {
  it('prefers a native user install over a Windows shim on PATH', () => {
    const home = mkdtempSync(join(tmpdir(), 'mona-home-'))
    homes.push(home)
    const native = join(home, '.local/bin/codex')
    mkdirSync(dirname(native), { recursive: true })
    writeFileSync(native, '#!/bin/sh\n', { mode: 0o755 })
    expect(resolveCodexBinary({ PATH: '/mnt/c/npm' }, home)).toBe(native)
    expect(resolveCodexBinary({ CODEX_BIN: '/custom/codex' }, home)).toBe('/custom/codex')
    expect(resolveCodexBinary({}, join(home, 'missing'))).toBe('codex')
  })

  it('reads the final response and removes temporary financial data', () => {
    let output = ''
    const run = vi.fn((_binary: string, args: string[]) => {
      output = args[args.indexOf('-o') + 1]
      writeFileSync(output, '  Hola, soy Mona.  ')
      return { status: 0 }
    })
    expect(runCodexPrompt('hola', { run: run as unknown as typeof spawnSync })).toBe('Hola, soy Mona.')
    expect(existsSync(dirname(output))).toBe(false)
    expect(run.mock.calls[0][1]).toEqual(
      expect.arrayContaining([
        '--model',
        'gpt-6.3-astra',
        'model_reasoning_effort="high"',
        'read-only',
        '--ephemeral',
        '--ignore-user-config',
        'shell_tool',
        'apps',
        'web_search="disabled"',
      ]),
    )
  })

  it('reports a useful failure without logging the financial prompt', () => {
    let workDir = ''
    const run = vi.fn((_binary: string, args: string[]) => {
      workDir = args[args.indexOf('-C') + 1]
      return {
        status: 1,
        stderr: 'user\nPRIVATE HOUSEHOLD DATA\nError: Missing optional dependency @openai/codex-linux-x64\n',
      }
    })
    expect(() => runCodexPrompt('private', { run: run as unknown as typeof spawnSync })).toThrow(
      'Missing optional dependency',
    )
    expect(existsSync(workDir)).toBe(false)
    try {
      runCodexPrompt('private', { run: run as unknown as typeof spawnSync })
    } catch (err) {
      expect(String(err)).not.toContain('PRIVATE HOUSEHOLD DATA')
    }
  })

  it.each([
    { result: { error: new Error('spawn ENOENT'), status: null }, error: 'spawn ENOENT' },
    { result: { error: new Error('spawn ETIMEDOUT'), status: null }, error: 'ETIMEDOUT' },
    { result: { status: 0 }, error: 'empty answer' },
  ])('rejects execution failures and empty answers: $error', ({ result, error }) => {
    const run = vi.fn(() => result) as unknown as typeof spawnSync
    expect(() => runCodexPrompt('hola', { run })).toThrow(error)
  })
})
