import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { api } from '../api/client'
import type { RunSummary } from '../api/types'
import { GearIcon, PlusIcon, SearchIcon } from './icons'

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
  const [err, setErr] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const loc = useLocation()

  useEffect(() => {
    let live = true
    const load = () =>
      api
        .runs()
        .then((r) => live && setRuns(r))
        .catch((e) => live && setErr(String(e.message || e)))
    load()
    const t = setInterval(load, 5000)
    return () => {
      live = false
      clearInterval(t)
    }
  }, [])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return runs
    return runs.filter((r) => runLabel(r).toLowerCase().includes(q))
  }, [runs, query])

  const active = filtered.filter((r) => r.status === 'running')
  const earlier = filtered.filter((r) => r.status !== 'running')

  const section = (title: string, list: RunSummary[]) =>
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

      <label className="sb-search">
        <SearchIcon size={15} />
        <span className="sr-only">Search sessions</span>
        <input
          type="search"
          placeholder="Search sessions"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>

      <div className="sb-scroll">
        {err && <div className="sb-err">{err}</div>}
        {runs.length === 0 && !err && <div className="sb-empty">No runs yet.</div>}
        {runs.length > 0 && filtered.length === 0 && (
          <div className="sb-empty">No sessions match “{query}”.</div>
        )}
        {section('Active', active)}
        {section('Earlier', earlier)}
      </div>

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
