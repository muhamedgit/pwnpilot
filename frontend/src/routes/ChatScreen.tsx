import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { api, ApiError, openRunStream, streamChat } from '../api/client'
import type { ChatMsg, ControlItem, RunDetail, StreamMessage } from '../api/types'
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
  const [pending, setPending] = useState<ControlItem[]>([])
  const [answer, setAnswer] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const transcriptRef = useRef<HTMLDivElement>(null)

  const loadDetail = useCallback(() => {
    api.runDetail(id).then(setDetail).catch((e) => setErr(String(e.message || e)))
  }, [id])

  const loadControl = useCallback(() => {
    api.controlList(id).then((c) => setPending(c.pending)).catch(() => {})
  }, [id])

  useEffect(() => {
    setEvents([])
    loadDetail()
    loadControl()
    const close = openRunStream(id, {
      onMessage: (ev) => setEvents((cur) => [...cur, ev]),
      onDone: () => loadDetail(),
      onError: (e) => setErr(e.error),
    })
    const poll = setInterval(() => {
      loadControl()
      loadDetail()
    }, 2500)
    return () => {
      close()
      clearInterval(poll)
    }
  }, [id, loadDetail, loadControl])

  useEffect(() => {
    const el = transcriptRef.current
    // scrollTo is absent in jsdom; guard so the effect is environment-safe
    el?.scrollTo?.({ top: el.scrollHeight })
  }, [events])

  async function decide(item: ControlItem, action: 'approve' | 'deny' | 'answer', text?: string) {
    try {
      await api.controlDecide(id, item.id, {
        action,
        answer: action === 'answer' ? text : undefined,
        note: action === 'deny' ? text || 'denied by operator' : undefined,
      })
      setAnswer('')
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

  return (
    <div className="chat">
      <div className="chat-top">
        <h1>{name}</h1>
        <span className="badge accent">AGENT MODE</span>
        {detail?.model && <span className="badge">{detail.model}</span>}
        <span className="badge">{detail?.status ?? '…'}</span>
        <span className="spacer" />
        <Link className="badge" to={`/runs/${id}/findings`}>
          Findings →
        </Link>
      </div>

      <div className="chat-body">
        <div className="transcript" ref={transcriptRef}>
          {err && <div className="error-banner">{err}</div>}
          {events.length === 0 && <p className="muted">Waiting for agent activity…</p>}
          {events.map((ev, i) => (
            <EventView key={i} ev={ev} />
          ))}
        </div>

        <aside className="plan-pane">
          <h2>Engagement plan</h2>
          {!detail?.tasks?.length && <p className="muted">No tasks yet.</p>}
          {detail?.tasks?.map((t) => {
            const state =
              t.status === 'done' || t.status === 'completed'
                ? 'done'
                : t.status === 'running' || t.status === 'in_progress'
                  ? 'running'
                  : 'pending'
            return (
              <div className="task" key={t.task_id}>
                <span className={`task-state ${state}`}>{state}</span>
                <span className="task-obj">{t.objective || t.task_id}</span>
              </div>
            )
          })}
        </aside>
      </div>

      {pending.length > 0 && (
        <div className="approvals">
          {pending.map((item) => (
            <div className="approval" key={item.id}>
              {item.type === 'approval' ? (
                <>
                  <div className="q">
                    Approve command{item.description ? ` — ${item.description}` : ''}:
                  </div>
                  <div className="term">
                    <div className="term-cmd">{item.command}</div>
                  </div>
                  <div className="actions" style={{ marginTop: 8 }}>
                    <button className="primary" onClick={() => decide(item, 'approve')}>
                      Approve &amp; run
                    </button>
                    <button onClick={() => decide(item, 'deny')}>Deny</button>
                  </div>
                </>
              ) : (
                <>
                  <div className="q">{item.question}</div>
                  <textarea
                    value={answer}
                    onChange={(e) => setAnswer(e.target.value)}
                    placeholder="Your answer to the agent…"
                  />
                  <div className="actions">
                    <button className="primary" onClick={() => decide(item, 'answer', answer)}>
                      Send answer
                    </button>
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="composer">
        <span className="foot-note">
          Authorized use only · {running ? 'run is live' : 'run is not active'}
        </span>
        <span className="spacer" />
        <button onClick={pause} disabled={!running}>
          Pause run
        </button>
      </div>
    </div>
  )
}

function EventView({ ev }: { ev: StreamMessage }) {
  switch (ev.kind) {
    case 'think':
      return <div className="msg think">{ev.text}</div>
    case 'command':
      return (
        <div className="term">
          <div className="term-cmd">$ {ev.command}</div>
        </div>
      )
    case 'result':
      return (
        <div className="term">
          <div className={`term-out${ev.is_error ? ' err' : ''}`}>{ev.output}</div>
        </div>
      )
    case 'plan':
      return (
        <div className="plan-card">
          <strong>Plan:</strong> {ev.summary}
          {ev.new_tasks?.length ? (
            <ul>
              {ev.new_tasks.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          ) : null}
        </div>
      )
    case 'turn_end':
      return (
        <div className="turn-end">
          turn complete{ev.cost_usd != null ? ` · $${ev.cost_usd.toFixed(4)}` : ''}
          {ev.error ? ` · ${ev.error}` : ''}
        </div>
      )
    default:
      return null
  }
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
      <div className="chat-top">
        <h1>Legacy chat</h1>
        <span className="badge">conversational</span>
      </div>
      <div className="chat-body" style={{ gridTemplateColumns: '1fr' }}>
        <div className="transcript">
          {err && <div className="error-banner">{err}</div>}
          {messages.length === 0 && (
            <p className="muted">Ask anything about your authorized engagement.</p>
          )}
          {messages.map((m, i) => (
            <div key={i} className="msg think">
              <strong>{m.role === 'user' ? 'You' : 'PwnPilot'}:</strong> {m.content}
            </div>
          ))}
        </div>
      </div>
      <div className="composer">
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              send()
            }
          }}
          placeholder="Message PwnPilot…"
        />
        <button className="primary" onClick={send} disabled={busy}>
          {busy ? '…' : 'Send'}
        </button>
      </div>
    </div>
  )
}
