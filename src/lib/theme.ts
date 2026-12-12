// Monday Light and Monday Dark share one layout. System follows this device.
export const THEME_PREFERENCES = ['system', 'light', 'dark'] as const
export type ThemePreference = typeof THEME_PREFERENCES[number]
export type ResolvedTheme = Exclude<ThemePreference, 'system'>
export const THEME_STORAGE_KEY = 'mona:theme'
export const DEFAULT_THEME: ThemePreference = 'system'
export const THEME_COLORS = { dark: '#181b34', light: '#eef1ff' }

export function isThemePreference(value: unknown): value is ThemePreference {
  return THEME_PREFERENCES.some(pref => pref === value)
}

export function readThemePreference(): ThemePreference {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY)
    // The original Board option was always light. Accept it on older devices.
    if (stored === 'board') return 'light'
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
  return pref === 'system' ? (prefersLight ? 'light' : 'dark') : pref
}

export function applyThemePreference(pref: ThemePreference, root: HTMLElement = document.documentElement): ResolvedTheme {
  const resolved = resolveTheme(pref)
  root.setAttribute('data-theme', resolved)
  root.setAttribute('data-theme-pref', pref)
  root.style.colorScheme = resolved
  document.querySelectorAll('meta[name="theme-color"]').forEach(meta => meta.setAttribute('content', THEME_COLORS[resolved]))
  return resolved
}

/** Set the palette before first paint, even if browser storage is blocked. */
export const THEME_INIT_SCRIPT = `(function(){
  var pref;
  try{pref=localStorage.getItem('${THEME_STORAGE_KEY}')}catch(e){}
  if(pref==='board')pref='light';
  if(!${JSON.stringify(THEME_PREFERENCES)}.includes(pref))pref='${DEFAULT_THEME}';
  var theme=pref==='system'?(window.matchMedia&&window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'):pref;
  var root=document.documentElement;
  root.setAttribute('data-theme',theme);
  root.setAttribute('data-theme-pref',pref);
  root.style.colorScheme=theme;
  var colors=${JSON.stringify(THEME_COLORS)};
  function sync(){document.querySelectorAll('meta[name="theme-color"]').forEach(function(e){e.setAttribute('content',colors[root.getAttribute('data-theme')])})}
  sync();
  document.addEventListener('DOMContentLoaded',sync,{once:true});
})();`
