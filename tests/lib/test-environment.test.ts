import { expect, it, vi } from 'vitest'
import { supabase } from '@/lib/supabase'

it('runs plain TypeScript tests without a DOM and keeps the shared mocks', () => {
  expect(typeof window).toBe('undefined')
  expect(typeof document).toBe('undefined')
  expect(vi.isMockFunction(supabase.from)).toBe(true)
})
