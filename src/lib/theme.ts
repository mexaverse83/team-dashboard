// Board uses light native controls and the shared light base. The preference
// selects its own palette, chrome color and layouts without changing System.
export const THEME_PREFERENCES = ['system', 'light', 'dark', 'board'] as const
export type ThemePreference = typeof THEME_PREFERENCES[number]
export type ResolvedTheme = 'light' | 'dark'
export const THEME_STORAGE_KEY = 'mona:theme'
export const DEFAULT_THEME: ThemePreference = 'dark'
export const THEME_COLORS = { dark: '#0d1110', light: '#f7f6f3', board: '#eef1ff' }

export function isThemePreference(value: unknown): value is ThemePreference {
  return THEME_PREFERENCES.some(pref => pref === value)
}

export function readThemePreference(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY)
    return isThemePreference(stored) ? stored : DEFAULT_THEME
  } catch {
    return DEFAULT_THEME
  }
}

export function writeThemePreference(pref: ThemePreference): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, pref)
  } catch {
    // Private mode / blocked storage: the choice still applies for this page view.
  }
}

export function systemPrefersLight(): boolean {
  try {
    return !!window.matchMedia?.('(prefers-color-scheme: light)').matches
  } catch {
    return false
  }
}

export function resolveTheme(pref: ThemePreference, prefersLight: boolean = systemPrefersLight()): ResolvedTheme {
  if (pref === 'system') return prefersLight ? 'light' : 'dark'
  return pref === 'board' ? 'light' : pref
}

/** Sets <html data-theme>, data-theme-pref and color-scheme, and syncs <meta name="theme-color">. */
export function applyThemePreference(pref: ThemePreference, root: HTMLElement = document.documentElement): ResolvedTheme {
  const resolved = resolveTheme(pref)
  root.setAttribute('data-theme', resolved)
  root.setAttribute('data-theme-pref', pref)
  root.style.colorScheme = resolved
  try {
    document.querySelectorAll('meta[name="theme-color"]').forEach(meta => meta.setAttribute('content', THEME_COLORS[pref === 'board' ? 'board' : resolved]))
  } catch {
    // no-op outside a full document
  }
  return resolved
}

/**
 * Inline <script> body for the root layout's <head> (WS1 mounts it): applies
 * the stored preference before first paint so Light users never see a dark flash.
 */
export const THEME_INIT_SCRIPT = `(function(){try{
  var pref=localStorage.getItem('${THEME_STORAGE_KEY}');
  if(!${JSON.stringify(THEME_PREFERENCES)}.includes(pref))pref='${DEFAULT_THEME}';
  var theme=pref==='system'?(window.matchMedia&&window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'):pref;
  var scheme=theme==='board'?'light':theme;
  var root=document.documentElement;
  root.setAttribute('data-theme',scheme);
  root.setAttribute('data-theme-pref',pref);
  root.style.colorScheme=scheme;
  var color=${JSON.stringify(THEME_COLORS)}[theme];
  function sync(){document.querySelectorAll('meta[name="theme-color"]').forEach(function(e){e.setAttribute('content',color)})}
  sync();
  document.addEventListener('DOMContentLoaded',sync);
}catch(e){}})();`
