import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { api, ApiError, openRunStream, streamChat } from '../api/client'
import type { ChatMsg, ControlItem, RunDetail, StreamMessage, Task } from '../api/types'
import {
  ArrowRightIcon,
  ArrowUpIcon,
  CheckIcon,
  CheckSquareIcon,
  FileIcon,
  GlobeIcon,
  PaperclipIcon,
  PauseIcon,
} from '../components/icons'
import './screens.css'

export function ChatScreen() {
  const { id } = useParams()
  if (id) return <AgentRun id={id} />
  return <LegacyOrEmpty />
}

// ----------------------------- agent run -----------------------------
function AgentRun({ id }: { id: string }) {
  const [detail, setDetail] = useState<RunDetail | null>(null)
  const [events, setEvents] = useState<StreamMessage[]>([])
  const [items, setItems] = useState<ControlItem[]>([])
  const [pending, setPending] = useState<ControlItem[]>([])
  const [findingsCount, setFindingsCount] = useState(0)
  const [input, setInput] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const transcriptRef = useRef<HTMLDivElement>(null)

  const loadDetail = useCallback(() => {
    api.runDetail(id).then(setDetail).catch((e) => setErr(String(e.message || e)))
  }, [id])

  const loadControl = useCallback(() => {
    api
      .controlList(id)
      .then((c) => {
        setItems(c.items)
        setPending(c.pending)
      })
      .catch(() => {})
  }, [id])

  const loadFindings = useCallback(() => {
    api.findings(id).then((f) => setFindingsCount(f.length)).catch(() => {})
  }, [id])

  useEffect(() => {
    setEvents([])
    loadDetail()
    loadControl()
    loadFindings()
    const close = openRunStream(id, {
      onMessage: (ev) => setEvents((cur) => [...cur, ev]),
      onDone: () => loadDetail(),
      onError: (e) => setErr(e.error),
    })
    const poll = setInterval(() => {
      loadControl()
      loadDetail()
      loadFindings()
    }, 2500)
    return () => {
      close()
      clearInterval(poll)
    }
  }, [id, loadDetail, loadControl, loadFindings])

  useEffect(() => {
    const el = transcriptRef.current
    // scrollTo is absent in jsdom; guard so the effect is environment-safe
    el?.scrollTo?.({ top: el.scrollHeight })
  }, [events, pending])

  async function decide(item: ControlItem, action: 'approve' | 'deny' | 'answer', text?: string) {
    try {
      await api.controlDecide(id, item.id, {
        action,
        answer: action === 'answer' ? text : undefined,
        note: action === 'deny' ? text || 'denied by operator' : undefined,
      })
      setInput('')
      loadControl()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : String(e))
    }
  }

  async function pause() {
    try {
      await api.stop(id)
      loadDetail()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : String(e))
    }
  }

  const name = detail?.name || detail?.goal || id
  const running = detail?.status === 'running'
  const pendingApproval = pending.find((p) => p.type === 'approval')
  const pendingQuestion = pending.find((p) => p.type === 'question')
  const answeredQuestions = items.filter(
    (it) => it.type === 'question' && it.resolved && it.decision?.answer,
  )
  const turns = groupTurns(events)
  const hasActivity = (detail?.tasks?.length ?? 0) > 0 || turns.length > 0 || pending.length > 0

  function sendReply() {
    const text = input.trim()
    if (!text || !pendingQuestion) return
    decide(pendingQuestion, 'answer', text)
  }

  return (
    <div className="chat">
      <header className="chat-top">
        <div className="chat-top-info">
          <div className="chat-top-title">
            {name}
            <span className="badge agent-mode">AGENT MODE</span>
            <span className="badge">{detail?.status ?? '…'}</span>
          </div>
          <div className="chat-top-sub">
            {detail?.target || 'target pending'} · authorized scope · session #{id.slice(0, 6)}
          </div>
        </div>
        <div className="chat-top-actions">
          <span className="model-chip">
            <GlobeIcon size={14} /> {detail?.model ?? 'claude-sonnet'}
          </span>
          <Link to={`/runs/${id}/findings`} className="findings-btn">
            <FileIcon size={15} />
            Findings <span className="accent-count">{findingsCount}</span>
          </Link>
        </div>
      </header>

      <div className="chat-body">
        <div className="transcript" ref={transcriptRef}>
          {err && <div className="error-banner">{err}</div>}
          {!hasActivity && !err && <p className="muted">Waiting for agent activity…</p>}

          {detail?.tasks?.length ? (
            <div className="turn-assistant">
              <span className="avatar-agent">&gt;_</span>
              <div className="turn-content">
                <TaskTreeCard tasks={detail.tasks} approvalPending={!!pendingApproval} />
              </div>
            </div>
          ) : null}

          {turns.map((evts, i) => (
            <div className="turn-assistant" key={i}>
              <span className="avatar-agent">&gt;_</span>
              <div className="turn-content">{renderTurnEvents(evts)}</div>
            </div>
          ))}

          {answeredQuestions.map((it) => (
            <AnsweredQuestion key={it.id} item={it} />
          ))}

          {(pendingApproval || pendingQuestion) && (
            <div className="turn-assistant">
              <span className="avatar-agent">&gt;_</span>
              <div className="turn-content">
                {pendingApproval && (
                  <div className="approval-block">
                    <div className="approval-label">
                      Approve command
                      {pendingApproval.description ? ` — ${pendingApproval.description}` : ''}:
                    </div>
                    <TermCard command={pendingApproval.command ?? ''} />
                    {pendingApproval.gate_reason === 'noisy' && (
                      <div className="rule-hint rule-hint-deny">
                        Paused — IDS-noisy pattern <code>{pendingApproval.gate_rule}</code>
                      </div>
                    )}
                    {pendingApproval.rule_hint?.match === 'deny' && (
                      <div className="rule-hint rule-hint-deny">
                        Flagged by deny rule <code>{pendingApproval.rule_hint.rule}</code>
                      </div>
                    )}
                    {pendingApproval.rule_hint?.match === 'allow' && (
                      <div className="rule-hint rule-hint-allow">
                        Allowed by rule <code>{pendingApproval.rule_hint.rule}</code>
                      </div>
                    )}
                    <div className="approval-actions">
                      <button className="btn-primary-sm" onClick={() => decide(pendingApproval, 'approve')}>
                        <ArrowRightIcon size={15} /> Approve &amp; run
                      </button>
                      <button className="btn-ghost-sm" onClick={() => decide(pendingApproval, 'deny')}>
                        Deny
                      </button>
                    </div>
                  </div>
                )}
                {pendingQuestion && (
                  <div className="approval-block">
                    <div className="approval-label">{pendingQuestion.question}</div>
                    <p className="foot-note">Answer below in the composer, then press Send.</p>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="composer-wrap">
        <div className="composer-box">
          <button aria-label="Attach file" className="composer-icon-btn" type="button" disabled>
            <PaperclipIcon size={18} />
          </button>
          <label className="composer-label">
            <span className="sr-only">Message the agent</span>
            <AutoTextarea
              placeholder={
                pendingQuestion
                  ? 'Answer the agent’s question…'
                  : 'The agent is in control; answers appear here when it asks.'
              }
              value={input}
              onChange={setInput}
              onEnter={sendReply}
            />
          </label>
          <div className="composer-right">
            <button
              aria-label="Pause run"
              className="composer-pause-btn"
              type="button"
              onClick={pause}
              disabled={!running}
            >
              <PauseIcon size={16} />
            </button>
            <button
              aria-label="Send"
              className="composer-send-btn"
              type="button"
              onClick={sendReply}
              disabled={!input.trim() || !pendingQuestion}
            >
              <ArrowUpIcon size={18} />
            </button>
          </div>
        </div>
        <p className="composer-footer">Only operate against systems you are authorized to test.</p>
      </div>
    </div>
  )
}

// Group a flat event stream into turns, split on `turn_end`.
function groupTurns(events: StreamMessage[]): StreamMessage[][] {
  const turns: StreamMessage[][] = []
  let cur: StreamMessage[] = []
  for (const ev of events) {
    cur.push(ev)
    if (ev.kind === 'turn_end') {
      turns.push(cur)
      cur = []
    }
  }
  if (cur.length) turns.push(cur)
  return turns
}

// Render one turn's events, pairing each command with its following result
// into a single terminal card.
function renderTurnEvents(events: StreamMessage[]) {
  const out: ReactNode[] = []
  for (let i = 0; i < events.length; i++) {
    const ev = events[i]
    switch (ev.kind) {
      case 'think':
        if (ev.text?.trim()) out.push(<p className="agent-text" key={i}>{ev.text}</p>)
        break
      case 'command': {
        const next = events[i + 1]
        if (next && next.kind === 'result') {
          out.push(
            <TermCard key={i} command={ev.command} output={next.output} isError={next.is_error} />,
          )
          i++ // consume the paired result
        } else {
          out.push(<TermCard key={i} command={ev.command} />)
        }
        break
      }
      case 'result':
        out.push(<TermCard key={i} output={ev.output} isError={ev.is_error} />)
        break
      case 'plan':
        if (ev.summary) out.push(<p className="agent-text" key={i}>{ev.summary}</p>)
        break
      case 'turn_end':
        out.push(
          <div className="turn-meta" key={i}>
            turn complete{ev.cost_usd != null ? ` · $${ev.cost_usd.toFixed(4)}` : ''}
            {ev.error ? ` · ${ev.error}` : ''}
          </div>,
        )
        break
      default:
        break
    }
  }
  return out
}

function AnsweredQuestion({ item }: { item: ControlItem }) {
  return (
    <>
      <div className="turn-assistant">
        <span className="avatar-agent">&gt;_</span>
        <div className="turn-content">
          <p className="agent-text">{item.question}</p>
        </div>
      </div>
      <div className="turn-user">
        <div className="bubble-user">{item.decision?.answer}</div>
        <span className="avatar-user">O</span>
      </div>
    </>
  )
}

interface TermCardProps {
  command?: string
  output?: string
  isError?: boolean
}

function TermCard({ command, output, isError }: TermCardProps) {
  const exit = output != null ? (isError ? 1 : 0) : null
  return (
    <div className="term-card">
      <div className="term-bar">
        <span className="term-dots">
          <span className="dot-red" />
          <span className="dot-yellow" />
          <span className="dot-green" />
        </span>
        <span className="term-label">tool · terminal</span>
        {exit != null && <span className={`term-exit${isError ? ' err' : ''}`}>exit {exit}</span>}
      </div>
      <pre className={`term-body${isError ? ' err' : ''}`}>
        {command != null && (
          <>
            <span className="term-prompt">$</span> {command}
            {output != null ? '\n' : ''}
          </>
        )}
        {output}
      </pre>
    </div>
  )
}

function taskState(t: Task, approvalPending: boolean): 'done' | 'running' | 'approval' | 'pending' {
  if (t.status === 'done' || t.status === 'completed') return 'done'
  if (t.status === 'running' || t.status === 'in_progress') return approvalPending ? 'approval' : 'running'
  return 'pending'
}

function TaskTreeCard({ tasks, approvalPending }: { tasks: Task[]; approvalPending: boolean }) {
  const done = tasks.filter((t) => t.status === 'done' || t.status === 'completed').length
  // Only the first in-progress task carries the "needs approval" treatment.
  const approvalTaskId = tasks.find(
    (t) => t.status === 'running' || t.status === 'in_progress',
  )?.task_id
  return (
    <div className="plan-card">
      <div className="plan-card-head">
        <CheckSquareIcon size={16} />
        Engagement plan
        <span className="plan-progress">
          {done} / {tasks.length} steps
        </span>
      </div>
      <div className="plan-card-body">
        {tasks.map((t) => {
          const state = taskState(t, approvalPending && t.task_id === approvalTaskId)
          return (
            <div className={`task-row ${state === 'approval' ? 'running' : state}`} key={t.task_id}>
              <span className={`task-ring ${state}`}>{state === 'done' && <CheckIcon size={11} />}</span>
              <span className="task-text">
                {t.objective || t.task_id}
                {state === 'running' && <span className="task-note running">running…</span>}
                {state === 'approval' && <span className="task-note approval">· needs approval</span>}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// Auto-resizing textarea used by the composer.
function AutoTextarea({
  value,
  onChange,
  onEnter,
  placeholder,
}: {
  value: string
  onChange: (v: string) => void
  onEnter: () => void
  placeholder?: string
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 120) + 'px'
  }, [value])
  return (
    <textarea
      ref={ref}
      className="composer-textarea"
      rows={1}
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault()
          onEnter()
        }
      }}
    />
  )
}

// ----------------------------- legacy chat -----------------------------
function LegacyOrEmpty() {
  const [params] = useSearchParams()
  if (params.get('mode') !== 'legacy') {
    return (
      <div className="screen screen-pad">
        <div className="empty-state">
          <h1>PwnPilot</h1>
          <p className="muted">
            Select a session on the left, or start a new engagement to launch an agent run.
          </p>
          <Link className="btn-link" to="/new">
            + New engagement
          </Link>
        </div>
      </div>
    )
  }
  return <LegacyChat />
}

function LegacyChat() {
  const [messages, setMessages] = useState<ChatMsg[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  async function send() {
    const content = input.trim()
    if (!content || busy) return
    const next: ChatMsg[] = [...messages, { role: 'user', content }]
    setMessages([...next, { role: 'assistant', content: '' }])
    setInput('')
    setBusy(true)
    setErr(null)
    try {
      await streamChat(next, undefined, (chunk) => {
        setMessages((cur) => {
          const copy = [...cur]
          const last = copy[copy.length - 1]
          copy[copy.length - 1] = { ...last, content: last.content + chunk }
          return copy
        })
      })
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="chat">
      <header className="chat-top">
        <div className="chat-top-info">
          <div className="chat-top-title">
            Legacy chat
            <span className="badge">conversational</span>
          </div>
          <div className="chat-top-sub">direct model chat · authorized use only</div>
        </div>
      </header>
      <div className="chat-body">
        <div className="transcript">
          {err && <div className="error-banner">{err}</div>}
          {messages.length === 0 && (
            <p className="muted">Ask anything about your authorized engagement.</p>
          )}
          {messages.map((m, i) =>
            m.role === 'user' ? (
              <div className="turn-user" key={i}>
                <div className="bubble-user">{m.content}</div>
                <span className="avatar-user">O</span>
              </div>
            ) : (
              <div className="turn-assistant" key={i}>
                <span className="avatar-agent">&gt;_</span>
                <div className="turn-content">
                  <p className="agent-text">{m.content}</p>
                </div>
              </div>
            ),
          )}
        </div>
      </div>
      <div className="composer-wrap">
        <div className="composer-box">
          <label className="composer-label">
            <span className="sr-only">Message PwnPilot</span>
            <AutoTextarea
              placeholder="Message PwnPilot…"
              value={input}
              onChange={setInput}
              onEnter={send}
            />
          </label>
          <div className="composer-right">
            <button
              aria-label="Send"
              className="composer-send-btn"
              type="button"
              onClick={send}
              disabled={busy || !input.trim()}
            >
              <ArrowUpIcon size={18} />
            </button>
          </div>
        </div>
        <p className="composer-footer">Only operate against systems you are authorized to test.</p>
      </div>
    </div>
  )
}
