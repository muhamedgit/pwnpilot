import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { api } from '../api/client'
import type { ChatThreadSummary, RunSummary, VpnStatus } from '../api/types'
import { GearIcon, MessageIcon, PencilIcon, PlusIcon, SearchIcon, TrashIcon } from './icons'

function statusColor(s: string): string {
  if (s === 'running') return 'var(--accent)'
  if (s === 'failed') return 'var(--danger)'
  if (s === 'stale' || s === 'paused') return 'var(--warn)'
  return 'var(--dimmed)'
}

function statusLine(r: RunSummary): string {
  const target = r.target ? ` · ${r.target}` : ''
  return `${r.status}${target}`
}

function runLabel(r: RunSummary): string {
  return r.name || r.goal || r.target || r.run_id
}

export function Sidebar() {
  const [runs, setRuns] = useState<RunSummary[]>([])
  const [chats, setChats] = useState<ChatThreadSummary[]>([])
  const [vpn, setVpn] = useState<VpnStatus | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [editText, setEditText] = useState('')
  // guards against the Enter→blur double-commit and makes Escape a true cancel
  const committed = useRef(false)
  const loc = useLocation()

  useEffect(() => {
    let live = true
    const load = () => {
      api
        .runs()
        .then((r) => live && setRuns(r))
        .catch((e) => live && setErr(String(e.message || e)))
      api
        .chats()
        .then((c) => live && setChats(c))
        .catch(() => {})
      api
        .vpnStatus()
        .then((v) => live && setVpn(v))
        .catch(() => {})
    }
    load()
    const t = setInterval(load, 5000)
    return () => {
      live = false
      clearInterval(t)
    }
  }, [])

  const q = query.trim().toLowerCase()
  const filteredRuns = useMemo(
    () => (!q ? runs : runs.filter((r) => runLabel(r).toLowerCase().includes(q))),
    [runs, q],
  )
  const filteredChats = useMemo(
    () => (!q ? chats : chats.filter((c) => (c.title || '').toLowerCase().includes(q))),
    [chats, q],
  )

  const active = filteredRuns.filter((r) => r.status === 'running')
  const earlier = filteredRuns.filter((r) => r.status !== 'running')

  function startEdit(id: string, title: string) {
    committed.current = false
    setEditing(id)
    setEditText(title)
  }

  function cancelEdit() {
    committed.current = true // blur that follows must not save
    setEditing(null)
  }

  async function commitRename(id: string) {
    if (committed.current) return // Enter already handled it (ignore the blur)
    committed.current = true
    const title = editText.trim()
    setEditing(null)
    if (!title) return
    setChats((cur) => cur.map((c) => (c.id === id ? { ...c, title } : c)))
    try {
      await api.renameChat(id, title)
    } catch {
      api.chats().then(setChats).catch(() => {})
    }
  }

  async function remove(id: string) {
    if (!window.confirm('Delete this chat?')) return
    const prev = chats
    setChats((cur) => cur.filter((c) => c.id !== id))
    try {
      await api.deleteChat(id)
    } catch {
      setChats(prev)
    }
  }

  const runSection = (title: string, list: RunSummary[]) =>
    list.length > 0 && (
      <div key={title}>
        <div className="sb-section-title">{title}</div>
        {list.map((r) => {
          const to = `/runs/${r.run_id}`
          const on = loc.pathname.startsWith(to)
          return (
            <Link key={r.run_id} to={to} className={`sb-run${on ? ' on' : ''}`}>
              <span className="sb-run-name">{runLabel(r)}</span>
              <span className="sb-run-status">
                <span className="sb-dot" style={{ background: statusColor(r.status) }} />
                {statusLine(r)}
              </span>
            </Link>
          )
        })}
      </div>
    )

  return (
    <aside className="sidebar">
      <div className="sb-logobar">
        <span className="sb-mark">&gt;_</span>
        <span className="sb-wordmark">PwnPilot</span>
        <span className="sb-ver">v1.0</span>
      </div>

      <Link to="/new" className="sb-new">
        <PlusIcon size={16} />
        New engagement
      </Link>
      <Link to="/chat/new" className="sb-new ghost">
        <MessageIcon size={15} />
        New chat
      </Link>

      <label className="sb-search">
        <SearchIcon size={15} />
        <span className="sr-only">Search sessions</span>
        <input
          type="search"
          placeholder="Search sessions & chats"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>

      <div className="sb-scroll">
        {err && <div className="sb-err">{err}</div>}
        {runs.length === 0 && chats.length === 0 && !err && (
          <div className="sb-empty">No sessions or chats yet.</div>
        )}
        {q && filteredRuns.length === 0 && filteredChats.length === 0 && (
          <div className="sb-empty">Nothing matches “{query}”.</div>
        )}
        {runSection('Active', active)}
        {runSection('Earlier', earlier)}

        {filteredChats.length > 0 && (
          <div>
            <div className="sb-section-title">Chats</div>
            {filteredChats.map((c) => {
              const to = `/chat/${c.id}`
              const on = loc.pathname === to
              if (editing === c.id) {
                return (
                  <div key={c.id} className="sb-run sb-chat-edit">
                    <input
                      autoFocus
                      className="sb-rename-input"
                      value={editText}
                      onChange={(e) => setEditText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          commitRename(c.id)
                        }
                        if (e.key === 'Escape') {
                          e.preventDefault()
                          cancelEdit()
                        }
                      }}
                      onBlur={() => commitRename(c.id)}
                    />
                  </div>
                )
              }
              return (
                <div key={c.id} className={`sb-run sb-chat${on ? ' on' : ''}`}>
                  <Link to={to} className="sb-chat-link">
                    <span className="sb-run-name">{c.title || 'New chat'}</span>
                    <span className="sb-run-status">
                      {c.backend || 'chat'}
                      {c.model ? ` · ${c.model}` : ''} · {c.messages} msg
                    </span>
                  </Link>
                  <span className="sb-chat-actions">
                    <button
                      type="button"
                      aria-label="Rename chat"
                      onClick={() => startEdit(c.id, c.title || '')}
                    >
                      <PencilIcon size={13} />
                    </button>
                    <button type="button" aria-label="Delete chat" onClick={() => remove(c.id)}>
                      <TrashIcon size={13} />
                    </button>
                  </span>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {vpn?.connected && (
        <Link
          to="/settings"
          className="sb-vpn"
          title={`VPN connected${vpn.config ? ` · ${vpn.config}` : ''}`}
        >
          <span className="sb-dot" style={{ background: 'var(--accent)' }} />
          <span className="sb-vpn-label">VPN</span>
          {vpn.tun_ip && <span className="sb-vpn-ip">{vpn.tun_ip}</span>}
        </Link>
      )}

      <Link to="/settings" className={`sb-foot${loc.pathname === '/settings' ? ' on' : ''}`}>
        <span className="sb-avatar">O</span>
        <span className="sb-user-info">
          <span className="sb-user-name">Operator</span>
          <span className="sb-user-sub">Settings &amp; providers</span>
        </span>
        <GearIcon size={16} />
      </Link>
    </aside>
  )
}
