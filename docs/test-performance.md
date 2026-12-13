# Vitest startup

Use Node for plain TypeScript tests under `tests/lib`, `tests/api` and directly under `tests`. Page, hook, component and TSX tests default to jsdom. A file can override its environment, e.g. with `// @vitest-environment jsdom` on its first line for a helper that touches browser APIs. Both projects inherit the shared mocks and per-file isolation. Only DOM workers load the DOM matchers.

## Reproduce

Use a clean checkout, Node 22.21.1, the CI placeholder environment and `npm ci`. Run this on `63417d5` and on the branch with comparable machine load.

```sh
export NEXT_PUBLIC_SUPABASE_URL=https://example.supabase.co
export NEXT_PUBLIC_SUPABASE_ANON_KEY=ci-placeholder
export NEXT_TELEMETRY_DISABLED=1 NO_COLOR=1
for run in 1 2 3; do
  npm test -- --maxWorkers=4 || exit 1
done
```

## Measurements

The table gives medians of three passing runs in seconds with Vitest 4.0.18 on Linux (Ryzen 9 7950X3D). Duration is the whole suite. Environment and setup times sum work across concurrent workers.

| Change | Duration | Environment | Setup | Tests |
| --- | ---: | ---: | ---: | ---: |
| Baseline | 23.34 | 32.75 | 4.34 | 1,371 |
| Split environments | 20.05 | 16.60 | 5.05 | 1,371 |
| Load DOM matchers only in jsdom, add Node guard | 18.29 | 15.31 | 2.07 | 1,372 |

The full suite took 21.6% less time (baseline 28.37, 23.34, 22.32 seconds and final 18.37, 18.29, 17.69). The environment phase fell 53.3% as 49 suites stopped starting jsdom. All 125 original files ran with unchanged test counts. One additional test checks that a library suite runs without a DOM and still gets the Supabase mock. The reduced-motion chart assertion exercises a jsdom opt-in.

Load varied across runs. A separate trial of Node's compile cache with a fresh directory per run took a median 20.34 seconds, so the CI environment stays unchanged.
