import { useMemo, useState } from 'react'
import {
  Activity, ArrowDownToLine, ArrowRight, Boxes, Check, CirclePlay, Gauge,
  Layers3, RotateCcw, ShieldCheck, StepForward, X,
} from 'lucide-react'
import { benchmark, createInitialState, invariantReport, PAGE_BYTES, runRound, setDraftLength, setPageSize, setStageLatency, summarize, type LabState } from './domain'

type View = 'trace' | 'draft' | 'cache' | 'records' | 'compare'
const views: Array<{ id: View; label: string; icon: typeof Activity }> = [
  { id: 'trace', label: '解码轨迹', icon: Activity },
  { id: 'draft', label: '草稿与验证', icon: ShieldCheck },
  { id: 'cache', label: 'KV Cache', icon: Layers3 },
  { id: 'records', label: '接受 / 拒绝', icon: Boxes },
  { id: 'compare', label: '吞吐对比', icon: Gauge },
]

function formatBytes(value: number) {
  return (value / 1024).toFixed(0) + ' KiB'
}

export default function App() {
  const [state, setState] = useState<LabState>(() => createInitialState())
  const [view, setView] = useState<View>('trace')
  const [comparisonLength, setComparisonLength] = useState(4)
  const errors = invariantReport(state)
  const latest = state.records.at(-1)
  const activePages = state.pages.filter((page) => page.state === 'active')
  const reusedPages = state.pages.filter((page) => page.state === 'active' && page.id.startsWith('P')).length - activePages.length
  const metrics = useMemo(() => {
    const rows = state.records
    const committed = rows.reduce((total, row) => total + row.committed, 0)
    const elapsed = rows.reduce((total, row) => total + row.elapsedMs, 0)
    return {
      accepted: rows.reduce((total, row) => total + row.accepted, 0),
      rejected: rows.reduce((total, row) => total + row.rejected, 0),
      tokens: committed,
      throughput: elapsed > 0 ? (committed / elapsed) * 1000 : 0,
    }
  }, [state.records])
  const recordSummary = useMemo(() => summarize(state.records), [state.records])
  const comparisonData = useMemo(() => [2, 4, 6, 8].map((length) => {
    const summary = summarize(benchmark(length, 20, state.latency))
    return {
      length,
      summary,
      tokens: summary.committed,
      throughput: summary.throughput,
      peakCache: summary.peakCacheBytes,
    }
  }), [state.latency])

  function step() {
    setState((current) => runRound(current))
  }

  function runSeveral(count = 5) {
    setState((current) => {
      let next = current
      for (let index = 0; index < count; index += 1) next = runRound(next)
      return next
    })
  }

  function reset() {
    setState((current) => createInitialState(current.draftLength, current.pageSize))
  }

  function changePageSize(value: number) {
    setState((current) => setPageSize(current, value))
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#trace" onClick={() => setView('trace')} aria-label="Spec Decode Lab 首页">
          <span className="brand-mark"><span /></span>
          <span><strong>SPEC DECODE</strong><small>INFERENCE LAB</small></span>
        </a>
        <div className="project-status"><span className="live-dot" /> 本地模拟器 <span className="status-divider" /> run {String(state.records.length).padStart(3, '0')}</div>
        <div className="top-actions"><span className="model-tag">DRAFT-7B <ArrowRight size={12} /> VERIFY-70B</span><button className="icon-button" title="重置实验" aria-label="重置实验" onClick={reset}><RotateCcw size={16} /></button></div>
      </header>

      <main>
        <section className="workspace-heading">
          <div><div className="eyebrow">SPECULATIVE DECODING / ROLLBACK STUDY</div><h1>推测解码实验台</h1><p>逐轮检查草稿验证、缓存页回收与生成效率。</p></div>
          <div className="heading-metrics">
            <div><span>已提交 TOKEN</span><strong>{String(state.tokens.length).padStart(3, '0')}</strong></div>
            <div><span>接纳率</span><strong>{metrics.accepted + metrics.rejected ? Math.round(metrics.accepted / (metrics.accepted + metrics.rejected) * 100) : 0}<i>%</i></strong></div>
            <div><span>当前吞吐</span><strong>{metrics.throughput.toFixed(1)}<i> tok/s</i></strong></div>
          </div>
        </section>

        <div className="toolbar">
          <nav className="view-tabs" aria-label="实验模块">
            {views.map(({ id, label, icon: Icon }) => <button key={id} className={view === id ? 'view-tab active' : 'view-tab'} onClick={() => setView(id)} aria-current={view === id ? 'page' : undefined}><Icon size={15} /><span>{label}</span></button>)}
          </nav>
          <div className="run-controls">
            <button className="icon-button" title="单步执行" aria-label="单步执行" onClick={step}><StepForward size={16} /></button>
            <button className="run-button" onClick={() => runSeveral(5)}><CirclePlay size={16} />运行 5 轮</button>
            <button className="icon-button" title="重置实验" aria-label="重置实验" onClick={reset}><RotateCcw size={16} /></button>
          </div>
        </div>

        {view === 'trace' && <section className="trace-layout">
          <div className="primary-column">
            <section className="panel decode-panel">
              <div className="panel-heading"><div><div className="panel-kicker">ROUND {String(state.records.length + 1).padStart(2, '0')}</div><h2>本轮推测与验证</h2></div><span className="model-tag small">position {state.tokens.length}</span></div>
              <div className="step-lanes">
                <div className="lane-head"><span className="lane-dot draft-dot" />草稿模型 <span className="lane-meta">提议 {state.draftLength} tokens</span></div>
                <div className="token-row">
                  {Array.from({ length: state.draftLength }, (_, index) => {
                    const position = state.tokens.length + index
                    const match = ![2, 7, 11].includes(position % 12)
                    return <div className={match ? 'token draft-token pending' : 'token draft-token rejected-preview'} key={index}><span className="token-index">{position}</span>{['the', 'model', 'cache', 'keeps', 'state', 'aligned', 'while', 'tokens', 'move', 'forward', 'through', 'pages'][position % 12]}{match ? <Check size={13} /> : <X size={13} />}</div>
                  })}
                  <div className="bonus-token"><span>+</span> verifier bonus</div>
                </div>
                <div className="verify-flow"><span className="flow-line" /><span>验证模型逐 token 比对</span><ArrowDownToLine size={14} /><span className="flow-line" /></div>
                <div className="lane-head"><span className="lane-dot verify-dot" />验证模型 <span className="lane-meta">提交 {latest ? latest.committed : 0} tokens</span></div>
                <div className="token-row committed-row">
                  {latest ? state.tokens.filter((token) => token.round === latest.id).map((token) => <div className={'token result-token ' + (token.decision === 'accepted' ? 'accepted' : 'bonus')} key={token.id}><span className="token-index">{token.position}</span>{token.text}<small>{token.decision === 'accepted' ? 'ACCEPT' : 'VERIFY'}</small></div>) : <div className="empty-state">等待首轮验证。单步执行以查看接受与回滚位置。</div>}
                </div>
              </div>
                {latest && <div className="round-result"><span className={latest.rejected ? 'result-icon reject-icon' : 'result-icon accept-icon'}>{latest.rejected ? <RotateCcw size={15} /> : <Check size={15} />}</span><span>{latest.rejected ? '在位置 ' + (state.tokens.length - 1) + ' 拒绝并回滚 ' + latest.rolledBack + ' 个草稿 token' : '草稿全部接纳，验证模型补入 1 个 token'}</span><span className="result-count">+{latest.committed} committed</span></div>}
            </section>
            <section className="panel token-history-panel">
              <div className="panel-heading"><div><div className="panel-kicker">COMMITTED CONTEXT</div><h2>已提交上下文</h2></div><span className="subtle-count">{state.tokens.length} tokens</span></div>
              {state.tokens.length ? <div className="history-tokens">{state.tokens.map((token) => <span key={token.id} className="history-token"><i>{String(token.position).padStart(2, '0')}</i>{token.text}</span>)}</div> : <div className="empty-state">提交序列为空</div>}
            </section>
          </div>
          <aside className="side-column">
            <section className="panel controls-panel"><div className="panel-heading compact"><div><div className="panel-kicker">EXPERIMENT</div><h2>运行参数</h2></div><button className="icon-button" title="恢复默认参数" aria-label="恢复默认参数" onClick={reset}><RotateCcw size={14} /></button></div>
              <label className="field-label" htmlFor="draft-length">草稿长度 <strong>{state.draftLength} tokens</strong></label><input id="draft-length" type="range" min="1" max="8" value={state.draftLength} onChange={(event) => setState((current) => setDraftLength(current, Number(event.target.value)))} />
              <div className="range-labels"><span>1</span><span>8</span></div>
              <label className="field-label" htmlFor="page-size">缓存页容量</label><select id="page-size" value={state.pageSize} onChange={(event) => changePageSize(Number(event.target.value))}><option value={2}>2 tokens / page</option><option value={4}>4 tokens / page</option><option value={8}>8 tokens / page</option></select>
              <label className="field-label" htmlFor="latency-draft">草稿延迟 <strong>{state.latency.draftMs.toFixed(2)} ms / token</strong></label><input id="latency-draft" type="range" min="0" max="4" step="0.25" value={state.latency.draftMs} onChange={(event) => setState((current) => setStageLatency(current, 'draft', Number(event.target.value)))} />
              <label className="field-label" htmlFor="latency-verify">验证延迟 <strong>{state.latency.verifyMs.toFixed(2)} ms / token</strong></label><input id="latency-verify" type="range" min="0" max="8" step="0.5" value={state.latency.verifyMs} onChange={(event) => setState((current) => setStageLatency(current, 'verify', Number(event.target.value)))} />
              <label className="field-label" htmlFor="latency-cache">缓存延迟 <strong>{state.latency.cacheMs.toFixed(2)} ms / 次操作</strong></label><input id="latency-cache" type="range" min="0" max="2" step="0.25" value={state.latency.cacheMs} onChange={(event) => setState((current) => setStageLatency(current, 'cache', Number(event.target.value)))} />
              <div className="control-note"><span className="note-mark"><Check size={12} /></span>每轮使用确定性验证序列，便于复现实验</div>
            </section>
            <section className="panel cache-summary"><div className="panel-heading compact"><div><div className="panel-kicker">MEMORY STATE</div><h2>缓存概况</h2></div><button className="text-link" onClick={() => setView('cache')}>查看页面 <ArrowRight size={13} /></button></div>
              <div className="cache-numbers"><div><span>占用</span><strong>{formatBytes(activePages.length * PAGE_BYTES)}</strong></div><div><span>分配页</span><strong>{activePages.length}<i> / {state.pages.length}</i></strong></div><div><span>空闲页</span><strong className="free-value">{state.pages.filter((page) => page.state === 'free').length}</strong></div></div>
              <div className="page-strip">{state.pages.length ? state.pages.map((page) => <div key={page.id} className={'page-cell ' + page.state}><span>{page.id}</span><small>{page.state === 'active' ? page.used + '/' + state.pageSize : 'FREE'}</small></div>) : <span className="empty-inline">首次生成时分配</span>}</div>
            </section>
            <section className={'invariant-status ' + (errors.length ? 'has-error' : '')}><span className="status-icon">{errors.length ? <X size={14} /> : <ShieldCheck size={15} />}</span><div><strong>{errors.length ? '缓存不变量异常' : '缓存不变量通过'}</strong><small>{errors.length ? errors[0] : '位置索引 · 页面槽位 · 引用状态'}</small></div></section>
          </aside>
        </section>}

        {view === 'draft' && <section className="module-view panel"><div className="module-title"><div className="panel-kicker">DRAFT / VERIFIER</div><h2>草稿模型输出与验证判定</h2><p>最近一轮的提议位置、逐 token 判定和验证模型最终提交结果。</p></div><div className="table-wrap"><table><thead><tr><th>位置</th><th>草稿 token</th><th>验证模型 token</th><th>判定</th><th>结果</th></tr></thead><tbody>{latest ? state.tokens.filter((token) => token.round === latest.id).map((token) => <tr key={token.id}><td className="mono">{token.position}</td><td>{token.source === 'draft' ? token.text : '—'}</td><td>{token.source === 'verifier' ? token.text : token.decision === 'accepted' ? token.text : '—'}</td><td><span className={'decision-pill ' + token.decision}>{token.decision === 'accepted' ? '接受' : token.decision === 'rejected' ? '拒绝' : '替代 token'}</span></td><td>{token.source === 'verifier' ? '已提交' : token.decision === 'accepted' ? '保留 KV' : '回滚草稿'}</td></tr>) : <tr><td colSpan={5} className="empty-cell">执行一轮后查看验证明细</td></tr>}</tbody></table></div></section>}

        {view === 'cache' && <section className="module-view panel"><div className="module-title"><div className="panel-kicker">PAGED KV CACHE</div><h2>缓存页生命周期</h2><p>活跃页承载已提交 token；空页保留用于后续轮次复用。</p></div><div className="cache-grid">{state.pages.length ? state.pages.map((page) => <article className={'cache-page-card ' + page.state} key={page.id}><div className="cache-page-head"><strong>{page.id}</strong><span>{page.state === 'active' ? 'ACTIVE' : 'FREE'}</span></div><div className="slot-list">{page.slots.map((token, index) => <div className={token ? 'slot filled' : 'slot'} key={index}><span>{String(index).padStart(2, '0')}</span><b>{token?.text ?? 'empty'}</b><small>{token ? 'pos ' + token.position : '—'}</small></div>)}</div><div className="page-foot"><span>{page.used} / {state.pageSize} slots</span><span>refs {page.refs}</span><span>{formatBytes(PAGE_BYTES)}</span></div></article>) : <div className="empty-state">缓存尚未分配。执行一轮开始观察页创建与占用。</div>}</div><div className="cache-ledger"><span><i className="legend-swatch active-swatch" />活跃 <b>{activePages.length}</b></span><span><i className="legend-swatch free-swatch" />可复用 <b>{state.pages.filter((page) => page.state === 'free').length}</b></span><span>总分配 <b>{state.pages.length}</b></span></div></section>}

        {view === 'records' && <section className="module-view panel"><div className="module-title"><div className="panel-kicker">ACCEPT / REJECT LOG</div><h2>逐轮接受与拒绝记录</h2><p>回滚数量只统计本轮丢弃的草稿 token；替代 token 单独计入提交数。耗时按草稿 / 验证 / 缓存三阶段拆分，合计等于总耗时。</p></div><div className="table-wrap"><table><thead><tr><th>轮次</th><th>提议</th><th>接受</th><th>拒绝</th><th>回滚</th><th>提交</th><th>草稿</th><th>验证</th><th>缓存</th><th>缓存占用</th><th>耗时</th></tr></thead><tbody>{state.records.length ? state.records.map((record) => <tr key={record.id}><td className="mono">R{String(record.id).padStart(2, '0')}</td><td>{record.proposed}</td><td className="accepted-text">{record.accepted}</td><td className={record.rejected ? 'rejected-text' : ''}>{record.rejected}</td><td>{record.rolledBack}</td><td><strong>{record.committed}</strong></td><td>{record.stages.draftMs.toFixed(2)}</td><td>{record.stages.verifyMs.toFixed(2)}</td><td>{record.stages.cacheMs.toFixed(2)}</td><td>{formatBytes(record.cacheBytes)}</td><td>{record.elapsedMs.toFixed(2)} ms</td></tr>) : <tr><td colSpan={11} className="empty-cell">暂无轮次记录</td></tr>}</tbody></table></div><div className="record-footer"><span>已完成 {state.records.length} 轮</span><span>累计接受 {metrics.accepted}</span><span>累计拒绝 {metrics.rejected}</span><span>净提交 {metrics.tokens} tokens</span><span>阶段合计 草稿 {recordSummary.stages.draftMs.toFixed(1)} · 验证 {recordSummary.stages.verifyMs.toFixed(1)} · 缓存 {recordSummary.stages.cacheMs.toFixed(1)} ms</span></div></section>}

        {view === 'compare' && <section className="module-view panel"><div className="module-title compare-title"><div><div className="panel-kicker">THROUGHPUT / MEMORY</div><h2>不同草稿长度对比</h2><p>统一运行 20 轮，比较净提交吞吐与活跃 KV Cache 占用。</p></div><label className="compare-control">当前长度<select value={comparisonLength} onChange={(event) => setComparisonLength(Number(event.target.value))}><option value={2}>2 tokens</option><option value={4}>4 tokens</option><option value={6}>6 tokens</option><option value={8}>8 tokens</option></select></label></div><div className="compare-grid">{comparisonData.map((item) => <article className={'compare-card ' + (item.length === comparisonLength ? 'selected' : '')} key={item.length}><div className="compare-card-head"><strong>{item.length} <small>tokens</small></strong>{item.length === comparisonLength && <span>对照</span>}</div><div className="compare-stat"><span>平均吞吐</span><strong>{item.throughput.toFixed(1)} <small>tok/s</small></strong></div><div className="bar-track"><span style={{ width: Math.max(4, item.throughput / Math.max(1, ...comparisonData.map((row) => row.throughput)) * 100) + '%' }} /></div><div className="compare-details"><span>峰值缓存<strong>{formatBytes(item.peakCache)}</strong></span><span>净提交<strong>{item.tokens} tokens</strong></span></div><div className="compare-details"><span>草稿<strong>{item.summary.stages.draftMs.toFixed(1)} ms</strong></span><span>验证<strong>{item.summary.stages.verifyMs.toFixed(1)} ms</strong></span><span>缓存<strong>{item.summary.stages.cacheMs.toFixed(1)} ms</strong></span></div></article>)}</div><div className="compare-footnote">每个配置使用相同的确定性验证序列与当前延迟参数；吞吐 = 净提交 ÷ 三阶段耗时合计，与阶段明细可相互核对。</div></section>}
      </main>
      <footer className="app-footer"><span><i className="footer-mark" />DECODE LAB <span className="footer-sep">/</span> 模拟运行数据</span><span>页大小 {state.pageSize} tokens <span className="footer-sep">·</span> {state.records.length} rounds</span></footer>
    </div>
  )
}
