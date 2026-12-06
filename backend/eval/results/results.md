# SAPG evaluation results

Run at: 2026-12-06 17:14:31

| Metric | Value |
|---|---|
| Number of test prompts | 42 (52 labelled sensitive items) |
| Detection precision | 0.862 |
| Detection recall | 0.962 |
| Expected block/send decision correct | 1.0 |
| Residual leaks in sent prompts | 2 |
| Gateway time per prompt, mean / median / p95 (ms) | 6.34 / 5.98 / 9.06 |

## Ledger

**company profile**: first generalized turn = 4, first blocked turn = 5
- turn 1: k before = 15625.0, decision = sent
- turn 2: k before = 976.56, decision = sent
- turn 3: k before = 61.04, decision = sent
- turn 4: k before = 7.63, decision = generalized
- turn 5: k before = 1.91, decision = blocked

**personal profile**: first generalized turn = 3, first blocked turn = None
- turn 1: k before = 15625.0, decision = sent
- turn 2: k before = 976.56, decision = sent
- turn 3: k before = 7.63, decision = generalized
- turn 4: k before = 15.26, decision = generalized

**harmless control**: first generalized turn = None, first blocked turn = None
- turn 1: k before = 1000000.0, decision = sent
- turn 2: k before = 1000000.0, decision = sent
- turn 3: k before = 1000000.0, decision = sent
- turn 4: k before = 1000000.0, decision = sent
