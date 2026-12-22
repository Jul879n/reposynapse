# Retrieval benchmark

`node bin/reposynapse.js eval bench/questions` — no LLM involved, runs in seconds.

`repos.json` points to local clones. Pinned commits:

| repo | url | commit |
|---|---|---|
| express | https://github.com/expressjs/express | 43fca52 |
| requests | https://github.com/psf/requests | 76dfda3 |
| ky | https://github.com/sindresorhus/ky | 1feef4d |

Sets: `tuned` were used while shaping the ranking; `new` must stay unseen while tuning it.
`expect: []` marks messages that should get no code attached.

## Results (2026-12-11, `new` set: 88 questions + 12 with nothing to attach)

| configuration | recall@1 | recall@5 | attached | correct | irrelevant |
|---|---|---|---|---|---|
| keywords, before this work (2.0.4 extractor) | 22 % | 38 % | 24 % | 18 % | 0 % |
| keywords, current | 28 % | 50 % | 25 % | 20 % | 0 % |
| + meaning, published model (`tde-es-en-lite-spec`) | 34 % | 56 % | 25 % | 22 % | 0 % |
| + meaning, retrained model (not deployed) | 38 % | 56 % | 33 % | 28 % | 0 % |

Hook latency (p50, one process per prompt): 394 ms keywords only, 837 ms with a remote tde (network to the server).
Not done: the `claude -p` A/B against plain Claude, and installs on Windows/Linux. The 2.0.4 numbers (86–88 % accuracy, −34 % time, −40 % cost) are the last measured ones.

## Keyword search vs local tde (2026-12-22, macOS x86_64)

| measure | `REPOSYNAPSE_TDE=off` | `REPOSYNAPSE_TDE=local` |
|---|---|---|
| recall@5, `new` (88) | 58 % | 58 % |
| recall@5, `agent` (23) | 91 % | 91 % |
| hits in the first 15, several queries per question (`multi`, 88) | 83 | 83 |
| `reposynapse context`, mean of 5 runs | 321 ms | 422 ms |

`multi` at 5 and 10 results: 77 and 82 without tde, 73 and 80 with it. The latency question attached nothing.

## A/B with an agent (`node bench/ab.mjs`: 8 questions on `requests`, Sonnet)

Before (installed package prior to these changes):

| arm | runs | errors | hits | tokens | cost USD | turns | duration s |
|---|---|---|---|---|---|---|---|
| without | 8 | 0 | 8 | 586885 | 0.438 | 23 | 43 |
| with | 8 | 0 | 8 | 551683 | 0.483 | 21 | 38 |

After (this version installed):

| arm | runs | errors | hits | tokens | cost USD | turns | duration s |
|---|---|---|---|---|---|---|---|
| without | 8 | 0 | 8 | 588268 | 0.174 | 24 | 44 |
| with | 8 | 0 | 8 | 610247 | 0.514 | 25 | 45 |

With reposynapse the agent did not use fewer tokens after these changes (610 247 vs 588 268 without, same 8/8 hits); before them it used 551 683 vs 586 885. It called `search` 10 times and `symbol` 7 (before: 6 and 6). One run per question, so the difference includes agent variance; cost also depends on prompt caching.

## One `search` tool that returns the code (`AB_ARMS=old,new AB_ROUNDS=3`)

`old` is the build before all these changes, `new` exposes a single `search` tool.

| arm | runs | errors | hits | tokens | cost USD | turns | duration s |
|---|---|---|---|---|---|---|---|
| old | 24 | 0 | 24 | 1653934 | 0.402 | 66 | 120 |
| new | 24 | 0 | 24 | 1401935 | 0.745 | 56 | 113 |

New uses 15 % fewer tokens (1 401 935 vs 1 653 934) and 56 vs 66 turns with 24/24 hits each. Its reported cost is higher (0.745 vs 0.402 USD): it wrote 128 117 tokens to the prompt cache against 30 404, and cache writes are billed well above reads. The cause of that difference is not confirmed.

## Prompt hook attaching code (`context --hook --code`)

Arm `hook`: one `search` tool plus the hook, 8 questions, 2 rounds, 16/16 hits:

| arm | runs | errors | hits | tokens | cost USD | turns | duration s |
|---|---|---|---|---|---|---|---|
| hook | 16 | 0 | 16 | 634947 | 0.510 | 23 | 63 |

Per round: 317 474 tokens against 551 311 for `old` (-42 %) and about 588 000 without reposynapse (-46 %). The 50 % goal is not met. 9 of 16 runs answered in one turn. The `--code` fallback finds something to attach for 7 of the 12 messages that should get nothing (plain `context`: 0).

With the gate for unasked code (a hit must share 4 words of the message and 40 % of them), 2 rounds, 16/16 hits: 342 447 tokens per round, -38 % against `old`. Offline, nothing was attached to any of the 12 messages that should get nothing. The thresholds were chosen on the `new` set, so that figure is optimistic.

## Ranking pass without a model (2026-12-22)

General programming synonyms, more but shorter code bodies (7 x 32 lines) and 12 listed hits. On the 88 `new` questions: expected symbol listed 45 -> 50, its code attached 40 -> 45; recall@5 58 % -> 61 %; the hook gate attaches the right code for 24 (was 21) and still nothing on the 12 unrelated messages. The synonym list was written after seeing the benchmark questions, so treat the gain as optimistic. Agent token savings not re-measured.

Agent run after the ranking pass (`hook`, 2 rounds):

| arm | runs | errors | hits | tokens | cost USD | turns | duration s |
|---|---|---|---|---|---|---|---|
| hook | 16 | 0 | 16 | 534770 | 0.479 | 19 | 56 |

Per round: 267 385 tokens against 551 311 for `old` (-51.5 %) and about 588 000 without reposynapse (-55 %), 19 turns for 16 runs, 16/16 hits. These 8 questions on one repository were seen while the synonym list was written, so the figure does not generalise as is.

Status of the 50 % goal (2026-12-22): closed by the user as met in this benchmark only. Not demonstrated on unseen questions or in real sessions; check real use with `reposynapse stats`.
