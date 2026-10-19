import { useEffect, useRef, useState } from 'react'
import './App.css'

/* ------------------------------ types ------------------------------ */
type RunSummary = { run_id: string; status: string; target?: string; model?: string }
type Task = { task_id: string; kind: string; status: string; objective?: string }
type StreamItem = {
  kind: string; episode?: string
  text?: string; command?: string; desc?: string
  output?: string; is_error?: boolean
  success?: boolean; cost_usd?: number; error?: string
  summary?: string; new_tasks?: { kind: string; objective: string }[]; finish?: boolean
  role?: string; label?: string
}
type ControlItem = {
  id: string; type: string; status: string; resolved: boolean
  command?: string; description?: string; question?: string; ts?: number
}
type ChatMessage = { role: 'user' | 'assistant'; content: string }
type Chat = { id: string; title: string; model: string; messages: ChatMessage[] }

type View = 'new' | 'pentest' | 'chat'
const MODELS = ['opus', 'sonnet', 'haiku']
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']

/* ------------------------------ app ------------------------------ */
export default function App() {
  const [view, setView] = useState<View>('new')
  const [runs, setRuns] = useState<RunSummary[]>([])
  const [chats, setChats] = useState<Chat[]>([])

  const [runId, setRunId] = useState<string | null>(null)
  const [chatId, setChatId] = useState<string | null>(null)

  async function refreshRuns() {
    try { setRuns((await fetch('/api/runs').then((r) => r.json())).runs || []) } catch {}
  }
  useEffect(() => { refreshRuns(); const t = setInterval(refreshRuns, 5000); return () => clearInterval(t) }, [])

  function openPentest(id: string) { setRunId(id); setView('pentest') }
  function openChat(id: string) { setChatId(id); setView('chat') }
  function newChat() {
    const c: Chat = { id: 'chat-' + Math.random().toString(36).slice(2, 9), title: 'New chat', model: 'sonnet', messages: [] }
    setChats((p) => [c, ...p]); openChat(c.id)
  }
  function updateChat(id: string, fn: (c: Chat) => Chat) {
    setChats((p) => p.map((c) => (c.id === id ? fn(c) : c)))
  }

  const activeChat = chats.find((c) => c.id === chatId) || null

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">🛡️ PentestGPT</div>
        <button className="newbtn" onClick={() => setView('new')}>＋ New session</button>
        <button className="newbtn ghost" onClick={newChat}>💬 New chat</button>

        {chats.length > 0 && <div className="shdr">Chats</div>}
        {chats.map((c) => (
          <div key={c.id} className={`sitem ${chatId === c.id && view === 'chat' ? 'sel' : ''}`} onClick={() => openChat(c.id)}>
            <span className="ic">💬</span><span className="stitle">{c.title}</span>
          </div>
        ))}

        <div className="shdr">Pentest runs</div>
        {runs.map((r) => (
          <div key={r.run_id} className={`sitem ${runId === r.run_id && view === 'pentest' ? 'sel' : ''}`} onClick={() => openPentest(r.run_id)}>
            <span className={`dot ${r.status}`} />
            <span className="stitle mono">{r.run_id.replace('trial-', '')}</span>
            <span className={`badge ${r.status}`}>{r.status}</span>
          </div>
        ))}
      </aside>

      <main className="main">
        {view === 'new' && <NewSession onLaunched={(id) => { refreshRuns(); openPentest(id) }} onChat={newChat} />}
        {view === 'pentest' && runId && <PentestView runId={runId} onStopped={refreshRuns} />}
        {view === 'chat' && activeChat && <ChatView chat={activeChat} update={(fn) => updateChat(activeChat.id, fn)} />}
      </main>
    </div>
  )
}

/* ------------------------------ New session ------------------------------ */
function NewSession({ onLaunched, onChat }: { onLaunched: (id: string) => void; onChat: () => void }) {
  const [tab, setTab] = useState<'pentest' | 'chat'>('pentest')
  const [target, setTarget] = useState('')
  const [goal, setGoal] = useState('')
  const [model, setModel] = useState('opus')
  const [effort, setEffort] = useState('high')
  const [turns, setTurns] = useState(20)
  const [decisions, setDecisions] = useState(120)
  const [control, setControl] = useState<'none' | 'ask' | 'approval'>('none')
  const [busy, setBusy] = useState(false)

  async function launch() {
    if (!target.trim() || !goal.trim()) return
    setBusy(true)
    try {
      const res = await fetch('/api/launch', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target, goal, model, effort, executor_max_turns: turns, max_decisions: decisions, control: control === 'none' ? null : control }),
      }).then((r) => r.json())
      if (res.run_id) onLaunched(res.run_id)
    } finally { setBusy(false) }
  }

  return (
    <div className="newpane">
      <div className="tabs">
        <button className={tab === 'pentest' ? 'on' : ''} onClick={() => setTab('pentest')}>🎯 Pentest</button>
        <button className={tab === 'chat' ? 'on' : ''} onClick={() => setTab('chat')}>💬 Chat</button>
      </div>

      {tab === 'pentest' ? (
        <div className="form">
          <h2>Start a pentest session</h2>
          <label>Target<input value={target} onChange={(e) => setTarget(e.target.value)} placeholder="10.10.x.x or http://host" /></label>
          <label>Goal<textarea rows={4} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="e.g. Enumerate, exploit and capture the user and root flags." /></label>
          <div className="row">
            <label>Model<select value={model} onChange={(e) => setModel(e.target.value)}>{MODELS.map((m) => <option key={m}>{m}</option>)}</select></label>
            <label>Effort<select value={effort} onChange={(e) => setEffort(e.target.value)}>{EFFORTS.map((m) => <option key={m}>{m}</option>)}</select></label>
          </div>
          <div className="row">
            <label>Exec turns<input type="number" value={turns} onChange={(e) => setTurns(+e.target.value)} /></label>
            <label>Max decisions<input type="number" value={decisions} onChange={(e) => setDecisions(+e.target.value)} /></label>
          </div>
          <div className="control-box">
            <div className="clabel">Control level</div>
            {([['none', 'Autonomous', 'Runs by itself (fastest).'],
               ['ask', 'Ask me questions', 'Autonomous, but pauses to ask you when it needs a decision.'],
               ['approval', 'Approve every command', 'It cannot run anything without your approval. Maximum control.']] as const).map(([v, t, d]) => (
              <label key={v} className={`radio ${control === v ? 'on' : ''}`}>
                <input type="radio" name="ctl" checked={control === v} onChange={() => setControl(v)} />
                <span><b>{t}</b><em>{d}</em></span>
              </label>
            ))}
          </div>
          <button className="primary" disabled={busy} onClick={launch}>{busy ? 'Launching…' : '▶ Launch pentest'}</button>
        </div>
      ) : (
        <div className="form">
          <h2>Chat with PentestGPT</h2>
          <p className="muted">Ask for commands, methodology, or help interpreting output — a pentest advisor backed by Claude.</p>
          <button className="primary" onClick={onChat}>💬 Start a new chat</button>
        </div>
      )}
    </div>
  )
}

/* ------------------------------ Pentest view ------------------------------ */
function PentestView({ runId, onStopped }: { runId: string; onStopped: () => void }) {
  const [tasks, setTasks] = useState<Task[]>([])
  const [status, setStatus] = useState('')
  const [items, setItems] = useState<StreamItem[]>([])
  const [pending, setPending] = useState<ControlItem[]>([])
  const logRef = useRef<HTMLDivElement | null>(null)

  async function loadDetail() {
    const d = await fetch(`/api/runs/${runId}`).then((r) => r.json())
    setTasks(d.tasks || []); setStatus(d.status || '')
  }
  async function loadControl() {
    try { setPending((await fetch(`/api/runs/${runId}/control`).then((r) => r.json())).pending || []) } catch {}
  }

  useEffect(() => {
    setItems([]); loadDetail(); loadControl()
    const es = new EventSource(`/api/runs/${runId}/stream`)
    const push = (it: StreamItem) => {
      setItems((p) => [...p, it])
      setTimeout(() => { if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight }, 20)
    }
    es.addEventListener('episode', (e) => push({ ...JSON.parse((e as MessageEvent).data), kind: 'episode' }))
    es.addEventListener('message', (e) => push(JSON.parse((e as MessageEvent).data)))
    es.addEventListener('done', (e) => { setStatus(JSON.parse((e as MessageEvent).data).status); loadDetail(); es.close() })
    const ctl = setInterval(() => { loadControl(); loadDetail() }, 2500)
    return () => { es.close(); clearInterval(ctl) }
  }, [runId])

  async function decide(id: string, body: object) {
    await fetch(`/api/runs/${runId}/control/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    loadControl()
  }
  async function stop() {
    if (!confirm('Stop this run (or clean up a stale record)?')) return
    await fetch(`/api/runs/${runId}/stop`, { method: 'POST' }); onStopped(); loadDetail()
  }

  return (
    <div className="pentest">
      <header className="runhead">
        <div><strong className="mono">{runId}</strong><span className={`badge ${status}`}>{status}</span></div>
        <button className="danger" onClick={stop}>■ Stop</button>
      </header>

      {pending.length > 0 && (
        <div className="pending">
          {pending.map((p) => <ControlCard key={p.id} item={p} decide={decide} />)}
        </div>
      )}

      <div className="split">
        <div className="plan">
          <h3>Plan</h3>
          {tasks.map((t) => (
            <div key={t.task_id} className={`task ${t.status}`}>
              <span className="tk mono">{t.task_id}</span><span className="kind">{t.kind}</span>
              <span className={`st ${t.status}`}>{t.status}</span>
              <div className="obj">{t.objective}</div>
            </div>
          ))}
        </div>
        <div className="log" ref={logRef}>{items.map((it, i) => <LogLine key={i} it={it} />)}</div>
      </div>
    </div>
  )
}

function ControlCard({ item, decide }: { item: ControlItem; decide: (id: string, body: object) => void }) {
  const [edit, setEdit] = useState(item.command || '')
  const [answer, setAnswer] = useState('')
  if (item.type === 'approval')
    return (
      <div className="ctl approval">
        <div className="chdr">🔒 Approve command?</div>
        {item.description && <div className="cdesc">{item.description}</div>}
        <textarea className="cedit mono" value={edit} onChange={(e) => setEdit(e.target.value)} rows={Math.min(6, (edit.match(/\n/g)?.length || 0) + 1)} />
        <div className="cbtns">
          <button className="ok" onClick={() => decide(item.id, { action: 'approve', command: edit })}>✓ Approve &amp; run</button>
          <button className="no" onClick={() => decide(item.id, { action: 'deny', note: 'operator denied' })}>✕ Deny</button>
        </div>
      </div>
    )
  return (
    <div className="ctl question">
      <div className="chdr">🧠 The agent is asking you</div>
      <div className="cdesc">{item.question}</div>
      <textarea className="cedit" value={answer} onChange={(e) => setAnswer(e.target.value)} rows={2} placeholder="Your answer…" />
      <div className="cbtns"><button className="ok" onClick={() => decide(item.id, { action: 'answer', answer })}>Send answer</button></div>
    </div>
  )
}

/* ------------------------------ Chat view ------------------------------ */
function ChatView({ chat, update }: { chat: Chat; update: (fn: (c: Chat) => Chat) => void }) {
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const endRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [chat.messages])

  async function send() {
    const text = input.trim(); if (!text || busy) return
    setInput(''); setBusy(true)
    const userMsg: ChatMessage = { role: 'user', content: text }
    const history = [...chat.messages, userMsg]
    update((c) => ({ ...c, title: c.messages.length ? c.title : text.slice(0, 40), messages: [...history, { role: 'assistant', content: '' }] }))
    try {
      const res = await fetch('/api/chat', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: history, model: chat.model }),
      })
      const reader = res.body!.getReader(); const dec = new TextDecoder(); let acc = ''
      for (;;) {
        const { done, value } = await reader.read(); if (done) break
        acc += dec.decode(value, { stream: true })
        update((c) => { const m = [...c.messages]; m[m.length - 1] = { role: 'assistant', content: acc }; return { ...c, messages: m } })
      }
    } finally { setBusy(false) }
  }

  return (
    <div className="chat">
      <header className="chathead"><strong>{chat.title}</strong>
        <select value={chat.model} onChange={(e) => update((c) => ({ ...c, model: e.target.value }))}>{MODELS.map((m) => <option key={m}>{m}</option>)}</select>
      </header>
      <div className="msgs">
        {chat.messages.length === 0 && <div className="chintro">Ask PentestGPT anything — commands, methodology, help reading output.</div>}
        {chat.messages.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            <div className="who">{m.role === 'user' ? 'You' : 'PentestGPT'}</div>
            <div className="bubble">{m.content || (busy && i === chat.messages.length - 1 ? '…' : '')}</div>
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <div className="composer">
        <textarea value={input} onChange={(e) => setInput(e.target.value)} rows={2}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
          placeholder="Message PentestGPT…  (Enter to send, Shift+Enter for newline)" />
        <button className="primary" disabled={busy} onClick={send}>{busy ? '…' : 'Send'}</button>
      </div>
    </div>
  )
}

/* ------------------------------ log line ------------------------------ */
function LogLine({ it }: { it: StreamItem }) {
  if (it.kind === 'episode') return <div className={`ep ${it.role}`}>{it.role === 'supervisor' ? '🧭 PLANNER' : '▶ EXECUTOR'} · {it.label || it.episode}</div>
  if (it.kind === 'plan') return (
    <div className="plan-ev">🧭 {it.summary}
      {(it.new_tasks || []).map((t, i) => <div key={i} className="nt">+ {t.kind}: {t.objective}</div>)}
      {it.finish && <div className="finish">🏁 finished</div>}
    </div>
  )
  if (it.kind === 'think') return <div className="think">💬 {it.text}</div>
  if (it.kind === 'command') return <div className="cmd">{it.desc && <div className="cdesc">• {it.desc}</div>}<pre>$ {it.command}</pre></div>
  if (it.kind === 'result') return <pre className={`res ${it.is_error ? 'err' : ''}`}>{(it.output || '').slice(0, 2000)}</pre>
  if (it.kind === 'turn_end') return <div className={`turnend ${it.success ? 'ok' : 'bad'}`}>── step {it.success ? 'OK' : 'FAIL'} · ${(it.cost_usd || 0).toFixed(4)}{it.error ? ` · ${it.error}` : ''}</div>
  return null
}
