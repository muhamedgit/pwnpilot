import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { api } from '../api/client'
import type { RunSummary } from '../api/types'

function statusColor(s: string): string {
  if (s === 'running') return 'var(--ok)'
  if (s === 'failed') return 'var(--danger)'
  if (s === 'stale') return 'var(--warn)'
  return 'var(--muted)'
}

function runLabel(r: RunSummary): string {
  return r.name || r.goal || r.target || r.run_id
}

export function Sidebar() {
  const [runs, setRuns] = useState<RunSummary[]>([])
  const [err, setErr] = useState<string | null>(null)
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

  const active = runs.filter((r) => r.status === 'running')
  const earlier = runs.filter((r) => r.status !== 'running')

  const section = (title: string, list: RunSummary[]) =>
    list.length > 0 && (
      <div className="sb-section" key={title}>
        <div className="sb-section-title">{title}</div>
        {list.map((r) => {
          const to = `/runs/${r.run_id}`
          const on = loc.pathname.startsWith(to)
          return (
            <Link key={r.run_id} to={to} className={`sb-run${on ? ' on' : ''}`}>
              <span className="dot" style={{ background: statusColor(r.status) }} />
              <span className="sb-run-label">{runLabel(r)}</span>
            </Link>
          )
        })}
      </div>
    )

  return (
    <aside className="sidebar">
      <div className="sb-brand">
        <span className="sb-logo">◆</span> PwnPilot
      </div>
      <Link to="/new" className="sb-new">
        + New engagement
      </Link>
      <div className="sb-scroll">
        {err && <div className="sb-err">{err}</div>}
        {runs.length === 0 && !err && <div className="sb-empty">No runs yet.</div>}
        {section('Active', active)}
        {section('Earlier', earlier)}
      </div>
      <Link to="/settings" className={`sb-foot${loc.pathname === '/settings' ? ' on' : ''}`}>
        ⚙ Settings
      </Link>
    </aside>
  )
}
