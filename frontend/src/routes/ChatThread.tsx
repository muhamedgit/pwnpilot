import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api, ApiError, streamChat } from '../api/client'
import type { AuthStatus, ChatBackend, ChatMsg, LocalModel, LocalStatus } from '../api/types'
import { Markdown } from '../components/Markdown'
import { ArrowUpIcon, GlobeIcon } from '../components/icons'
import { AutoTextarea } from './ChatScreen'
import './screens.css'

const CLAUDE_MODELS = ['opus', 'sonnet', 'haiku']
const CODEX_MODELS = ['gpt-5-codex', 'o4-mini']
const BACKEND_LABEL: Record<ChatBackend, string> = {
  claude: 'Claude',
  codex: 'Codex',
  local: 'Local',
}

export function ChatThreadScreen() {
  const { id } = useParams()
  const nav = useNavigate()
  // A thread id created lazily on the first send while still on /chat/new.
  const createdId = useRef<string | null>(null)

  const [messages, setMessages] = useState<ChatMsg[]>([])
  const [title, setTitle] = useState('New chat')
  const [backend, setBackend] = useState<ChatBackend>('claude')
  const [model, setModel] = useState('')
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [localStatus, setLocalStatus] = useState<LocalStatus | null>(null)
  const [cliAuth, setCliAuth] = useState<AuthStatus | null>(null)
  const [localModels, setLocalModels] = useState<LocalModel[]>([])
  const [lastSend, setLastSend] = useState<string | null>(null)
  const transcriptRef = useRef<HTMLDivElement>(null)

  // Local backend availability (for the picker).
  useEffect(() => {
    api.localStatus().then(setLocalStatus).catch(() => setLocalStatus(null))
  }, [])
  useEffect(() => {
    let alive = true
    const check = () => api.settings().then((s) => { if (alive) setCliAuth(s.auth) }).catch(() => {
      if (alive) setCliAuth(null)
    })
    check()
    const timer = window.setInterval(check, 15_000)
    return () => { alive = false; window.clearInterval(timer) }
  }, [])
  useEffect(() => {
    if (backend === 'local' && localStatus?.running) {
      api.localModels().then(setLocalModels).catch(() => setLocalModels([]))
    }
  }, [backend, localStatus])

  // On a fresh chat (/chat/new) seed the picker from the configured default
  // backend — but DON'T persist a thread yet. Visiting New chat must not leave
  // an empty thread in the sidebar; the thread is created on the first send
  // (see `send`). (SENT-38)
  useEffect(() => {
    if (id) return
    api
      .getConfig()
      .then((cfg) => {
        const be = cfg?.backend as ChatBackend | undefined
        if (be) setBackend(be)
        if (be === 'local' && cfg?.local_model) setModel(cfg.local_model)
      })
      .catch(() => {})
  }, [id])

  // Load an existing thread.
  const load = useCallback(() => {
    if (!id) return
    api
      .chat(id)
      .then((t) => {
        setMessages(t.messages)
        setTitle(t.title)
        if (t.backend) setBackend(t.backend)
        if (t.model) setModel(t.model)
      })
      .catch((e) => setErr(e instanceof ApiError ? e.message : String(e)))
  }, [id])
  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    const el = transcriptRef.current
    el?.scrollTo?.({ top: el.scrollHeight })
  }, [messages, busy])

  const localReady = !!localStatus?.running
  const cliReady = backend === 'local' ? localReady : cliAuth?.[backend] === true
  const modelOptions =
    backend === 'local'
      ? localModels.map((m) => m.name)
      : backend === 'codex'
        ? CODEX_MODELS
        : CLAUDE_MODELS

  const send = useCallback(
    async (text: string) => {
      if (!text.trim() || busy) return
      if (backend === 'local' ? !localReady : cliAuth?.[backend] !== true) return
      setErr(null)
      setLastSend(text)

      // Lazily create the thread on the first message so merely opening New chat
      // never persists an empty thread. (SENT-38)
      let tid = id ?? createdId.current
      const createdNow = !tid
      if (!tid) {
        try {
          const t = await api.createChat({ backend, model: model || undefined })
          tid = t.id
          createdId.current = t.id
        } catch (e) {
          setErr(e instanceof ApiError ? e.message : String(e))
          return
        }
      }

      const base = messages // snapshot so a failure (and Retry) can't duplicate turns
      const next: ChatMsg[] = [...base, { role: 'user', content: text }]
      setMessages([...next, { role: 'assistant', content: '' }])
      setInput('')
      setBusy(true)
      try {
        await streamChat(next, { backend, model: model || undefined, threadId: tid }, (chunk) => {
          setMessages((cur) => {
            const copy = [...cur]
            const last = copy[copy.length - 1]
            copy[copy.length - 1] = { ...last, content: last.content + chunk }
            return copy
          })
        })
        // First message on a brand-new thread: adopt its id in the URL so the
        // sidebar and reloads find it. The remount reloads it from the server.
        if (!id && createdId.current) nav(`/chat/${createdId.current}`, { replace: true })
      } catch (e) {
        setErr(e instanceof ApiError ? e.message : String(e))
        // revert to the pre-send history so Retry re-adds the user turn exactly once
        setMessages(base)
        // Don't leave an empty thread behind if the very first send failed.
        if (createdNow && createdId.current) {
          const orphan = createdId.current
          createdId.current = null
          api.deleteChat(orphan).catch(() => {})
        }
      } finally {
        setBusy(false)
      }
    },
    [id, busy, messages, backend, model, localReady, cliAuth, nav],
  )

  return (
    <div className="chat">
      <header className="chat-top">
        <div className="chat-top-info">
          <div className="chat-top-title">
            {title}
            <span className="badge">chat</span>
          </div>
          <div className="chat-top-sub">conversational · authorized use only</div>
        </div>
        <div className="chat-top-actions">
          <label className="chat-picker">
            <span className="sr-only">Backend</span>
            <select
              value={backend}
              onChange={(e) => {
                setBackend(e.target.value as ChatBackend)
                setModel('')
              }}
            >
              <option value="claude">Claude</option>
              <option value="codex">Codex</option>
              <option value="local" disabled={!localReady}>
                Local{localReady ? '' : ' (offline)'}
              </option>
            </select>
          </label>
          <label className="chat-picker">
            <span className="sr-only">Model</span>
            <select value={model} onChange={(e) => setModel(e.target.value)}>
              <option value="">
                {backend === 'local' && modelOptions.length === 0 ? 'no models' : 'default'}
              </option>
              {modelOptions.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
          <span className="model-chip">
            <GlobeIcon size={14} /> {BACKEND_LABEL[backend]}
            {model ? ` · ${model}` : ''}
          </span>
        </div>
      </header>

      <div className="chat-body">
        <div className="transcript" ref={transcriptRef}>
          {err && (
            <div className="error-banner">
              {err}
              {lastSend && (
                <button className="btn-ghost-sm retry" type="button" onClick={() => send(lastSend)}>
                  Retry
                </button>
              )}
            </div>
          )}
          {backend === 'local' && !localReady && (
            <div className="rule-hint rule-hint-deny">
              Local backend is offline. <Link to="/settings">Set it up in Settings →</Link>
            </div>
          )}
          {backend !== 'local' && cliAuth && !cliAuth[backend] && (
            <div className="rule-hint rule-hint-deny">
              {BACKEND_LABEL[backend]} is not ready: its Linux CLI must be installed and logged in.
              {' '}Open <Link to="/settings">Settings → Providers</Link> to check authentication.
            </div>
          )}
          {backend !== 'local' && cliAuth === null && (
            <div className="rule-hint rule-hint-deny">
              Could not verify {BACKEND_LABEL[backend]} readiness. Check that the backend is running.
            </div>
          )}
          {messages.length === 0 && !err && (
            <p className="muted">Ask PwnPilot anything — authorized testing only.</p>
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
                  {m.content ? (
                    <Markdown text={m.content} />
                  ) : (
                    <p className="muted thinking">…</p>
                  )}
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
              placeholder="Reply, or ask the model anything…"
              value={input}
              onChange={setInput}
              onEnter={() => send(input)}
            />
          </label>
          <div className="composer-right">
            <button
              aria-label="Send"
              className="composer-send-btn"
              type="button"
              onClick={() => send(input)}
              disabled={busy || !input.trim() || !cliReady}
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
