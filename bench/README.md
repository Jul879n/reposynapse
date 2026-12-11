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
