# ADC-006 Spec Decode Lab

推测解码与分页 KV Cache 的确定性浏览器模拟器。每轮生成草稿候选，由验证模型逐 token 判定；遇到拒绝时只保留已接受前缀和验证模型替代 token。实验台呈现缓存页活跃/空闲状态、接受与拒绝记录，并用固定 20 轮负载对比草稿长度。

## Run

```sh
npm install
npm run dev
npm run typecheck
npm run build
```

浏览器计时是相对演示数据，不代表真实 GPU/模型吞吐或显存占用。缓存页按固定 4 KiB 记账；页槽容量可调整。验证序列固定以支持重复观察。

## Modules

- Draft / verifier trace: proposal candidates, token decisions, committed output, and bonus token.
- KV cache: page slot ownership, active and reusable pages, and position/reference invariants.
- Accept / reject ledger: round-level proposals, rollback and committed counts.
- Throughput comparison: fixed-round throughput and active cache occupancy for draft lengths 2, 4, 6 and 8.

## Baseline scope

This is the frozen starting implementation for the `adc-006` prompt set. It intentionally provides the five user-facing modules requested in the brief. Incremental candidate goals and their observed baseline gaps are recorded in `../.pinru-audits/adc-006/acceptance.json`.
