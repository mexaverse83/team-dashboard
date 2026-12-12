export const banxicoTable =
  'https://www.banxico.org.mx/SieInternet/consultarDirectorioInternetAction.do?accion=consultarCuadro&idCuadro=CF303&locale=es'

export interface MortgageRates {
  month: string
  rate: number
  cat: number
  lowCatRate: number
  lowCat: number
  source: 'CF303' | 'archive'
}

// The last verified Banco de México monthly bulletin, table 10. An outage
// must never turn an archived observation into a current bank quote.
export const archivedRates: MortgageRates = {
  month: '2026-10',
  rate: 11.29,
  cat: 13.75,
  lowCatRate: 9,
  lowCat: 10.7,
  source: 'archive',
}
const months = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

// CF303 gives each series its own three-column observation table. Do not
// match a nearby CAT row, mix periods or silently accept a changed format.
export function readMortgageRates(html: string, today: string): MortgageRates | null {
  if (html.length > 1500000 || !html.includes('CF303')) return null
  const series = new Map<string, Map<string, number>>()
  for (const match of html.matchAll(
    /<table\b[^>]*\bid="tablaObservaciones_[^"]*_(SF4342[1346])"[^>]*>([\s\S]*?)<\/table>/gi,
  )) {
    const cells = (tag: string) =>
      Array.from(match[2].matchAll(new RegExp('<' + tag + '\\b[^>]*>([^<]*)</' + tag + '>', 'gi')), (m) => m[1].trim())
    const dates = cells('th')
    const data = cells('td')
    if (!dates.length || dates.length !== data.length) return null
    const points = new Map<string, number>()
    dates.forEach((key, i) => {
      const parts = /^([a-z]{3})\s+(\d{4})$/i.exec(key)
      if (!parts || !/^\d{1,2}(\.\d{1,4})?$/.test(data[i])) return
      const m = months.indexOf(parts[1].toLowerCase()) + 1
      const month = parts[2] + '-' + String(m).padStart(2, '0')
      const value = Number(data[i])
      if (m && month <= today.slice(0, 7) && month >= archivedRates.month && value > 0 && value < 50)
        points.set(month, value)
    })
    series.set(match[1], points)
  }
  for (const month of [...(series.get('SF43426')?.keys() ?? [])].sort().reverse()) {
    const rate = series.get('SF43426')?.get(month)
    const cat = series.get('SF43423')?.get(month)
    const lowCatRate = series.get('SF43424')?.get(month)
    const lowCat = series.get('SF43421')?.get(month)
    if (rate && cat && lowCatRate && lowCat && lowCat <= cat)
      return { month, rate, cat, lowCatRate, lowCat, source: 'CF303' }
  }
  return null
}
