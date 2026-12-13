import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchCryptoPrices } from '@/lib/crypto-prices'
import type { CryptoHoldingRow } from '@/lib/summary/crypto'

// Share a single read and quote batch within this request only. Start pricing
// immediately when the holdings resolve, alongside the remaining DB reads.
export function loadCryptoInputs(supabase: SupabaseClient, mode: 'live' | 'quantities' = 'live') {
  // Older databases may not have coingecko_id yet.
  const holdings = Promise.resolve(supabase.from('finance_crypto_holdings').select('*')) as Promise<{
    data: CryptoHoldingRow[] | null
    error: unknown
  }>
  const prices = holdings.then(res => {
    if (mode === 'quantities' || res.error) return null
    const held = (res.data || []).filter(h => Number(h.quantity) > 0)
    return held.length > 0 ? fetchCryptoPrices(held) : null
  }).catch(() => null)
  return { holdings, prices }
}
