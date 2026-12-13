import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import path from 'path'

// Pin the household's timezone so date-dependent tests (the widget renders
// device-local times) give the same result on a UTC CI runner as locally.
process.env.TZ = 'America/Mexico_City'

// Library tests that exercise browser APIs can opt into jsdom with a
// @vitest-environment jsdom directive. Keep UI and hook suites in jsdom.
const nodeTests = ['tests/{api,lib}/**/*.test.ts', 'tests/*.test.ts']

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    setupFiles: ['./tests/setup.ts'],
    projects: [
      { extends: true, test: { name: 'logic', include: nodeTests, environment: 'node' } },
      {
        extends: true,
        test: {
          name: 'ui',
          include: ['tests/**/*.test.{ts,tsx}'],
          exclude: nodeTests,
          environment: 'jsdom',
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/app/globals.css'],
    },
  },
  resolve: {
    alias: [
      { find: '@', replacement: path.resolve(__dirname, './src') },
    ],
  },
})
