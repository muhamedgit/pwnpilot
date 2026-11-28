import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, ApiError, openRunStream } from '../api/client'
import type { ControlItem, RunDetail, StreamMessage, Task } from '../api/types'
import {
  ArrowRightIcon,
  ArrowUpIcon,
  CheckIcon,
  CheckSquareIcon,
  FileIcon,
  GlobeIcon,
  PaperclipIcon,
  PencilIcon,
  StopIcon,
} from '../components/icons'
import { Markdown } from '../components/Markdown'
import { shortId } from '../lib/ids'
import './screens.css'

export function ChatScreen() {
  const { id } = useParams()
  // key by id so a new run remounts with fresh state (no reset-in-effect needed)
  if (id) return <AgentRun key={id} id={id} />
  return <HomeEmpty />
}

function HomeEmpty() {
  return (
    <div className="screen screen-pad">
      <div className="empty-state">
        <h1>PwnPilot</h1>
        <p className="muted">
          Start a new engagement to launch an agent run, open a chat to talk to a model, or
          pick a session on the left.
        </p>
        <div className="empty-actions">
          <Link className="btn-link" to="/new">
            + New engagement
          </Link>
          <Link className="btn-link ghost" to="/chat/new">
            Open chat
          </Link>
        </div>
      </div>
    </div>
  )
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

  async function decide(
    item: ControlItem,
    action: 'approve' | 'deny' | 'answer',
    opts?: { answer?: string; note?: string; command?: string },
  ) {
    try {
      await api.controlDecide(id, item.id, {
        action,
        answer: opts?.answer,
        // Omit an empty note on deny; the agent-side tool falls back to a default.
        note: opts?.note || undefined,
        // An edited command on approve; omitted means run the original.
        command: opts?.command,
      })
      setInput('')
      loadControl()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : String(e))
    }
  }

  async function stopRun() {
    // Stopping kills the agent process — there's no resume, so confirm first.
    if (!window.confirm('Stop this run? The agent process is terminated and cannot be resumed.')) {
      return
    }
    try {
      await api.stop(id)
      loadDetail()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : String(e))
    }
  }

  const name = detail?.name || detail?.goal || id
  const running = detail?.status === 'running'
  // The run only accepts decisions while the agent loop is live. A completed or
  // failed run — or a stale one whose process has died (`alive === false`) —
  // can still carry pending control items, but nothing is waiting on them
  // anymore, so they must not stay actionable (SENT-31).
  const live = running && detail?.alive !== false
  const pendingApproval = pending.find((p) => p.type === 'approval')
  const pendingQuestion = pending.find((p) => p.type === 'question')
  const canAnswer = !!pendingQuestion && live
  const answeredQuestions = items.filter(
    (it) => it.type === 'question' && it.resolved && it.decision?.answer,
  )
  const turns = groupTurns(events)
  const hasActivity = (detail?.tasks?.length ?? 0) > 0 || turns.length > 0 || pending.length > 0

  function sendReply() {
    const text = input.trim()
    if (!text || !pendingQuestion || !live) return
    decide(pendingQuestion, 'answer', { answer: text })
  }

  return (
    <div className="chat">
      <header className="chat-top">
        <div className="chat-top-info">
          <div className="chat-top-title">
            {detail ? name : <span className="skel skel-title" aria-label="Loading run" />}
            <span className="badge agent-mode">AGENT MODE</span>
            {detail && <span className="badge">{detail.status}</span>}
          </div>
          <div className="chat-top-sub">
            {detail ? (
              <>
                {detail.target || 'target pending'} · authorized scope · session #{shortId(id)}
              </>
            ) : (
              <span className="skel skel-sub" />
            )}
          </div>
        </div>
        <div className="chat-top-actions">
          {detail?.model && (
            <span className="model-chip">
              <GlobeIcon size={14} /> {detail.model}
            </span>
          )}
          <Link to={`/runs/${id}/findings`} className="findings-btn">
            <FileIcon size={15} />
            Findings {detail && <span className="accent-count">{findingsCount}</span>}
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
                {pendingApproval &&
                  (live ? (
                    <ApprovalCard
                      key={pendingApproval.id}
                      item={pendingApproval}
                      onApprove={(command) => decide(pendingApproval, 'approve', { command })}
                      onDeny={(note) => decide(pendingApproval, 'deny', { note })}
                    />
                  ) : (
                    <StaleControlCard item={pendingApproval} />
                  ))}
                {pendingQuestion &&
                  (live ? (
                    <div className="approval-block">
                      <div className="approval-label">{pendingQuestion.question}</div>
                      <p className="foot-note">Answer below in the composer, then press Send.</p>
                    </div>
                  ) : (
                    <StaleControlCard item={pendingQuestion} />
                  ))}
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
                canAnswer
                  ? 'Answer the agent’s question…'
                  : running
                    ? 'The agent is in control; answers appear here when it asks.'
                    : 'This run has ended — no further input.'
              }
              value={input}
              onChange={setInput}
              onEnter={sendReply}
              disabled={!canAnswer}
            />
          </label>
          <div className="composer-right">
            <button
              aria-label="Stop run"
              title="Stop run"
              className="composer-stop-btn"
              type="button"
              onClick={stopRun}
              disabled={!running}
            >
              <StopIcon size={16} />
            </button>
            <button
              aria-label="Send"
              className="composer-send-btn"
              type="button"
              onClick={sendReply}
              disabled={!input.trim() || !canAnswer}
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
        if (ev.text?.trim())
          out.push(
            <div className="agent-text" key={i}>
              <Markdown text={ev.text} />
            </div>,
          )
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
        if (ev.summary)
          out.push(
            <div className="agent-text" key={i}>
              <Markdown text={ev.summary} />
            </div>,
          )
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

// Approval card: approve as-is, edit the command before approving, or deny with
// an optional reason. The backend Decision already carries `command`/`note`, and
// the agent-side tool runs the edited command and forwards the reason on deny.
function ApprovalCard({
  item,
  onApprove,
  onDeny,
}: {
  item: ControlItem
  onApprove: (command?: string) => void
  onDeny: (note?: string) => void
}) {
  const original = item.command ?? ''
  const [editing, setEditing] = useState(false)
  const [cmd, setCmd] = useState(original)
  const [denying, setDenying] = useState(false)
  const [reason, setReason] = useState('')
  const changed = cmd.trim() !== original.trim()

  return (
    <div className="approval-block">
      <div className="approval-label">
        Approve command{item.description ? ` — ${item.description}` : ''}:
      </div>
      {editing ? (
        <textarea
          className="approval-edit"
          aria-label="Edit command"
          value={cmd}
          spellCheck={false}
          rows={Math.min(8, cmd.split('\n').length + 1)}
          onChange={(e) => setCmd(e.target.value)}
        />
      ) : (
        <TermCard command={original} />
      )}
      {item.gate_reason === 'noisy' && (
        <div className="rule-hint rule-hint-deny">
          Paused — IDS-noisy pattern <code>{item.gate_rule}</code>
        </div>
      )}
      {item.rule_hint?.match === 'deny' && (
        <div className="rule-hint rule-hint-deny">
          Flagged by deny rule <code>{item.rule_hint.rule}</code>
        </div>
      )}
      {item.rule_hint?.match === 'allow' && (
        <div className="rule-hint rule-hint-allow">
          Allowed by rule <code>{item.rule_hint.rule}</code>
        </div>
      )}

      {denying ? (
        <div className="approval-deny">
          <input
            className="approval-reason"
            aria-label="Deny reason"
            placeholder="Reason (optional) — sent to the agent"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="approval-actions">
            <button className="btn-ghost-sm danger" onClick={() => onDeny(reason.trim() || undefined)}>
              Confirm deny
            </button>
            <button
              className="btn-ghost-sm"
              onClick={() => {
                setDenying(false)
                setReason('')
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="approval-actions">
          <button
            className="btn-primary-sm"
            onClick={() => onApprove(editing && changed ? cmd : undefined)}
          >
            <ArrowRightIcon size={15} /> {editing && changed ? 'Approve edited' : 'Approve & run'}
          </button>
          {editing ? (
            <button
              className="btn-ghost-sm"
              onClick={() => {
                setEditing(false)
                setCmd(original)
              }}
            >
              Cancel edit
            </button>
          ) : (
            <button className="btn-ghost-sm" onClick={() => setEditing(true)}>
              <PencilIcon size={14} /> Edit
            </button>
          )}
          <button className="btn-ghost-sm" onClick={() => setDenying(true)}>
            Deny
          </button>
        </div>
      )}
    </div>
  )
}

// A pending control item left over on a run that is no longer live. It shows
// what the agent asked for but offers no actions — nothing is waiting on a
// decision anymore (SENT-31).
function StaleControlCard({ item }: { item: ControlItem }) {
  return (
    <div className="approval-block stale">
      <div className="approval-label">
        {item.type === 'approval'
          ? `Command not run${item.description ? ` — ${item.description}` : ''}:`
          : item.question}
      </div>
      {item.type === 'approval' && item.command && <TermCard command={item.command} />}
      <p className="foot-note">Not answered — run ended.</p>
    </div>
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
export function AutoTextarea({
  value,
  onChange,
  onEnter,
  placeholder,
  disabled,
}: {
  value: string
  onChange: (v: string) => void
  onEnter: () => void
  placeholder?: string
  disabled?: boolean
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
      disabled={disabled}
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
