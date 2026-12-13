# Sharing WEST data within a request

The summary already calculated WEST. The widget fetched another projection in parallel and the insights refresh waited for a second projection after the entire summary. Each projection also repriced the same holdings. Both routes now consume the summary's own projection. The widget reuses its categories, while its independent expense read still covers the full calendar month for MSI detection. WEST and the summary share one in-flight holdings read and one quote batch. Each request starts fresh. Only the summary object is sent by the summary endpoint.

## Local results

Node 24.15.0, Vitest 4.0.18, Linux. Each cell gives median elapsed milliseconds, number of database reads including pages, and number of quote batches, respectively.

| Workload | Base 63417d5 | Reuse projection and categories | Also share holdings and prices |
| --- | --- | --- | --- |
| Summary builder | 35.53 / 21 / 2 | 34.93 / 21 / 2 | 35.18 / 20 / 1 |
| Widget GET | 36.27 / 32 / 3 | 35.64 / 23 / 2 | 35.90 / 22 / 1 |
| Insights refresh POST | 71.16 / 29 / 3 | 36.05 / 21 / 2 | 35.99 / 20 / 1 |

The sequential repeat accounted for almost half the insights preparation time (49.4%). The parallel repeats primarily cost provider requests. Sub-millisecond differences on those paths are within timer noise. All three SHA-256 digests stayed identical across the three runs.

## Reproduce

Run the following from a checkout with dependencies installed.

```sh
BENCH_SUMMARY=1 npm test -- tests/api/summary-request.test.ts -t 'loads .*'
```

For the baseline, run the same command on 63417d5 after copying only the new test file. To reproduce the middle column on a disposable checkout of this PR, use the baseline version of `src/lib/server/west.ts` and remove `, cryptoInputs` from the `getWestProjection` call in `src/lib/server/summary.ts`.

The fixture has 1,080 ledger rows, one active WEST target, one crypto position and a fixed Mexico City date. The in-memory PostgREST fixture delays each read 8 ms and the quote stub delays each batch 25 ms. The route harness stubs authentication, writes and AI generation, so the results represent simulated data preparation, not deployed latency. The first four iterations warm imports and JIT compilation. The median uses the next 21. Output hashes cover the summary, widget JSON and exact AI prompt. Regular tests gate request counts and failure handling without enforcing timing thresholds.
