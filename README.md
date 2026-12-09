# ADC-006 Spec Decode Lab

推测解码与分页 KV Cache 的确定性浏览器模拟器。每轮生成草稿候选，由验证模型逐 token 判定；遇到拒绝时只保留已接受前缀和验证模型替代 token。实验台呈现缓存页活跃/空闲状态、接受与拒绝记录，并用固定 20 轮负载对比草稿长度。

## Run

```sh
npm install
npm run dev
npm run typecheck
npm run test
npm run build
```

浏览器计时是相对演示数据，不代表真实 GPU/模型吞吐或显存占用。缓存页按固定 4 KiB 记账；页槽容量可调整。验证序列固定以支持重复观察。各阶段耗时由可配置的确定性延迟模型按每轮工作量计算：调整某一阶段的模拟延迟只影响该阶段数据，不会改变接受判定。`instrumentationOverhead(200)` 以 200 轮基线测量仪表记录的真实开销，用于确认开销不会吞没阶段差异。

## Modules

- Draft / verifier trace: proposal candidates, token decisions, committed output, and bonus token.
- KV cache: page slot ownership, active and reusable pages, and position/reference invariants.
- Accept / reject ledger: round-level proposals, rollback and committed counts.
- Stage timing: per-round draft / verify / cache simulated latency with per-stage configurable costs; per-round totals equal the sum of stages, and reported throughput cross-checks against stage totals.
- Throughput comparison: fixed-round throughput and active cache occupancy for draft lengths 2, 4, 6 and 8.

## Baseline scope

This is the frozen starting implementation for the `adc-006` prompt set. It intentionally provides the five user-facing modules requested in the brief. Incremental candidate goals and their observed baseline gaps are recorded in `../.pinru-audits/adc-006/acceptance.json`.
