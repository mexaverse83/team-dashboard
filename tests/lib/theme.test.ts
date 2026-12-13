// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  applyThemePreference,
  DEFAULT_THEME,
  readThemePreference,
  resolveTheme,
  THEME_COLORS,
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
  writeThemePreference,
} from '@/lib/theme'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.removeAttribute('data-theme-pref')
  document.documentElement.style.removeProperty('color-scheme')
  document.querySelector('meta[name="theme-color"]')?.remove()
})

describe('Monday appearance', () => {
  it('defaults to System and ignores unknown values', () => {
    expect(DEFAULT_THEME).toBe('system')
    expect(readThemePreference()).toBe('system')
    localStorage.setItem(THEME_STORAGE_KEY, 'purple')
    expect(readThemePreference()).toBe('system')
  })

  it('survives blocked storage and follows the device even on first paint', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('SecurityError') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceeded') })
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    expect(readThemePreference()).toBe('system')
    expect(() => writeThemePreference('light')).not.toThrow()
    new Function(THEME_INIT_SCRIPT)()
    expect(document.documentElement.dataset.theme).toBe('light')
  })

  it.each([
    [null, true, 'system', 'light'],
    [null, false, 'system', 'dark'],
    ['system', true, 'system', 'light'],
    ['dark', true, 'dark', 'dark'],
    ['light', false, 'light', 'light'],
    ['board', false, 'light', 'light'],
    ['unknown', true, 'system', 'light'],
  ] as const)('keeps first paint and hydrated theme in sync for %s with light OS %s', (saved, light, pref, resolved) => {
    if (saved) localStorage.setItem(THEME_STORAGE_KEY, saved)
    vi.stubGlobal('matchMedia', () => ({ matches: light }))
    const meta = document.createElement('meta')
    meta.name = 'theme-color'
    document.head.appendChild(meta)
    new Function(THEME_INIT_SCRIPT)()
    const root = document.documentElement
    expect(root.dataset.theme).toBe(resolved)
    expect(root.dataset.themePref).toBe(pref)
    expect(root.style.colorScheme).toBe(resolved)
    expect(meta.content).toBe(THEME_COLORS[resolved])
    expect(readThemePreference()).toBe(pref)
    expect(resolveTheme(pref)).toBe(resolved)
    expect(applyThemePreference(pref)).toBe(resolved)
    expect(meta.content).toBe(THEME_COLORS[resolved])
  })
})
