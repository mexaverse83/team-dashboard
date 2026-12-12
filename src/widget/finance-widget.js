/* global Color, Font, Point, Size, Rect, Path, DrawContext, ListWidget, Request, DateFormatter, FileManager, Device, config, args, Script, API_URL, API_KEY, APP_URL, WIDGET_TOKEN */
// Mona phone widget v4, a daily coach (Scriptable). Served raw by
// /api/finance/widget-code and run by the Finance.js loader inside an async
// function, with API_URL, APP_URL and WIDGET_TOKEN (or the legacy API_KEY) in scope.
// v1 loaders only accept code containing the word smartScreen; keep it here.
//
// Daily is the default. "detail" keeps the full dashboard available.
// Daily amounts come from the server's WEST plan, with a labelled everyday
// budget fallback. Cached dates, older payloads, and lock-screen details
// stay readable without presenting historical balances as today's allowance.

/**
 * @typedef {Object} TodayPlan  payload.today; derived on the device for older payloads
 * @property {string} [date]               YYYY-MM-DD, Mexico City
 * @property {'goal'|'budget'} basis       goal = WEST-safe room; budget = everyday budgets (fallback)
 * @property {'ok'|'tight'|'over'|'risk'} state
 * @property {number} allowance            today's room, fixed from the morning's numbers
 * @property {number} spent                discretionary spend dated today
 * @property {number} left                 allowance - spent (signed)
 * @property {number} days_left            days left in the month, today included
 * @property {number|null} tomorrow        tomorrow's even split after today's spend
 * @property {{label:string, month?:string, pct:number, target:number, projected:number, buffer:number, no_spend_pct?:number}|null} goal
 * @property {number|null} streak
 * @property {{spent:number, room:number, diff:number}|null} yesterday
 * @property {Array<{date:string, spent:number, room:number, ok:boolean|null, today?:boolean}>} week
 * @property {{kind:string, category?:string, label?:string, count?:number, amount?:number, left?:number, days?:number, url:string}|null} nudge
 * @property {Array<{kind:string, pct:number, month?:string, buffer?:number, year?:number, covered_pct?:number|null, on_track?:boolean, months?:number|null, url?:string}>} goals
 */
/**
 * @typedef {Object} WidgetData
 * @property {number} v
 * @property {string} updated_at
 * @property {number} day
 * @property {number} days_in_month
 * @property {string} month
 * @property {{budget:number, spent:number, left:number, days_left:number, through_label:string, through_date?:string}} variable
 * @property {number[]} daily_spend
 * @property {{name:string, pct:number, over_by:number}|null} [top_over]
 * @property {{label:string, month?:string, target:number, projected_savings:number, gap:number, pct:number}|null} west_month
 * @property {Array<{date:string, label:string, amount:number, count:number}>} [upcoming]
 * @property {{baby_months:number|null, west_funded_pct:number|null, west_months_to_delivery:number|null}} milestones
 * @property {TodayPlan|null} [today]
 * @property {{month:string, spent:number, projected:number|null}|null} [month_spent]  the month's total spend (home's "Spent")
 * @property {boolean} [__stale]
 */

const DATA_TIMEOUT_S = 10
const CACHE_FILE = 'mona-widget-data.json'

// ── Parameters: "goals", "quickadd", "lang=es" (any order) ──
const PARAMS = String((typeof args !== 'undefined' && args.widgetParameter) || '').toLowerCase().split(/[\s,;]+/).filter(Boolean)
const hasParam = p => PARAMS.indexOf(p) !== -1
const LANG = hasParam('lang=es') || hasParam('es') ? 'es' : 'en'
const DINING = /dining|restaurant|comida|eating|cena/i

const STR = {
  en: {
    today: 'Today', canSpend: 'You can spend today', leftToday: 'Left today', overToday: 'Past today’s room',
    tomorrowUpTo: 'Tomorrow, up to', upTo: day => day + ': up to', lastMonth: 'Last month', oldRoom: day => day + '’s room, not today’s',
    leftShort: 'left today', tomorrowShort: 'tomorrow', todayShort: 'today',
    ofSpent: (s, a) => s + ' of ' + a + ' spent', overBy: v => v + ' over today',
    // The hero names the target it protects: this month's savings for WEST (m = 'Oct'),
    // never bare "WEST" (that is the apartment's funding, "WEST home").
    saving: m => m + ' savings',
    // The hero's basis line: today's figure is what's free after the bills and the month's savings target.
    afterSavings: 'after bills and savings', reaches: 'Stay under it to reach target', stillSafe: m => m + ' savings still on target', atPct: (m, p) => m + ' savings at ' + p + '%',
    keepsBudget: 'within everyday budgets', essentials: 'Essentials only', budgetSpent: 'Everyday budgets are spent',
    essToday: 'today', essRing: 'Ess.', dayPlan: day => day + '’s plan', dayEss: day => day + ': essentials only',
    noSpend: 'No-spend day', doneToday: 'Done for today', recoverChip: 'Recovery day', belowTarget: 'Below target',
    noRoom: 'nothing free this month', savedSoFar: m => m + ' saved', ofTarget: v => 'of ' + v + ' target',
    noSpendLine: (m, p, lifts) => (lifts ? 'lifts ' + m + ' savings to ' : 'keeps ' + m + ' savings at ') + p + '%',
    streak: n => n + '-day streak', onTrack: 'On track', tight: 'Tight', overChip: 'Over today',
    daysLeft: n => n === 1 ? 'last day' : n + ' days left',
    ahead: v => v + ' ahead', short: v => v + ' short', of: 'of', target: v => 'Target ' + v,
    free: (v, n) => n <= 1 ? v + ' free today' : v + ' free for ' + n + ' days',
    yesterdayUnder: v => '✓ Yesterday ' + v + ' under', yesterdayOver: v => 'Yesterday ' + v + ' over',
    thisWeek: 'This week', onPlanOf: (a, b) => a + ' of ' + b + ' on plan', comingUp: 'Coming up', tomorrowDay: 'Tomorrow', todayDay: 'Today',
    more: n => ' +' + n,
    west: 'WEST', westHome: 'WEST home', yearGoals: y => y + ' goals', emergency: 'Emergency fund',
    moToKeys: n => n + ' mo to keys', moCovered: n => n + ' mo covered', onTrackDec: 'on track for Dec', funded: 'funded',
    shortByDec: v => v + ' short by Dec',
    // The month's total spend, named with its own month (a cached Sep says Sep).
    spentIn: m => 'Spent in ' + m, onPace: v => 'on pace for ' + v,
    baby: n => n + ' mo to baby',
    cat: c => c,
    nudge: {
      due: (l, a, when) => l + ' is due ' + when + ' · ' + a + '. Keep it in the account.',
      dueToday: 'today', dueTomorrow: 'tomorrow', dueOn: wd => wd,
      skip: c => c + ' is past its budget. Keep it at $0 today.',
      easyDining: (c, v, n) => c + ' has ' + v + ' for ' + n + ' days. Cook at home tonight.',
      easy: (c, v, n) => c + ' has ' + v + ' for ' + n + ' days. Go easy today.',
      fitsDining: (c, v) => c + ' has ' + v + ' left. Dinner out tonight fits.',
      fits: (c, v) => c + ' has ' + v + ' left. There’s room for it today.',
      ahead: v => 'At your usual pace WEST ends ' + v + ' ahead. Keep it going.',
      short: v => 'At your usual pace WEST ends ' + v + ' short. Today’s room closes it.',
      year: (y, v) => 'The ' + y + ' goals are ' + v + ' short. What today doesn’t spend goes there.',
      gap: v => 'WEST is ' + v + ' short this month. Whatever you skip today goes there.',
      gapZero: 'Spend nothing more and WEST lands right on target.',
    },
    asOf: t => 'As of ' + t, noCacheTitle: 'Mona', noCache: 'Connect once to load your numbers',
    reinstall: 'Re-install the widget from Family › Phone widget', offline: 'Offline', open: 'Open Mona ›',
    letters: ['S', 'M', 'T', 'W', 'T', 'F', 'S'],
  },
  es: {
    today: 'Hoy', canSpend: 'Hoy puedes gastar', leftToday: 'Te queda hoy', overToday: 'Pasaste lo de hoy',
    tomorrowUpTo: 'Mañana, hasta', upTo: day => day + ': hasta', lastMonth: 'Mes pasado', oldRoom: day => 'Lo del ' + day + ', no el de hoy',
    leftShort: 'quedan hoy', tomorrowShort: 'mañana', todayShort: 'hoy',
    ofSpent: (s, a) => s + ' de ' + a + ' gastado', overBy: v => v + ' de más hoy',
    saving: m => 'Ahorro ' + m,
    afterSavings: 'después de cuentas y ahorro', reaches: 'Quédate debajo y llegas a la meta', stillSafe: m => 'Ahorro de ' + m + ' sigue en meta', atPct: (m, p) => 'Ahorro de ' + m + ' en ' + p + '%',
    keepsBudget: 'dentro del presupuesto', essentials: 'Solo lo esencial', budgetSpent: 'Presupuesto diario agotado',
    essToday: 'hoy', essRing: 'Básico', dayPlan: day => 'Plan del ' + day, dayEss: day => day + ': solo lo esencial',
    noSpend: 'Día sin gastos', doneToday: 'Listo por hoy', recoverChip: 'Día de ajuste', belowTarget: 'Bajo la meta',
    noRoom: 'sin margen este mes', savedSoFar: m => 'Ahorrado ' + m, ofTarget: v => 'de ' + v + ' de meta',
    noSpendLine: (m, p, lifts) => (lifts ? 'sube el ahorro de ' + m + ' a ' : 'deja el ahorro de ' + m + ' en ') + p + '%',
    streak: n => 'Racha de ' + n + ' días', onTrack: 'Vas bien', tight: 'Justo', overChip: 'Pasado hoy',
    daysLeft: n => n === 1 ? 'último día' : 'quedan ' + n + ' días',
    ahead: v => v + ' a favor', short: v => 'faltan ' + v, of: 'de', target: v => 'Meta ' + v,
    free: (v, n) => n <= 1 ? v + ' libres hoy' : v + ' libres en ' + n + ' días',
    yesterdayUnder: v => '✓ Ayer, ' + v + ' por debajo', yesterdayOver: v => 'Ayer, ' + v + ' de más',
    thisWeek: 'Esta semana', onPlanOf: (a, b) => a + ' de ' + b + ' en meta', comingUp: 'Próximos cargos', tomorrowDay: 'Mañana', todayDay: 'Hoy',
    more: n => ' +' + n,
    west: 'WEST', westHome: 'Depa WEST', yearGoals: y => 'Metas ' + y, emergency: 'Fondo de emergencia',
    moToKeys: n => 'entrega en ' + n + ' meses', moCovered: n => n + ' meses cubiertos', onTrackDec: 'en camino a dic', funded: 'cubierto',
    shortByDec: v => 'faltan ' + v + ' a dic',
    spentIn: m => 'Gastado en ' + m, onPace: v => 'rumbo a ' + v,
    baby: n => n + ' meses para el bebé',
    // Budget names are stored in English; the everyday ones read natively.
    cat: c => ({ Other: 'Otros', 'Dining Out': 'Comer fuera', Groceries: 'Súper', Transport: 'Transporte', Entertainment: 'Entretenimiento', Shopping: 'Compras', Travel: 'Viajes', Gifts: 'Regalos' })[c] || c,
    nudge: {
      due: (l, a, when) => l + ' vence ' + when + ' · ' + a + '. Déjalo en la cuenta.',
      dueToday: 'hoy', dueTomorrow: 'mañana', dueOn: wd => 'el ' + wd,
      skip: c => c + ': presupuesto agotado. Hoy, $0 ahí.',
      easyDining: (c, v, n) => c + ' tiene ' + v + ' para ' + n + ' días. Hoy cocinen en casa.',
      easy: (c, v, n) => c + ' tiene ' + v + ' para ' + n + ' días. Hoy con calma.',
      fitsDining: (c, v) => c + ' tiene ' + v + '. Una cena fuera hoy cabe.',
      fits: (c, v) => c + ' tiene ' + v + '. Hoy hay espacio.',
      ahead: v => 'A su ritmo, WEST cierra el mes con ' + v + ' a favor. Sigan así.',
      short: v => 'A su ritmo, a WEST le faltarían ' + v + '. Respetar lo de hoy lo cierra.',
      year: (y, v) => 'A las metas ' + y + ' les faltan ' + v + '. Lo que no gasten hoy va para allá.',
      gap: v => 'A WEST le faltan ' + v + ' este mes. Lo que no gasten hoy va para allá.',
      gapZero: 'Sin más gastos, WEST llega justo a la meta.',
    },
    asOf: t => 'Al ' + t, noCacheTitle: 'Mona', noCache: 'Conéctate una vez para cargar tus números',
    reinstall: 'Reinstala el widget desde Family › Phone widget', offline: 'Sin conexión', open: 'Abrir Mona ›',
    // Unambiguous initials: X for miércoles.
    letters: ['D', 'L', 'M', 'X', 'J', 'V', 'S'],
  },
}[LANG]

// ── Colour tokens ──
const dyn = (l, d, la, da) => Color.dynamic(new Color(l, la == null ? 1 : la), new Color(d, da == null ? 1 : da))
const C = {
  bg: dyn('#FFFFFF', '#1C1C1E'),
  text: dyn('#111114', '#FFFFFF'),
  sub: dyn('#62626A', '#B6B6BC'),
  faint: dyn('#64748B', '#8A929E'),
  good: dyn('#008568', '#38D9B0'),
  warn: dyn('#B45309', '#FBBF24'),
  accent: dyn('#1D4ED8', '#7AB0FF'),
  card: dyn('#F1F5F9', '#20232A'),
  chip: {
    good: dyn('#047857', '#34D399', 0.10, 0.16),
    warn: dyn('#B45309', '#FBBF24', 0.10, 0.16),
  },
}
// DrawContext images can't follow the appearance: mid-tones that read on both.
const FILL = { good: new Color('#10B981'), warn: new Color('#F59E0B'), accent: new Color('#3B82F6') }
const TRACK = new Color('#8E8E93', 0.24)
const MISS = new Color('#8E8E93', 0.45)
const TICK = new Color('#8E8E93', 0.9)
const WHITE = new Color('#FFFFFF')
const whiteA = a => new Color('#FFFFFF', a)

// ── Links (never String.replace on the host) ──
const ORIGIN = String(APP_URL).replace(/\/finance\/?$/, '')
const link = p => ORIGIN + p
const URLS = {
  home: link('/finance'),
  budgets: link('/finance/budgets'),
  transactions: link('/finance/transactions'),
  quickAdd: link('/finance/transactions?add=1'),
  west: link('/finance/investments?tab=Real%20Estate'),
  goals: link('/finance/goals'),
  bills: link('/finance/subscriptions'),
}
/** Only in-app paths from the payload; anything else falls back. */
const appLink = (p, fallback) => (typeof p === 'string' && /^\/finance(\/|\?|$)/.test(p) ? link(p) : fallback)

// ── Sizes: widget points per screen, conservative fallbacks ──
const SIZE_TABLE = [
  // [min screen width, small, medium width, medium/small height, large height, lock rect width]
  [428, 170, 364, 170, 382, 172],
  [414, 169, 360, 169, 379, 170],
  [390, 158, 338, 158, 354, 160],
  [375, 155, 329, 155, 345, 157],
  [360, 155, 329, 155, 345, 157],
  [320, 141, 292, 141, 311, 150],
]
function widgetMetrics() {
  let row = null
  try {
    const s = Device.screenSize()
    const w = Math.min(s.width, s.height)
    const h = Math.max(s.width, s.height)
    row = SIZE_TABLE.find(r => w >= r[0]) || SIZE_TABLE[SIZE_TABLE.length - 1]
    if (w === 414 && h < 800) row = [414, 159, 348, 157, 357, 160] // Plus models
    if (w === 375 && h < 700) row = [375, 148, 321, 148, 324, 157] // SE / 8
  } catch (e) { /* Device.screenSize unavailable: fall back below */ }
  if (!row) row = [0, 155, 329, 155, 345, 157]
  return { small: row[1], mediumW: row[2], height: row[3], largeH: row[4], rect: row[5] }
}

// ── Formatting ──
const MINUS = '−'
function group(n) {
  return String(Math.round(Math.abs(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}
function money(n) { return (n < 0 ? MINUS : '') + '$' + group(n) }
function moneyShort(n) {
  const a = Math.abs(n), s = n < 0 ? MINUS : ''
  if (a >= 999500) return s + '$' + (a / 1e6).toFixed(a >= 9995000 ? 0 : 1).replace(/\.0$/, '') + 'M'
  if (a >= 9950) return s + '$' + Math.round(a / 1000) + 'k'
  if (a >= 1000) return s + '$' + (a / 1000).toFixed(1).replace(/\.0$/, '') + 'k'
  return s + '$' + Math.round(a)
}
/** Full pesos while they fit (home and lock screen agree); short only for big sums. */
const moneyFit = n => (Math.abs(n) < 100000 ? money(n) : moneyShort(n))
function formatter(fmt) {
  const df = new DateFormatter()
  df.locale = LANG === 'es' ? 'es_MX' : 'en_US'
  df.dateFormat = fmt
  return df
}
const dateOf = key => new Date(String(key).slice(0, 10) + 'T12:00:00')
const dayStart = t => new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime()
const todayKey = () => formatter('yyyy-MM-dd').string(new Date())
const daysUntil = key => Math.round((dayStart(dateOf(key)) - dayStart(new Date())) / 86400000)
/** Cache stamp: time today, weekday + time this week, else the date — old numbers must not read as current. */
function stampTime(iso) {
  const t = new Date(iso)
  const days = Math.round((dayStart(new Date()) - dayStart(t)) / 86400000)
  if (days <= 0) return formatter('h:mm a').string(t)
  if (days <= 6) return formatter('EEE h:mm a').string(t)
  return formatter(LANG === 'es' ? 'd MMM' : 'MMM d').string(t)
}
const monthLabel = m => (/^\d{4}-\d{2}$/.test(String(m || '')) ? formatter('MMM').string(dateOf(m + '-15')) : '')
const dayLetter = key => STR.letters[dateOf(key).getDay()]
const weekday = key => formatter('EEE').string(dateOf(key))
const pct = n => Math.round(Number(n) || 0) + '%'

// ── Text + drawn primitives ──
const WEIGHTS = { regular: 'systemFont', medium: 'mediumSystemFont', semibold: 'semiboldSystemFont', bold: 'boldSystemFont', hero: 'boldRoundedSystemFont', num: 'semiboldRoundedSystemFont' }
function txt(stack, s, size, color, weight, opts) {
  const o = opts || {}
  const t = stack.addText(String(s))
  t.font = Font[WEIGHTS[weight || 'semibold']](size)
  t.textColor = color
  t.lineLimit = o.lines || 1
  // Never let iOS shrink text below 11pt.
  t.minimumScaleFactor = Math.min(1, Math.max(o.msf || 0.85, 11 / size))
  if (o.opacity != null) t.textOpacity = o.opacity
  return t
}
function canvas(w, h) {
  const ctx = new DrawContext()
  ctx.size = new Size(w * 3, h * 3)
  ctx.opaque = false
  ctx.respectScreenScale = false
  return ctx
}
function pill(ctx, x, y, w, h, color) {
  const p = new Path()
  p.addRoundedRect(new Rect(x, y, w, h), h / 2, h / 2)
  ctx.addPath(p)
  ctx.setFillColor(color)
  ctx.fillPath()
}
function barImage(w, h, frac, fill, track) {
  const ctx = canvas(w, h), W = w * 3, H = h * 3
  pill(ctx, 0, 0, W, H, track || TRACK)
  const f = Math.min(1, Math.max(0, frac))
  if (f > 0) pill(ctx, 0, 0, Math.max(H, W * f), H, fill)
  return ctx.getImage()
}
function addBar(stack, w, h, frac, fill, track) {
  const img = stack.addImage(barImage(w, h, frac, fill, track))
  img.imageSize = new Size(w, h)
  return img
}
/**
 * The goal runway: this month's progress toward its target, with a tick where
 * the target sits. Past 100% the scale stretches so the overshoot shows beyond
 * the tick instead of a clipped full bar.
 */
function runwayImage(w, h, frac, fill, track, tick) {
  const over = 3 // tick overhang, points
  const ctx = canvas(w, h + over * 2), W = w * 3, H = h * 3, O = over * 3
  const scale = frac > 1 ? Math.min(1.5, frac + 0.1) : 1.1
  pill(ctx, 0, O, W, H, track || TRACK)
  const f = Math.max(0, Math.min(frac, scale)) / scale
  if (f > 0) pill(ctx, 0, O, Math.max(H, W * f), H, fill)
  const tx = Math.round(W / scale)
  ctx.setFillColor(tick || TICK)
  const p = new Path()
  p.addRoundedRect(new Rect(tx - 3, 0, 6, H + O * 2), 3, 3)
  ctx.addPath(p)
  ctx.fillPath()
  return ctx.getImage()
}
function addRunway(stack, w, h, frac, fill, track, tick) {
  const img = stack.addImage(runwayImage(w, h, frac, fill, track, tick))
  img.imageSize = new Size(w, h + 6)
  return img
}
function dotImage(size, fill, ring) {
  const ctx = canvas(size, size), S = size * 3
  const p = new Path()
  if (ring) {
    const lw = 2 * 3
    p.addEllipse(new Rect(lw / 2, lw / 2, S - lw, S - lw))
    ctx.addPath(p)
    ctx.setStrokeColor(fill)
    ctx.setLineWidth(lw)
    ctx.strokePath()
  } else {
    p.addEllipse(new Rect(0, 0, S, S))
    ctx.addPath(p)
    ctx.setFillColor(fill)
    ctx.fillPath()
  }
  return ctx.getImage()
}
function arc(ctx, cx, cy, r, a0, a1, color, lw) {
  const p = new Path()
  const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) / 0.04))
  for (let i = 0; i <= n; i++) {
    const a = a0 + (a1 - a0) * i / n
    const pt = new Point(cx + r * Math.cos(a), cy + r * Math.sin(a))
    if (i) p.addLine(pt); else p.move(pt)
  }
  ctx.addPath(p)
  ctx.setStrokeColor(color)
  ctx.setLineWidth(lw)
  ctx.strokePath()
  // Round caps: Path has no line-cap setting, so cap the ends with dots
  // (a full circle has no ends: a cap there shows as a bright dot).
  if (Math.abs(a1 - a0) >= Math.PI * 2 - 0.01) return
  for (const a of [a0, a1]) {
    const cap = new Path()
    cap.addEllipse(new Rect(cx + r * Math.cos(a) - lw / 2, cy + r * Math.sin(a) - lw / 2, lw, lw))
    ctx.addPath(cap)
    ctx.setFillColor(color)
    ctx.fillPath()
  }
}
/** Ring with a centred label (lock-screen circular). */
function ringImage(size, frac, fill, track, lw, big, small) {
  const ctx = canvas(size, size), S = size * 3, L = lw * 3
  const r = (S - L) / 2, c = S / 2, start = -Math.PI / 2
  const f = Math.min(1, Math.max(0, frac))
  arc(ctx, c, c, r, 0, Math.PI * 2, track, L)
  if (f > 0.005) arc(ctx, c, c, r, start, start + Math.PI * 2 * f, fill, L)
  ctx.setTextAlignedCenter()
  ctx.setTextColor(WHITE)
  const bigSize = Math.max(13, Math.round(size * 0.25 * Math.min(1, 3.6 / Math.max(3.6, big.length)))) * 3
  ctx.setFont(Font.boldRoundedSystemFont(bigSize))
  const top = c - bigSize * 0.72
  ctx.drawTextInRect(big, new Rect(0, top, S, bigSize * 1.3))
  const ss = 11 * 3
  ctx.setFont(Font.semiboldSystemFont(ss))
  ctx.drawTextInRect(small, new Rect(0, top + bigSize * 1.08, S, ss * 1.4))
  return ctx.getImage()
}

// ── Data ──
/** Cached numbers from an earlier month: never label them as this month's room. */
function fromLastMonth(d) {
  return !!d.__stale && !!d.month && d.month !== formatter('yyyy-MM').string(new Date())
}
/** The date the plan was made for (payload.today.date, else the day the payload was fetched). */
function planDate(d) {
  if (d.today && d.today.date) return d.today.date
  const t = new Date(d.updated_at)
  if (!isNaN(t.getTime())) return formatter('yyyy-MM-dd').string(t)
  return String(d.month || '') + '-' + String(d.day || 1).padStart(2, '0')
}
/** A cached plan from another day is not today's room. */
function planIsOld(d) {
  return !!d.__stale && planDate(d) !== todayKey()
}

/** v1 payloads (no `v`) still render: derive the everyday budget from the rows. */
function normalize(raw) {
  if (!raw || typeof raw !== 'object') return null
  if (raw.v >= 2 && raw.variable) return raw
  if (!Number.isFinite(raw.safe_to_spend_day)) return null
  const rows = raw.budget_pace || []
  const budget = rows.reduce((s, b) => s + (b.budget || 0), 0)
  const spent = rows.reduce((s, b) => s + (b.spent || 0), 0)
  const dim = raw.days_in_month || 30, day = raw.day || 1
  const endKey = String(raw.month || '2000-01') + '-' + String(dim).padStart(2, '0')
  return Object.assign({}, raw, {
    v: 1,
    variable: { budget, spent, left: budget - spent, days_left: dim - day + 1, through_label: '', through_date: endKey },
    daily_spend: [], milestones: raw.milestones || {},
  })
}

/**
 * The day's plan. Payloads with `today` carry the goal-safe room (see
 * src/lib/widget/today.ts); older ones fall back to the everyday budgets
 * spread over the days left, which is honest but not goal-aware (basis 'budget').
 */
function planOf(d) {
  const wm = d.west_month
  const goalFromWest = wm && wm.target > 0
    ? { label: STR.west, month: wm.month, pct: wm.pct, target: wm.target, projected: wm.projected_savings, buffer: wm.projected_savings - wm.target }
    : null
  const ms = d.milestones || {}
  if (d.today && Number.isFinite(d.today.allowance)) {
    const t = d.today
    const p = Object.assign({ basis: 'goal', state: 'ok', week: [], goals: [], streak: null, yesterday: null, nudge: null, tomorrow: null }, t)
    p.goal = t.goal || goalFromWest
    p.left = Number.isFinite(t.left) ? t.left : t.allowance - (t.spent || 0)
    // What the days left can spend (older v3 payloads carry only pool and reserve).
    p.room = Number.isFinite(t.room) ? t.room : Number.isFinite(t.pool) ? t.pool - (t.reserve || 0) : null
    p.state = stateOf(p)
    if (p.state === 'risk' && p.goal) {
      // A no-spend day: the goal reads where the month lands with nothing more
      // spent (never "ahead" in green beside it), in amber. Recomputed from the
      // pool when sent, so an older payload's trended figure can't disagree.
      const gl = p.goal
      const fromPool = Number.isFinite(t.pool) && gl.target > 0 ? Math.round(((gl.target + t.pool - (t.spent || 0)) / gl.target) * 100) : NaN
      const ns = Number.isFinite(fromPool) ? fromPool : Number(gl.no_spend_pct)
      const at = Number.isFinite(ns) ? Math.min(gl.pct, ns) : gl.pct
      p.goal = Object.assign({}, gl, { pct: at, no_spend_pct: Number.isFinite(ns) ? ns : gl.no_spend_pct, atRisk: true })
      p.goals = (p.goals || []).map(x => (x.kind === 'west_month' ? Object.assign({}, x, { pct: at, atRisk: true }) : x))
      // Today's step needs a line: the next bill, else how short the month lands (older payloads sent a category tip).
      if (!p.nudge || (p.nudge.kind !== 'due' && p.nudge.kind !== 'gap')) {
        const gap = Number.isFinite(t.pool) ? (t.spent || 0) - t.pool : 0
        p.nudge = upcomingNudge(d) || { kind: 'gap', amount: gap >= 50 ? Math.round(gap) : 0, url: '/finance/investments?tab=Real%20Estate' }
      }
    }
    return p
  }
  const v = d.variable
  const ds = d.daily_spend || []
  const spentToday = ds.length && ds.length === d.day ? ds[ds.length - 1] || 0 : 0
  const daysLeft = Math.max(1, v.days_left || 1)
  const allowance = Math.max(0, Math.floor((v.left + spentToday) / daysLeft / 10) * 10)
  // Older servers measured WEST against the stretch target, and early in the
  // month the forecast is mostly empty: the fallback shows the goal neutral,
  // and without a % before day 5 (or before anything is projected).
  const goal = goalFromWest ? Object.assign({ neutral: true, hidePct: (d.day || 1) < 5 || !(goalFromWest.projected > 0) }, goalFromWest) : null
  const goals = []
  if (goal) goals.push({ kind: 'west_month', month: wm.month, pct: wm.pct, buffer: goal.buffer, neutral: true, hidePct: goal.hidePct, target: goal.target, projected: goal.projected })
  if (ms.west_funded_pct != null) goals.push({ kind: 'west_home', pct: ms.west_funded_pct, months: ms.west_months_to_delivery })
  const p = {
    basis: 'budget', allowance, spent: spentToday, left: allowance - spentToday, days_left: daysLeft, tomorrow: null, room: null,
    goal, streak: null, yesterday: null, week: [], goals,
    // The nudges an older payload can still give: the category past its budget, else the next big bill.
    nudge: d.top_over && d.top_over.name ? { kind: 'skip', category: d.top_over.name, url: '/finance/budgets' } : upcomingNudge(d),
  }
  p.state = stateOf(p)
  return p
}

/** The next bill of at least $500 within a week, as a 'due' nudge (null when none). */
function upcomingNudge(d) {
  const today = todayKey()
  const u = (d.upcoming || []).find(x => x && String(x.date) >= today && daysUntil(x.date) <= 7 && (x.amount || 0) >= 500)
  return u ? { kind: 'due', label: u.label, count: u.count || 1, amount: u.amount, date: u.date, url: '/finance/subscriptions' } : null
}

/** ok / tight / over (today's room used up, goal still fine) / risk (goal short even with no spend). */
function stateOf(p) {
  const spent = p.spent || 0
  if (p.basis === 'goal' && Number.isFinite(p.pool)) {
    // Past the whole pool (one big purchase): the target is short even with no
    // more spending. Spending into the reserve (cushion over target) is only 'over'.
    if (p.pool - spent <= 0) return 'risk'
  } else if (p.state === 'risk') return 'risk'
  if (p.left < 0 || (p.basis === 'budget' && p.allowance <= 0)) return 'over'
  if (p.allowance > 0 && p.left < p.allowance * 0.25) return 'tight'
  return 'ok'
}
/** The everyday budgets are spent on an older payload: nothing more fits, said calmly. */
const budgetSpent = p => p.basis === 'budget' && p.allowance <= 0
const TONE = {
  good: { color: C.good, fill: FILL.good, chip: C.chip.good },
  warn: { color: C.warn, fill: FILL.warn, chip: C.chip.warn },
  neutral: { color: C.sub, fill: FILL.accent },
}
/** The month's goal: green at or past target, amber short of it (never red: it is a forecast); neutral on the fallback. */
const goalTone = g => (g && g.neutral ? TONE.neutral : !g || (g.pct >= 100 && !g.atRisk) ? TONE.good : TONE.warn)
/**
 * The goal's figure. The fallback's is saved-so-far against a target that may
 * be the stretch one, so it shows the amount (never a % that reads as the
 * forecast) and its bar is the neutral, non-status blue.
 */
const goalPct = g => (g && g.neutral ? (g.projected > 0 ? moneyShort(g.projected) : '–') : g && g.hidePct ? '–' : pct(g.pct))
const goalFrac = g => (g && g.neutral ? (g.target > 0 ? Math.max(0, g.projected || 0) / g.target : 0) : g && g.hidePct ? 0 : g.pct / 100)
const goalMonth = (p, d) => monthLabel((p.goal && p.goal.month) || (d.west_month && d.west_month.month) || d.month)
/** "Oct savings": this month's savings toward WEST, never bare "WEST" (that is the apartment's funding, "WEST home"). */
const goalShort = (p, d) => (p.goal && p.goal.neutral ? STR.savedSoFar : STR.saving)(goalMonth(p, d))
const goalName = goalShort
/** Live plan for today (not a cached day or month). */
const isCurrent = d => !planIsOld(d) && !fromLastMonth(d)
/** The goal's second line: what the days left can spend (the allowance's source), else ahead/short. */
function goalDetail(p, d, g) {
  // Fallback: the old server's target may be the stretch one, so no "short" verdict.
  if (g.neutral) return g.target > 0 ? STR.ofTarget(moneyShort(g.target)) : ''
  if (g.hidePct) return g.target > 0 ? STR.target(moneyShort(g.target)) : ''
  if (p.basis === 'goal' && isCurrent(d)) {
    if (p.state === 'risk') return STR.noRoom
    // What the days left can still spend after today's purchases. Past today's
    // room it is tomorrow's basis over the days after today, so it agrees with
    // "Tomorrow, up to" (server row when sent, else tomorrow × those days).
    const row = (p.goals || []).find(x => x.kind === 'west_month')
    let free = null, n = p.days_left
    if (p.state === 'over') {
      if (p.tomorrow > 0 && p.days_left > 1) {
        n = p.days_left - 1
        free = row && row.days_left === n && Number.isFinite(row.room) ? row.room : p.tomorrow * n
      }
    } else if (p.room != null) free = p.room - (p.spent || 0)
    if (free != null && free > 0) return STR.free(moneyShort(free), n)
  }
  const buf = Number(g.buffer)
  if (!Number.isFinite(buf) || Math.abs(buf) < 50) return ''
  return buf >= 0 ? STR.ahead(moneyShort(buf)) : STR.short(moneyShort(-buf))
}

/** The hero: label, number (or word) and the line that ties it to the goal. */
function heroOf(p, d) {
  const g = goalMonth(p, d)
  const goal = p.goal
  if (fromLastMonth(d)) {
    // Last month's result, not a day's room.
    const buf = goal ? Number(goal.buffer) || 0 : 0
    return {
      label: STR.lastMonth + (goal ? ' · ' + goalShort(p, d) : ''), value: goal ? pct(goal.pct) : '–', dim: true,
      line: goal ? (buf >= 0 ? STR.ahead(moneyShort(buf)) : STR.short(moneyShort(-buf))) : '', lineColor: C.faint,
    }
  }
  if (planIsOld(d)) {
    // The header already carries the amber stamp; the line keeps the goal in view.
    const day = weekday(planDate(d))
    // Never "up to $0": a spent day is said the same way live or cached.
    if (!(p.allowance > 0)) return { label: STR.dayPlan(day), value: STR.essentials, isWord: true, dim: true, line: STR.oldRoom(day), lineColor: C.faint }
    return { label: STR.upTo(day), value: money(p.allowance), dim: true, line: STR.oldRoom(day), lineColor: C.faint }
  }
  if (p.state === 'risk') {
    const at = goal && goal.no_spend_pct != null ? goal.no_spend_pct : goal ? goal.pct : 0
    return { label: STR.today, value: STR.noSpend, isWord: true, line: STR.noSpendLine(g, at, !!goal && at > goal.pct), lineColor: C.warn }
  }
  if (p.basis === 'budget') {
    // The fallback is an everyday-budget figure: every amount says so, and
    // past it the hero is a calm word, never a signed negative number.
    if (budgetSpent(p)) return { label: STR.today, value: STR.essentials, isWord: true, line: STR.budgetSpent, lineColor: C.sub }
    if (p.left < 0) return { label: STR.overToday, value: STR.essentials, isWord: true, line: STR.overBy(moneyShort(-p.left)), lineColor: C.warn }
    if (!p.spent) return { label: STR.canSpend, value: money(p.allowance), line: STR.keepsBudget, lineColor: C.sub }
    return { label: STR.leftToday, value: money(p.left), line: STR.keepsBudget, lineColor: p.state === 'tight' ? C.warn : C.sub }
  }
  const short = !!goal && goal.pct < 100
  if (p.state === 'over') {
    if (p.tomorrow != null && p.tomorrow > 0) return { label: STR.tomorrowUpTo, value: money(p.tomorrow), line: STR.overBy(moneyShort(-p.left)), lineColor: C.warn }
    // The month's last day (or nothing left for tomorrow): a calm word, not the overage as a big number.
    return { label: STR.today, value: STR.doneToday, isWord: true, line: STR.overBy(moneyShort(-p.left)), lineColor: C.warn }
  }
  // The line says what the figure is (free after the bills and the month's
  // savings target), not the goal row's words again. On a short forecast it is
  // the recovery: staying under it reaches the target.
  if (!p.spent) return { label: STR.canSpend, value: money(p.allowance), line: short ? STR.reaches : STR.afterSavings, lineColor: short ? C.warn : C.sub }
  return { label: STR.leftToday, value: money(p.left), line: STR.ofSpent(moneyShort(p.spent), moneyShort(p.allowance)), lineColor: p.state === 'tight' ? C.warn : C.sub }
}

/** Today's one nudge, worded on the phone from its kind. */
function nudgeOf(p, d) {
  const n = p.nudge
  if (!n || !isCurrent(d)) return null
  // A no-spend day already says it all: no category advice on top (older payloads).
  if (p.state === 'risk' && n.kind !== 'due' && n.kind !== 'gap') return null
  const N = STR.nudge
  const cat = STR.cat(String(n.category || ''))
  let title = null
  if (n.kind === 'due') {
    const days = n.date ? daysUntil(n.date) : n.days
    const when = days <= 0 ? N.dueToday : days === 1 ? N.dueTomorrow : N.dueOn(n.date ? weekday(n.date) : String(days))
    title = N.due(String(n.label || '') + (n.count > 1 ? STR.more(n.count - 1) : ''), moneyShort(n.amount || 0), when)
  } else if (n.kind === 'skip') title = N.skip(cat)
  else if (n.kind === 'easy') title = (DINING.test(n.category || '') ? N.easyDining : N.easy)(cat, moneyShort(n.left || 0), n.days || p.days_left)
  else if (n.kind === 'fits') title = (DINING.test(n.category || '') ? N.fitsDining : N.fits)(cat, moneyShort(n.left || 0))
  else if (n.kind === 'ahead') title = N.ahead(moneyShort(n.amount || 0))
  else if (n.kind === 'short') title = N.short(moneyShort(n.amount || 0))
  else if (n.kind === 'year') title = N.year(n.year || '', moneyShort(n.amount || 0))
  else if (n.kind === 'gap') title = n.amount > 0 ? N.gap(moneyShort(n.amount)) : N.gapZero
  if (!title) return null
  const fallback = n.kind === 'due' ? URLS.bills : n.kind === 'ahead' || n.kind === 'short' || n.kind === 'gap' ? URLS.west : n.kind === 'year' ? URLS.goals : URLS.budgets
  return { title, url: appLink(n.url, fallback) }
}

/** Header chip: the day's status; a streak when the goal is on target; the goal's when it is short. */
function chipOf(p, d) {
  if (d.__stale || p.basis !== 'goal') return null
  if (p.state === 'risk') return { text: STR.recoverChip, tone: TONE.warn }
  if (p.state === 'over') return { text: STR.overChip, tone: TONE.warn }
  // A green streak never sits beside an amber goal.
  if (p.goal && !p.goal.neutral && p.goal.pct < 100) return { text: STR.belowTarget, tone: TONE.warn }
  if (p.streak >= 2) return { text: STR.streak(p.streak), tone: TONE.good }
  if (p.state === 'tight') return { text: STR.tight, tone: TONE.warn }
  return { text: STR.onTrack, tone: TONE.good }
}

/**
 * The month's total spend so far (payload.month_spent: the same figure as
 * home's "Spent"), labelled with the payload's own month so last month's
 * cache says last month. Older payloads don't carry it: no line.
 */
function monthSpentOf(d) {
  const s = d.month_spent
  if (!s || typeof s !== 'object' || !Number.isFinite(s.spent)) return null
  const month = monthLabel(s.month || d.month)
  if (!month) return null
  // The month-end forecast only while it is this month's (a cached month's is history).
  const projected = !fromLastMonth(d) && Number.isFinite(s.projected) && s.projected > s.spent ? s.projected : null
  return { label: STR.spentIn(month), spent: Math.max(0, s.spent), projected }
}
/** "Spent in Oct ……… $45k" ($45,210 on large): label left, the amount right, linking to the month's transactions. */
function spentRow(stack, s, width, o) {
  const opts = o || {}
  const r = stack.addStack()
  r.centerAlignContent()
  r.url = URLS.transactions
  if (width) r.size = new Size(width, 0)
  txt(r, s.label, opts.labelSize || 11, C.sub, 'semibold', { msf: 0.9 })
  if (opts.pace && s.projected != null) txt(r, ' · ' + STR.onPace(moneyShort(s.projected)), 11, C.faint, 'medium', { msf: 0.9 })
  r.addSpacer()
  // Compact on small and medium, exact only on large (with room for it): one rule per size.
  txt(r, (opts.full ? money : moneyShort)(s.spent), opts.size || 12, C.text, 'num')
  return r
}

function yesterdayLine(p, d) {
  const y = p.yesterday
  if (!y || !isCurrent(d)) return null
  if (y.diff >= 0) return { text: STR.yesterdayUnder(moneyShort(y.diff)), color: C.good }
  return { text: STR.yesterdayOver(moneyShort(-y.diff)), color: C.faint, over: true }
}

async function loadData() {
  const fm = FileManager.local()
  const path = fm.joinPath(fm.libraryDirectory(), CACHE_FILE)
  const readCache = () => {
    try {
      if (!fm.fileExists(path)) return null
      const d = normalize(JSON.parse(fm.readString(path)))
      if (d) d.__stale = true
      return d
    } catch (e) { return null }
  }
  let status = 0
  try {
    const r = new Request(API_URL)
    r.headers = typeof WIDGET_TOKEN !== 'undefined' && WIDGET_TOKEN
      ? { 'x-widget-token': WIDGET_TOKEN }
      : { 'x-api-key': typeof API_KEY !== 'undefined' ? API_KEY : '' }
    r.timeoutInterval = DATA_TIMEOUT_S
    const text = await r.loadString()
    status = r.response ? r.response.statusCode : 0
    if (status === 401 || status === 403) return { error: 'auth', cache: readCache() }
    if (status < 200 || status >= 300) throw new Error('HTTP ' + status)
    const d = normalize(JSON.parse(text))
    if (!d) throw new Error('bad payload')
    try { fm.writeString(path, text) } catch (e) { /* cache is best-effort */ }
    return { data: d }
  } catch (e) {
    const cache = readCache()
    return cache ? { data: cache } : { error: 'offline' }
  }
}

// Daily view. The ring belongs to today's discretionary allowance only. The
// apartment row compares estimated month-end savings with the WEST plan.
const ES = LANG === 'es'
const DAILY = ES ? {
  limit: 'Límite de hoy', over: 'Exceso de hoy', spent: v => v + ' gastados hoy',
  after: 'Tras pagos y ahorro', budget: 'Presupuesto diario', hold: 'Solo lo esencial',
  tomorrow: v => 'Mañana, hasta ' + v, pause: 'Sin margen para extras',
  forecast: m => 'WEST · previsión ' + m, chart: 'Gastos diarios',
  review: 'Ver movimientos', even: 'En la meta', overBudget: c => c + ' supera el presupuesto',
} : {
  limit: 'Today’s limit', over: 'Over today', spent: v => v + ' spent today',
  after: 'After bills and savings', budget: 'Everyday budget', hold: 'Essentials only',
  tomorrow: v => 'Tomorrow’s limit ' + v, pause: 'No room for extras',
  forecast: m => 'WEST · ' + m + ' forecast', chart: 'Daily spending',
  review: 'View transactions', even: 'On target', overBudget: c => c + ' is over budget',
}

// Use exactly the same signed allowance, posted spending and recovery states
// as the server. Never promote tomorrow's money to today's headline.
function dailyReadout(p) {
  const spent = DAILY.spent(moneyFit(p.spent || 0))
  if (p.state === 'risk' || budgetSpent(p) || (!(p.allowance > 0) && p.left >= 0)) {
    return { title: STR.today, value: DAILY.hold, note: p.spent > 0 ? spent : DAILY.pause, word: true, caution: true }
  }
  if (p.left < 0) {
    return { title: DAILY.over, value: moneyFit(-p.left), note: p.tomorrow > 0 ? DAILY.tomorrow(moneyFit(p.tomorrow)) : DAILY.hold, caution: true }
  }
  if (p.left === 0) return { title: STR.today, value: STR.doneToday, note: spent, word: true, caution: true }
  const note = p.basis === 'budget' ? DAILY.budget
    : p.spent > 0 ? STR.ofSpent(moneyFit(p.spent), moneyFit(p.allowance)) : DAILY.after
  return { title: p.spent > 0 ? STR.leftToday : DAILY.limit, value: moneyFit(p.left), note, caution: p.state === 'tight' }
}

function outlook(p, d, compact) {
  const g = p.goal
  const fmt = compact ? moneyShort : moneyFit
  if (g && !g.neutral && Number.isFinite(g.buffer)) {
    // A late purchase can put even a formerly positive forecast underwater.
    const gap = p.state === 'risk' && Number.isFinite(p.pool) ? Math.min(g.buffer, p.pool - (p.spent || 0)) : g.buffer
    return {
      label: DAILY.forecast(goalMonth(p, d)),
      value: gap < 0 ? STR.short(fmt(-gap)) : gap > 0 ? STR.ahead(fmt(gap)) : DAILY.even,
      color: gap < 0 ? C.warn : C.good, url: URLS.west, home: true,
    }
  }
  // Older payloads have no reliable comparison against the monthly plan.
  const ms = monthSpentOf(d)
  if (ms) return { label: ms.label, value: fmt(ms.spent), color: C.text, url: URLS.transactions }
  return { label: STR.today, value: DAILY.review, color: C.accent, url: URLS.transactions }
}

// A single filled outline avoids double painting the ends of the translucent track.
function dialTrack(ctx, c, r, start, sweep, width) {
  const path = new Path()
  function curve(cx, cy, radius, angle, length, steps, move) {
    for (let i = 0; i <= steps; i++) {
      const a = angle + length * i / steps
      const pt = new Point(cx + radius * Math.cos(a), cy + radius * Math.sin(a))
      if (!i && move) path.move(pt)
      else path.addLine(pt)
    }
  }
  const end = start + sweep, half = width / 2
  curve(c, c, r + half, start, sweep, 100, true)
  curve(c + r * Math.cos(end), c + r * Math.sin(end), half, end, Math.PI, 16)
  curve(c, c, r - half, end, -sweep, 100)
  curve(c + r * Math.cos(start), c + r * Math.sin(start), half, start + Math.PI, Math.PI, 16)
  path.closeSubpath()
  ctx.addPath(path)
  ctx.setFillColor(TRACK)
  ctx.fillPath()
}

// An open dial, sweeping clockwise. The 3x raster contains only geometry,
// so iOS still draws all Home Screen text with the system's own fonts.
function dialImage(size, fraction, caution, add) {
  const ctx = canvas(size, size)
  const c = size * 1.5
  const width = c * (add ? 0.195 : 0.245)
  const r = c - width / 2 - 1
  const start = Math.PI * 0.73, sweep = Math.PI * 1.54
  const end = start + sweep * Math.max(0, Math.min(1, fraction))
  const palette = caution ? [[240, 109, 41], [255, 181, 41]] : [[0, 118, 245], [17, 201, 163]]
  const ink = f => new Color('#' + palette[0].map((a, i) => Math.round(a + f * (palette[1][i] - a)).toString(16).padStart(2, '0')).join(''))
  dialTrack(ctx, c, r, start, sweep, width)
  if (end > start) {
    const steps = Math.ceil(48 * fraction)
    for (let i = 0; i < steps; i++) {
      const theta = start + (end - start) * i / steps
      arc(ctx, c, c, r, theta, start + (end - start) * (i + 1) / steps, ink((i + 1) / 48), width)
    }
  }
  if (add) {
    // Inner graduations mark quarters. The plus is the quick-entry tap target.
    for (let i = 0; i <= 20; i++) {
      const a = start + sweep * i / 20
      const tick = new Path()
      const at = dist => new Point(c + Math.cos(a) * dist, c + Math.sin(a) * dist)
      tick.move(at(c * 0.72))
      tick.addLine(at(c * (i % 5 === 0 ? 0.57 : 0.65)))
      ctx.addPath(tick)
      ctx.setStrokeColor(i % 5 === 0 ? TICK : MISS)
      ctx.setLineWidth(c * (i % 5 === 0 ? 0.043 : 0.028))
      ctx.strokePath()
    }
    const plus = ink(0.1)
    ctx.setFillColor(new Color(caution ? '#FF9F0A' : '#008AFF', 0.13))
    ctx.fillEllipse(new Rect(c * 0.55, c * 0.55, c * 0.9, c * 0.9))
    const t = c * 0.076, l = c * 0.46
    pill(ctx, c - l / 2, c - t / 2, l, t, plus)
    const v = new Path()
    v.addRoundedRect(new Rect(c - t / 2, c - l / 2, t, l), t / 2, t / 2)
    ctx.addPath(v)
    ctx.setFillColor(plus)
    ctx.fillPath()
  }
  return ctx.getImage()
}

function addDial(stack, p, size, caution, add) {
  const fraction = p.left > 0 ? roomGauge(p) : 0
  const dial = stack.addImage(dialImage(size, fraction, caution, add))
  dial.imageSize = new Size(size, size)
}

function house(stack) {
  const ctx = canvas(16, 16)
  const path = new Path()
  path.move(new Point(3, 23))
  for (const [x, y] of [[24, 5], [45, 23], [40, 23], [40, 42], [29, 42], [29, 29], [19, 29], [19, 42], [8, 42], [8, 23]]) {
    path.addLine(new Point(x, y))
  }
  path.closeSubpath()
  ctx.addPath(path)
  ctx.setFillColor(new Color('#80838A'))
  ctx.fillPath()
  const icon = stack.addImage(ctx.getImage())
  icon.imageSize = new Size(16, 16)
  stack.addSpacer(6)
}

function divider(w, width) {
  const line = w.addStack()
  line.size = new Size(width, 0.5)
  line.backgroundColor = dyn('#3C3C43', '#C5C5CF', 0.18, 0.23)
}

function forecastRow(w, p, d, compact) {
  const o = outlook(p, d, compact)
  const row = w.addStack()
  row.centerAlignContent()
  row.url = o.url
  if (o.home) house(row)
  txt(row, o.label, compact ? 12 : 14, C.sub, 'medium')
  row.addSpacer()
  txt(row, o.value, compact ? 13 : 15, o.color, 'semibold', { msf: 0.75 })
}

function cacheStamp(w, d) {
  if (d.__stale) txt(w, '⚠︎ ' + STR.asOf(stampTime(d.updated_at)), 11, C.warn, 'semibold')
}

function dailySmall(w, d, m, p) {
  const a = dailyReadout(p), compact = m.small < 155
  w.url = hasParam('quickadd') ? URLS.quickAdd : URLS.home
  const head = w.addStack()
  head.centerAlignContent()
  txt(head, a.title, compact ? 13 : 14, a.caution ? C.warn : C.sub, 'semibold')
  head.addSpacer()
  addDial(head, p, compact ? 21 : 25, a.caution, false)
  w.addSpacer(2)
  txt(w, a.value, a.word ? 19 : compact ? 29 : 33, C.text, 'hero', { msf: 0.62 })
  if (d.__stale) cacheStamp(w, d)
  else {
    const note = p.left < 0 && p.tomorrow > 0 && !a.word
      ? STR.tomorrowDay + ' ' + moneyFit(p.tomorrow)
      : p.left >= 0 && p.spent > 0 && p.basis === 'goal' ? DAILY.spent(moneyShort(p.spent)) : a.note
    txt(w, note, 12, C.sub, 'medium', { msf: 0.8 })
  }
  w.addSpacer()
  const o = outlook(p, d, true)
  txt(w, o.label, 11, C.sub, 'medium')
  txt(w, o.value, 15, o.color, 'semibold')
}

function dailyTop(w, p, d, m, large) {
  const a = dailyReadout(p), compact = m.height < 155
  const size = large ? (compact ? 80 : 94) : compact ? 78 : 90
  const row = w.addStack()
  row.centerAlignContent()
  const text = row.addStack()
  text.layoutVertically()
  text.url = URLS.transactions
  text.size = new Size(m.mediumW - 32 - size - 8, 0)
  txt(text, a.title, compact ? 14 : 16, a.caution ? C.warn : C.sub, 'semibold')
  text.addSpacer(2)
  txt(text, a.value, a.word ? 25 : large ? 41 : compact ? 33 : 38, C.text, 'hero', { msf: 0.6 })
  text.addSpacer(1)
  if (d.__stale) cacheStamp(text, d)
  else txt(text, a.note, compact ? 13 : 14, C.sub, 'medium', { msf: 0.8 })
  row.addSpacer()
  const button = row.addStack()
  button.url = URLS.quickAdd
  addDial(button, p, size, a.caution, true)
}

// Actual flexible spending by day. Each orange cap represents just the excess
// above that day's plan. Zero days retain a hairline baseline.
function dailyChart(w, p, width, compact) {
  const week = (p.week || []).slice(-7)
  if (week.length < 4) return false
  const chart = w.addStack()
  chart.layoutVertically()
  chart.url = URLS.budgets
  const head = chart.addStack()
  head.centerAlignContent()
  txt(head, DAILY.chart, 14, C.text, 'semibold')
  head.addSpacer()
  const finished = week.filter(x => !x.today && x.ok != null)
  if (finished.length) txt(head, STR.onPlanOf(finished.filter(x => x.ok).length, finished.length), 12, C.sub, 'medium')
  chart.addSpacer(8)
  const h = compact ? 34 : 46, step = Math.floor(width / week.length)
  const peak = Math.max(1, ...week.map(x => x.spent))
  const row = chart.addStack()
  for (const day of week) {
    const col = row.addStack()
    col.layoutVertically()
    col.size = new Size(step, 0)
    const ctx = canvas(step, h)
    const barW = 3 * Math.min(23, Math.floor(step * 0.57))
    const x = (3 * step - barW) / 2
    const barH = Math.max(6, day.spent / peak * h * 3)
    const y = h * 3 - barH
    const shape = new Path()
    const radius = Math.min(12, barH / 2)
    shape.addRoundedRect(new Rect(x, y, barW, barH), radius, radius)
    ctx.addPath(shape)
    ctx.setFillColor(day.spent > 0 ? (day.today ? FILL.accent : FILL.good) : TRACK)
    ctx.fillPath()
    if (day.spent > day.room) {
      const excess = Math.max(3, (day.spent - day.room) / day.spent * barH)
      const cap = new Path()
      cap.addRoundedRect(new Rect(x, y, barW, excess), Math.min(12, excess / 2), Math.min(12, excess / 2))
      ctx.addPath(cap)
      ctx.setFillColor(FILL.warn)
      ctx.fillPath()
    }
    const bar = col.addImage(ctx.getImage())
    bar.imageSize = new Size(step, h)
    col.addSpacer(4)
    const label = col.addStack()
    label.addSpacer()
    txt(label, dayLetter(day.date), 11, day.today ? C.accent : C.sub, day.today ? 'bold' : 'medium')
    label.addSpacer()
  }
  return true
}

function dailyWide(w, d, m, p, large) {
  const width = m.mediumW - 32, compact = m.largeH < 350
  w.url = URLS.home
  dailyTop(w, p, d, m, large)
  w.addSpacer()
  divider(w, width)
  w.addSpacer()
  const coach = !large && hasParam('coach') && nudgeOf(p, d)
  if (coach) {
    const tip = w.addStack()
    tip.url = coach.url
    txt(tip, coach.title, 12, C.sub, 'medium', { lines: 2 })
  } else forecastRow(w, p, d, m.height < 155)
  if (!large) return

  w.addSpacer()
  const ms = monthSpentOf(d)
  if (ms && p.goal && !p.goal.neutral) spentRow(w, ms, width, { labelSize: 13, size: 15, full: true })
  w.addSpacer()
  const chart = dailyChart(w, p, width, compact)
  if (chart) w.addSpacer()
  const n = nudgeOf(p, d)
  if (n && p.nudge.kind !== 'due' && !['ahead', 'short', 'gap'].includes(p.nudge.kind)) {
    const tip = w.addStack()
    tip.url = n.url
    const skip = p.nudge.kind === 'skip'
    const message = skip ? DAILY.overBudget(STR.cat(String(p.nudge.category))) : n.title
    txt(tip, message, 13, skip ? C.warn : C.sub, 'medium', { lines: 2 })
    w.addSpacer()
  }
  const hasBill = (d.upcoming || []).some(u => u && String(u.date) >= todayKey())
  if (hasBill) {
    divider(w, width)
    w.addSpacer()
    coming(w, d, p, 1)
  }
}

// Lock Screen. All marks use luminance. Keep the daily state identical to
// Home, including when the allowance runs out before the end of the day.
function dailyLock(w, d, m, p, family) {
  const a = dailyReadout(p)
  const o = outlook(p, d, true)
  const over = !a.word && p.left < 0
  const unit = over ? (ES ? 'de más hoy' : 'over today') : STR.leftShort
  const plan = o.home ? 'WEST ' + o.value : DAILY.budget
  const stamp = d.__stale ? '⚠︎ ' + stampTime(d.updated_at) : ''
  const room = a.word || over ? 0 : roomGauge(p)
  w.url = hasParam('quickadd') ? URLS.quickAdd : URLS.home
  if (family === 'accessoryInline') {
    const main = a.word ? a.value : a.value + ' ' + unit
    txt(w, main + ' · ' + (stamp || plan), 13, WHITE, 'semibold', { msf: 0.85 })
  } else if (family === 'accessoryCircular') {
    w.addAccessoryWidgetBackground = true
    const value = a.word ? (ES ? 'Pausa' : 'Pause') : moneyShort(Math.abs(p.left))
    const label = over ? (ES ? 'exceso' : 'over') : STR.todayShort
    const suffix = d.__stale ? '⚠︎ ' + label : label
    const ring = w.addImage(ringImage(62, room, WHITE, whiteA(0.24), 4, value, suffix))
    ring.imageSize = new Size(62, 62)
    ring.centerAlignImage()
  } else {
    const lead = w.addStack()
    lead.centerAlignContent()
    txt(lead, a.value, a.word ? 17 : 20, WHITE, 'hero', { msf: 0.7 })
    if (!a.word) {
      lead.addSpacer(5)
      txt(lead, unit, 12, whiteA(0.87), 'medium')
    }
    lead.addSpacer()
    if (!a.word && !over) {
      w.addSpacer(5)
      addBar(w, m.rect - 5, 4, room, WHITE, whiteA(0.24))
    }
    w.addSpacer(5)
    txt(w, stamp || plan, 12, whiteA(0.9), 'semibold')
  }
}

// ── Shared blocks ──
function chip(stack, c) {
  const s = stack.addStack()
  s.cornerRadius = 9
  s.setPadding(3, 8, 3, 8)
  s.backgroundColor = c.tone.chip
  s.centerAlignContent()
  const dot = s.addImage(dotImage(6, c.tone.fill))
  dot.imageSize = new Size(6, 6)
  s.addSpacer(5)
  txt(s, c.text, 11, c.tone.color, 'bold')
}
/** Header: date and days left, or the amber offline stamp; the chip on the right. */
function header(w, d, p) {
  const head = w.addStack()
  head.centerAlignContent()
  if (d.__stale) {
    txt(head, '⚠︎ ' + STR.asOf(stampTime(d.updated_at)), 12, C.warn, 'semibold')
  } else {
    txt(head, formatter(LANG === 'es' ? 'EEE d MMM' : 'EEE MMM d').string(new Date()), 12, C.sub, 'semibold')
    txt(head, ' · ' + STR.daysLeft(p.days_left), 12, C.faint, 'medium', { msf: 0.9 })
  }
  head.addSpacer()
  const c = chipOf(p, d)
  if (c) chip(head, c)
}
/** Hero block: label, big number, the line tying it to the goal. */
function heroBlock(stack, d, p, size, maxW) {
  const h = heroOf(p, d)
  txt(stack, h.label, 12, C.sub, 'semibold')
  // A word hero ("No-spend day") is sized to fit its column, not shrunk by iOS.
  const wordSize = Math.max(16, Math.min(Math.round(size * 0.66), Math.floor((maxW || 999) / (h.value.length * 0.6))))
  txt(stack, h.value, h.isWord ? wordSize : size, C.text, 'hero', { msf: 0.55, opacity: h.dim ? 0.5 : 1 })
  txt(stack, h.line, 11, h.lineColor, 'semibold', { msf: 0.9 })
}
/** Goal block: name + % on one line, runway, then what the days left can spend. */
function goalBlock(stack, d, p, width, opts) {
  const o = opts || {}
  const g = p.goal
  if (!g) return
  const tone = goalTone(g)
  const r = stack.addStack()
  r.centerAlignContent()
  txt(r, goalName(p, d), 12, C.text, 'semibold')
  r.addSpacer()
  txt(r, goalPct(g), o.pctSize || 13, tone.color, 'hero')
  stack.addSpacer(3)
  addRunway(stack, width, o.barH || 6, goalFrac(g), tone.fill)
  if (o.detail !== false) {
    const detail = goalDetail(p, d, g)
    if (detail) {
      stack.addSpacer(2)
      txt(stack, detail, 11, C.faint, 'medium', { msf: 0.9 })
    }
  }
}
/** The nudge in a soft card, plain text (not a link colour). */
function nudgeCard(stack, n, lines, width) {
  const card = stack.addStack()
  card.layoutVertically()
  if (width) card.size = new Size(width, 0)
  card.backgroundColor = C.card
  card.cornerRadius = 12
  card.setPadding(7, 10, 7, 10)
  card.url = n.url
  const row = card.addStack()
  txt(row, n.title, 12, C.text, 'semibold', { lines, msf: 0.92 })
  if (!width) row.addSpacer()
  return card
}

// ── Small: one thing, today's number, with the goal it keeps safe underneath ──
function small(w, d, m) {
  const cw = m.small - 30
  const p = planOf(d)
  w.url = URLS.home
  if (hasParam('goals')) return smallGoals(w, d, p, cw)
  // One quiet line on top: the streak when there is one, else the days left.
  if (d.__stale) txt(w, '⚠︎ ' + STR.asOf(stampTime(d.updated_at)), 11, C.warn, 'semibold')
  else if (p.streak >= 2 && p.state !== 'risk') txt(w, '● ' + STR.streak(p.streak), 11, p.goal && p.goal.pct < 100 ? C.sub : C.good, 'semibold')
  else txt(w, STR.daysLeft(p.days_left), 11, C.faint, 'semibold')
  w.addSpacer()
  const h = w.addStack()
  h.layoutVertically()
  h.url = URLS.transactions
  heroBlock(h, d, p, m.small >= 155 ? 32 : 28, cw)
  w.addSpacer()
  const ms = monthSpentOf(d)
  if (ms) {
    spentRow(w, ms, cw)
    w.addSpacer(4)
  }
  const g = p.goal
  if (fromLastMonth(d)) return homeFoot(w, d, cw)
  if (!g) return
  const foot = w.addStack()
  foot.layoutVertically()
  foot.url = URLS.west
  const r = foot.addStack()
  r.centerAlignContent()
  // Small's 11pt row can't shrink: the short name ("Oct savings").
  txt(r, goalShort(p, d), 11, C.sub, 'semibold')
  r.addSpacer()
  txt(r, goalPct(g), 12, goalTone(g).color, 'hero')
  foot.addSpacer(3)
  addRunway(foot, cw, 5, goalFrac(g), goalTone(g).fill)
}
/** Small, last month's cache: the apartment's funding underneath (it doesn't go stale in a day). */
function homeFoot(w, d, cw) {
  const pctHome = (d.milestones || {}).west_funded_pct
  if (pctHome == null) return
  const foot = w.addStack()
  foot.layoutVertically()
  foot.url = URLS.west
  const r = foot.addStack()
  r.centerAlignContent()
  txt(r, STR.westHome, 11, C.sub, 'semibold')
  r.addSpacer()
  txt(r, pct(pctHome), 12, C.sub, 'num')
  foot.addSpacer(3)
  addBar(foot, cw, 5, pctHome / 100, FILL.accent)
}
/** Small, "goals" parameter: the month's goal as the hero, what it leaves for the days left, today's room below. */
function smallGoals(w, d, p, cw) {
  w.url = URLS.west
  const g = p.goal
  txt(w, goalName(p, d), 12, C.sub, 'semibold')
  txt(w, g ? goalPct(g) : '–', 34, g ? goalTone(g).color : C.text, 'hero', { msf: 0.6 })
  if (g) {
    addRunway(w, cw, 6, goalFrac(g), goalTone(g).fill)
    const detail = goalDetail(p, d, g)
    if (detail) {
      w.addSpacer(4)
      txt(w, detail, 11, C.faint, 'medium', { msf: 0.9 })
    }
  }
  w.addSpacer()
  const h = heroOf(p, d)
  txt(w, h.label, 11, C.faint, 'semibold')
  txt(w, h.value, h.isWord ? 15 : 17, C.text, 'hero', { msf: 0.75, opacity: h.dim ? 0.5 : 1 })
}

// ── Medium: today | the goal, then today's nudge ──
function medium(w, d, m) {
  const cw = m.mediumW - 30
  const compact = m.height < 155
  const p = planOf(d)
  w.url = URLS.home
  header(w, d, p)
  w.addSpacer()

  const body = w.addStack()
  body.centerAlignContent()
  const left = body.addStack()
  left.layoutVertically()
  left.url = URLS.transactions
  heroBlock(left, d, p, compact ? 28 : 32, Math.round(cw * 0.52))
  body.addSpacer()
  const gw = Math.round(cw * 0.44)
  const right = body.addStack()
  right.layoutVertically()
  right.url = URLS.west
  right.size = new Size(gw, 0)
  goalBlock(right, d, p, gw, { pctSize: 14 })
  // The month's spend under the goal. Yesterday's line joins it only as a warning
  // (over the room) where there is height for both; older payloads show it alone.
  const ms = monthSpentOf(d)
  const yl = yesterdayLine(p, d)
  const y = yl && (!ms || (yl.over && !compact)) ? yl : null
  if (ms) {
    right.addSpacer(5)
    spentRow(right, ms, gw)
  }
  if (y) {
    right.addSpacer(ms ? 2 : 5)
    txt(right, y.text, 11, y.color, 'semibold', { msf: 0.9 })
  }
  w.addSpacer()

  const n = nudgeOf(p, d)
  if (n) nudgeCard(w, n, compact ? 1 : 2)
}

// ── Large: today and its nudge, the goals, the week, what's coming ──
function large(w, d, m) {
  const cw = m.mediumW - 30
  const compact = m.largeH < 350
  const p = planOf(d)
  // A week row needs a few finished days (older payloads may send a lone ring on day 1).
  const hasWeek = (p.week || []).filter(x => !x.today).length >= 3 && isCurrent(d)
  // Sections keep fixed gaps; the spare height (only on a thin day: fallback,
  // cache, day 1) splits evenly above the hero, under it and at the bottom,
  // so the content sits centred instead of one wide band under the hero.
  const gapS = compact ? 8 : 12
  w.url = URLS.home
  header(w, d, p)
  w.addSpacer(compact ? 6 : 10)
  w.addSpacer()

  const body = w.addStack()
  body.centerAlignContent()
  const left = body.addStack()
  left.layoutVertically()
  left.url = URLS.transactions
  heroBlock(left, d, p, compact ? 30 : 34, Math.round(cw * 0.5))
  body.addSpacer()
  const n = nudgeOf(p, d)
  // With a week row the nudge sits beside the hero; without one it gets the full width below it.
  if (n && hasWeek) nudgeCard(body, n, 3, Math.round(cw * 0.46))
  if (n && !hasWeek) {
    w.addSpacer(8)
    nudgeCard(w, n, 2)
  }
  w.addSpacer(gapS + 2)
  w.addSpacer()

  const ms = monthSpentOf(d)
  if (ms) {
    spentRow(w, ms, cw, { labelSize: 12, size: 14, pace: true, full: true })
    w.addSpacer(gapS)
  }
  if (goalGrid(w, d, p, cw, compact)) w.addSpacer(gapS + 2)
  if (hasWeek) {
    weekStrip(w, d, p)
    w.addSpacer(gapS)
  } else if (!(ms && n) && milestones(w, d, p)) w.addSpacer(gapS)
  // Without a week to show, the bills get the room (less of it under a full-width nudge and the month's spend).
  coming(w, d, p, compact ? (hasWeek || (ms && n) ? 1 : 2) : hasWeek || (ms && n) ? 2 : 3)
  w.addSpacer()
}

/** Goals as a 2×2 grid: the month's WEST runway (status colour, target tick), then the rest. */
function goalGrid(w, d, p, cw, compact) {
  const rows = (p.goals || []).filter(g => !(fromLastMonth(d) && g.kind === 'west_month')).slice(0, 4)
  if (!rows.length) return false
  const gap = 14
  const cell = Math.floor((cw - gap) / 2)
  for (let i = 0; i < rows.length; i += 2) {
    const line = w.addStack()
    // A lone last goal spans the row instead of leaving a blank half.
    if (i + 1 >= rows.length) goalCell(line, d, p, rows[i], cw)
    else {
      goalCell(line, d, p, rows[i], cell)
      line.addSpacer(gap)
      goalCell(line, d, p, rows[i + 1], cell)
    }
    if (i + 2 < rows.length) w.addSpacer(compact ? 8 : 11)
  }
  return true
}
function goalCell(line, d, p, g, width) {
  const c = line.addStack()
  c.layoutVertically()
  c.size = new Size(width, 0)
  let label = '', note = '', url = URLS.goals, isMonth = false, tone = null
  if (g.kind === 'west_month') {
    isMonth = true
    label = (g.neutral ? STR.savedSoFar : STR.saving)(monthLabel(g.month || d.month))
    tone = goalTone(g)
    note = goalDetail(p, d, Object.assign({}, g, { target: g.target || (p.goal && p.goal.target) }))
    url = URLS.west
  } else if (g.kind === 'year') {
    label = STR.yearGoals(g.year)
    // Off track is said in words and amber, never a neutral "covered" share.
    if (g.on_track) note = STR.onTrackDec
    else if (g.shortfall > 0) { note = STR.shortByDec(moneyShort(g.shortfall)); tone = TONE.warn }
  } else if (g.kind === 'west_home') {
    label = STR.westHome
    note = g.months != null ? STR.moToKeys(g.months) : STR.funded
    url = URLS.west
  } else if (g.kind === 'emergency') {
    label = STR.emergency
    note = STR.moCovered(Math.round((Number(g.months) || 0) * 10) / 10)
    url = URLS.home
  } else return
  c.url = appLink(g.url, url)
  const r = c.addStack()
  r.centerAlignContent()
  txt(r, label, 12, C.text, 'semibold', { msf: 0.92 })
  r.addSpacer(4)
  r.addSpacer()
  txt(r, isMonth ? goalPct(g) : pct(g.pct), 12, tone ? tone.color : C.sub, 'num')
  c.addSpacer(4)
  if (isMonth) addRunway(c, width, 5, goalFrac(g), tone.fill)
  else addBar(c, width, 5, g.pct / 100, tone ? tone.fill : FILL.accent)
  if (note) {
    c.addSpacer(isMonth ? 1 : 4)
    txt(c, note, 11, tone && !isMonth ? tone.color : C.faint, 'medium', { msf: 0.9 })
  }
}

/** One line of what's ahead in life, when there is no week to show (the WEST cell already counts the months to keys). */
function milestones(w, d, p) {
  const ms = d.milestones || {}
  const keysShown = (p.goals || []).some(g => g.kind === 'west_home' && g.months != null)
  const bits = []
  if (ms.baby_months != null) bits.push('👶 ' + STR.baby(ms.baby_months))
  if (ms.west_months_to_delivery != null && !keysShown) bits.push('🏠 ' + STR.moToKeys(ms.west_months_to_delivery))
  if (!bits.length) return false
  txt(w, bits.join('   '), 12, C.sub, 'semibold', { msf: 0.9 })
  return true
}

/** The week as dots: green on plan, grey past that day's room, a ring for today. */
function weekStrip(w, d, p) {
  const week = (p.week || []).slice(-7)
  const box = w.addStack()
  box.layoutVertically()
  box.url = URLS.transactions
  const done = week.filter(x => !x.today && x.ok != null)
  txt(box, STR.thisWeek + (done.length ? ' · ' + STR.onPlanOf(done.filter(x => x.ok).length, done.length) : ''), 11, C.faint, 'semibold', { msf: 0.9 })
  box.addSpacer(5)
  const row = box.addStack()
  row.centerAlignContent()
  const dots = row.addStack()
  week.forEach((day, i) => {
    const col = dots.addStack()
    col.layoutVertically()
    col.centerAlignContent()
    const img = col.addImage(day.today ? dotImage(12, FILL.accent, true) : dotImage(12, day.ok ? FILL.good : MISS))
    img.imageSize = new Size(12, 12)
    col.addSpacer(3)
    txt(col, dayLetter(day.date), 11, day.today ? C.accent : C.faint, day.today ? 'bold' : 'semibold')
    if (i < week.length - 1) dots.addSpacer(9)
  })
  row.addSpacer()
  const y = yesterdayLine(p, d)
  if (y) txt(row, y.text, 12, y.color, 'semibold', { msf: 0.92 })
}

/** The next charges (bills dated before today are dropped from a cached list). */
function coming(w, d, p, max) {
  const today = todayKey()
  const items = (d.upcoming || []).filter(u => u && String(u.date) >= today).slice(0, max)
  if (!items.length) return
  const box = w.addStack()
  box.layoutVertically()
  box.url = URLS.bills
  if (max > 1) {
    txt(box, STR.comingUp, 11, C.faint, 'semibold')
    box.addSpacer(3)
  }
  items.forEach((u, i) => {
    const r = box.addStack()
    r.centerAlignContent()
    const days = daysUntil(u.date)
    const when = days <= 0 ? STR.todayDay : days === 1 ? STR.tomorrowDay : formatter(LANG === 'es' ? 'EEE d' : 'EEE MMM d').string(dateOf(u.date))
    const wc = r.addStack()
    wc.size = new Size(78, 0)
    txt(wc, when, 12, days <= 1 ? C.warn : C.sub, 'semibold', { msf: 0.9 })
    wc.addSpacer()
    txt(r, String(u.label || '') + (u.count > 1 ? STR.more(u.count - 1) : ''), 12, C.text, 'medium', { msf: 0.9 })
    r.addSpacer()
    txt(r, moneyShort(u.amount || 0), 12, C.sub, 'num')
    if (i < items.length - 1) box.addSpacer(3)
  })
}

// ── Lock screen: white only, no backgrounds ──
/**
 * The lock screens' one figure. Calm in every state: past today's room it is
 * tomorrow's figure; a cached plan from another day is labelled with its day;
 * last month's cache shows the month's WEST result, never a day's room.
 */
function lockLead(p, d) {
  if (fromLastMonth(d)) {
    const g = p.goal
    return { value: g ? goalShort(p, d) + ' ' + pct(g.pct) : '–', unit: '', old: true }
  }
  if (planIsOld(d)) {
    const day = weekday(planDate(d))
    if (!(p.allowance > 0)) return { value: STR.dayEss(day), unit: '', old: true }
    return { pre: STR.upTo(day), value: moneyFit(p.allowance), unit: '', old: true }
  }
  if (p.state === 'risk') return { value: STR.noSpend, unit: '', word: true }
  // The everyday-budget fallback, spent or past today's share: the same calm words as home.
  // (Inline adds "today"; the rect has no room for it beside the words.)
  if (p.basis === 'budget' && (budgetSpent(p) || p.left < 0)) return { value: STR.essentials, unit: '', tail: STR.essToday, word: true }
  if (p.state === 'over') {
    if (p.basis === 'goal' && p.tomorrow > 0) return { value: moneyFit(p.tomorrow), unit: STR.tomorrowShort }
    // The last day, past its room but the month still on target.
    return { value: STR.doneToday, unit: '', word: true }
  }
  return { value: moneyFit(Math.max(0, p.left)), unit: STR.leftShort }
}
/** The lock screens' goal words: this month's savings %, or the plain amounts on the fallback (its % may be against the stretch target). */
function lockGoal(p, d) {
  const g = p.goal
  if (!g || fromLastMonth(d)) return ''
  if (g.neutral) return g.target > 0 && g.projected > 0 ? goalShort(p, d) + ' ' + moneyShort(g.projected) + '/' + moneyShort(g.target) : ''
  if (g.hidePct) return ''
  return goalShort(p, d) + ' ' + goalPct(g)
}
/** Today's room as a fuel gauge (0–1): full in the morning, emptying as you spend; tomorrow's (full) once past today's. */
function roomGauge(p) {
  if (p.state === 'risk' || budgetSpent(p)) return 0
  if (p.state === 'over') return p.basis === 'goal' && p.tomorrow > 0 ? 1 : 0
  return p.allowance > 0 ? Math.max(0, p.left) / p.allowance : 0
}
function lockRect(w, d, m) {
  const p = planOf(d)
  const cw = m.rect - 4
  w.url = hasParam('quickadd') ? URLS.quickAdd : URLS.home
  const lead = lockLead(p, d)
  const top = w.addStack()
  top.bottomAlignContent()
  if (lead.pre) {
    txt(top, lead.pre, 12, whiteA(0.8), 'semibold')
    top.addSpacer(4)
  }
  txt(top, lead.value, lead.unit || lead.pre ? 17 : 15, WHITE, 'hero', { msf: 0.7, opacity: lead.old ? 0.7 : 1 })
  if (lead.unit) {
    top.addSpacer(4)
    txt(top, lead.unit, 12, whiteA(0.8), 'semibold')
  }
  top.addSpacer()
  // The bar is today's room (like the circular ring), right under its figure;
  // a word hero ("No-spend day", "Essentials only") gets none, so an empty
  // track never sits under the savings line and reads as 0% saved.
  if (!lead.old && !lead.word) {
    w.addSpacer(3)
    addBar(w, cw, 5, roomGauge(p), WHITE, whiteA(0.25))
  }
  const g = p.goal
  // Line 2: the stamp when cached, else the goal (the streak when there's room).
  let line = ''
  const gw = lockGoal(p, d)
  // A same-day stamp (a time) leaves room for the goal; an older one (weekday + time) doesn't.
  if (d.__stale) line = '⚠︎ ' + stampTime(d.updated_at) + (gw && !planIsOld(d) ? ' · ' + gw : '')
  else if (p.state === 'risk' && g) {
    const at = g.no_spend_pct != null ? g.no_spend_pct : g.pct
    line = STR.noSpendLine(goalMonth(p, d), at, at > g.pct)
  } else if (gw) {
    // The streak only when the line still fits at 11pt (it can't shrink).
    const withStreak = gw + ' · ' + STR.streak(p.streak)
    line = p.streak >= 2 && cw >= 160 && withStreak.length <= 32 ? withStreak : gw
  }
  if (line) {
    w.addSpacer(3)
    txt(w, line, 11, whiteA(0.85), 'semibold')
  }
}
function lockCirc(w, d) {
  w.addAccessoryWidgetBackground = true
  w.url = hasParam('quickadd') ? URLS.quickAdd : URLS.home
  const p = planOf(d)
  const g = p.goal
  let img
  if (hasParam('goals') || fromLastMonth(d)) {
    const old = fromLastMonth(d)
    // The month's savings ring, labelled with its month (never bare "WEST": that is the apartment).
    img = ringImage(58, g ? goalFrac(g) : 0, old ? whiteA(0.5) : WHITE, whiteA(0.25), 5, g ? goalPct(g) : '–', (old ? '⚠︎ ' : '') + goalMonth(p, d))
  } else if (planIsOld(d)) {
    // Another day's room: an empty ring, the figure and that day's name.
    img = ringImage(58, 0, WHITE, whiteA(0.25), 5, p.allowance > 0 ? moneyShort(p.allowance) : STR.essRing, '⚠︎ ' + weekday(planDate(d)))
  } else {
    // A same-day cache misses any spend since it was fetched: label it with the fetch time.
    const stale = d.__stale ? '⚠︎ ' + formatter('h:mm').string(new Date(d.updated_at)) : ''
    const mark = stale ? '⚠︎ ' : ''
    if (p.basis === 'budget' && (budgetSpent(p) || p.left < 0)) {
      img = ringImage(58, 0, WHITE, whiteA(0.25), 5, STR.essRing, stale || STR.essToday)
    } else if (p.state === 'risk' || (p.state === 'over' && !(p.basis === 'goal' && p.tomorrow > 0))) {
      // No room today (a no-spend day, or the last day past its room): the
      // month's savings ring, never a bare "$0 today".
      img = g && !g.neutral
        ? ringImage(58, goalFrac(g), WHITE, whiteA(0.25), 5, goalPct(g), stale || goalMonth(p, d))
        : ringImage(58, 0, WHITE, whiteA(0.25), 5, STR.essRing, stale || STR.essToday)
    } else if (p.state === 'over' && p.basis === 'goal' && p.tomorrow > 0) {
      // Past today's room: tomorrow's fresh gauge, never an overflow arc.
      // Labelled with tomorrow's weekday: "tomorrow" doesn't fit the ring at 11pt.
      img = ringImage(58, 1, WHITE, whiteA(0.25), 5, moneyShort(p.tomorrow), mark + weekday(formatter('yyyy-MM-dd').string(new Date(dateOf(todayKey()).getTime() + 86400000))))
    } else {
      // Today's room as a fuel gauge: full in the morning, emptying as you spend.
      img = ringImage(58, roomGauge(p), WHITE, whiteA(0.25), 5, moneyShort(Math.max(0, p.left)), stale || STR.todayShort)
    }
  }
  const s = w.addImage(img)
  s.imageSize = new Size(58, 58)
  s.centerAlignImage()
}
function lockInline(w, d) {
  const p = planOf(d)
  const g = p.goal
  const lead = lockLead(p, d)
  const main = (lead.pre ? lead.pre + ' ' : '') + lead.value + (lead.unit ? ' ' + lead.unit : '') + (lead.tail ? ' ' + lead.tail : '')
  // Inline has room for one goal figure: the % (the fallback's amounts don't fit).
  const goal = g && !g.neutral && !lead.old ? ' · ' + lockGoal(p, d) : ''
  // Any cache (even this morning's) is marked: spending since then isn't counted.
  txt(w, (lead.old || d.__stale ? '⚠︎ ' : '') + main + goal, 13, WHITE, 'semibold')
}

function messageWidget(w, family, title, body, url) {
  w.url = url || URLS.home
  if (family === 'accessoryInline') return txt(w, title + ' · ' + body, 13, WHITE, 'semibold')
  if (family === 'accessoryCircular') {
    w.addAccessoryWidgetBackground = true
    return txt(w, title, 12, WHITE, 'bold', { lines: 2, msf: 0.92 })
  }
  const accessory = family.indexOf('accessory') === 0
  txt(w, title, accessory ? 13 : 16, accessory ? WHITE : C.text, 'bold')
  w.addSpacer(4)
  txt(w, body, 12, accessory ? whiteA(0.8) : C.sub, 'medium', { lines: accessory ? 2 : 3, msf: 0.92 })
  if (!accessory) {
    w.addSpacer(8)
    txt(w, STR.open, 12, C.accent, 'semibold')
  }
}

function refreshDate() {
  const now = new Date()
  const soon = new Date(now.getTime() + 30 * 60 * 1000)
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 5, 0)
  return soon < midnight ? soon : midnight
}

// Entry point (named for v1 loaders: smartScreen).
async function smartScreen() {
  const preview = hasParam('large') ? 'large' : hasParam('small') ? 'small' : 'medium'
  const family = (typeof config !== 'undefined' && config.widgetFamily) || preview
  const accessory = family.indexOf('accessory') === 0
  const m = widgetMetrics()
  const w = new ListWidget()
  if (!accessory) {
    w.backgroundColor = C.bg
    w.setPadding(14, 15, 14, 15)
  } else {
    w.setPadding(0, 0, 0, 0)
  }
  w.refreshAfterDate = refreshDate()

  const res = await loadData()
  if (res.error === 'auth') {
    messageWidget(w, family, STR.noCacheTitle, STR.reinstall, URLS.home)
  } else if (!res.data) {
    messageWidget(w, family, accessory ? STR.offline : STR.noCacheTitle, STR.noCache, URLS.home)
  } else {
    const d = res.data
    const largeFamily = family === 'large' || family === 'extraLarge'
    // Keep the denser views available by parameter, including the goal grid.
    const daily = !accessory && isCurrent(d) && !hasParam('detail') &&
      !(hasParam('goals') && (largeFamily || family === 'small'))
    if (accessory && isCurrent(d) && !hasParam('detail') && !hasParam('goals')) {
      dailyLock(w, d, m, planOf(d), family)
    } else if (daily) {
      const plan = planOf(d)
      const pad = m.height < 155 ? 12 : 16
      w.setPadding(pad, 16, pad, 16)
      if (family === 'small') dailySmall(w, d, m, plan)
      else dailyWide(w, d, m, plan, largeFamily)
    } else if (family === 'small') small(w, d, m)
    else if (family === 'large' || family === 'extraLarge') large(w, d, m)
    else if (family === 'accessoryRectangular') lockRect(w, d, m)
    else if (family === 'accessoryCircular') lockCirc(w, d)
    else if (family === 'accessoryInline') lockInline(w, d)
    else medium(w, d, m)
  }
  return w
}

const widget = await smartScreen()
if (config.runsInWidget) {
  Script.setWidget(widget)
} else if (hasParam('large')) {
  await widget.presentLarge()
} else if (hasParam('small')) {
  await widget.presentSmall()
} else {
  await widget.presentMedium()
}
Script.complete()
