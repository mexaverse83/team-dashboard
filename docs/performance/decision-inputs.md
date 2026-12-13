# WEST and Family decision inputs

Opening either planner used to fetch three full reports in parallel. Both the summary and the standalone projection computed WEST. The new authenticated `GET /api/finance/planner/decision-inputs` starts one mandatory projection, passes the pending result to the summary, and reads retirement rows concurrently. The same schedule determines both monthly payments and the summary's pending balloon. The response contains the household model, payment status and market inputs. It never caches a previous household's balances.

The separate saved plan, mortgage rates and net worth history keep their previous refresh and failure behavior. Family makes two requests instead of four. WEST makes four instead of six. A failure of the required projection, retirement or summary blocks the recommendation and preserves the retry control.

## Local benchmark

Run `BENCH_DECISIONS=1 npm test -- tests/api/decision-inputs.test.ts`. The test exercises the original three routes alongside the new route and compares the entire base, market context and payoff result. It uses a fixed date, a pending balloon, 1,080 transactions, 8 ms simulated database reads and 25 ms simulated crypto HTTP calls. Node 24.15.0, Vitest 4.0.18, Linux. Four warmup iterations precede 21 timed iterations. Other page requests and rendering are excluded.

| Metric | Three reports on 63417d5 | Snapshot with prices on 275b54e | Snapshot with quantities only |
| --- | ---: | ---: | ---: |
| Uncompressed JSON bytes | 15,719 | 2,213 | 1,729 |
| Database reads | 30 | 22 | 21 |
| WEST projections | 2 | 1 | 1 |
| Quote provider calls | 3 | 2 | 0 |
| Median elapsed time | 36.43 ms | 35.51 ms | 10.66 ms |

The first pass reduced payload size and duplicate work but still waited for market prices. Neither the family plan nor the cash decision includes crypto as spendable funds. The second pass shares a single holdings read for goal quantities, flags market values as unknown and omits all crypto-dependent projections from the response. Regular summary and portfolio requests retain live pricing. The three full reports on this branch now also share prices within the summary and take 36.29 ms with 29 reads and two quotes. Run the benchmark at 275b54e to recover the original three-report path and the intermediate snapshot.

With the other performance changes and the October forecast combined, the same test measured 15,719 → 1,798 bytes, 29 → 21 reads, one → zero quotes and 35.84 → 10.00 ms. This measures simulated input retrieval. Other page requests, actual network delays and rendering may change the user-visible gain.
