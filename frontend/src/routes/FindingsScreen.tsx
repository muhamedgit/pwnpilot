import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, ApiError } from '../api/client'
import type { Finding, FindingStatus, Severity } from '../api/types'
import './screens.css'

const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low']
const SEV_RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 }
type Filter = 'all' | 'open' | 'confirmed'

export function FindingsScreen() {
  const { id = '' } = useParams()
  const [findings, setFindings] = useState<Finding[]>([])
  const [filter, setFilter] = useState<Filter>('all')
  const [expanded, setExpanded] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const load = useCallback(() => {
    api
      .findings(id)
      .then(setFindings)
      .catch((e) => setErr(e instanceof ApiError ? e.message : String(e)))
  }, [id])

  useEffect(() => {
    if (id) load()
  }, [id, load])

  const counts = useMemo(() => {
    const c: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0 }
    for (const f of findings) if (f.severity in c) c[f.severity]++
    return c
  }, [findings])

  const visible = useMemo(() => {
    const byFilter = findings.filter((f) => {
      if (filter === 'open') return f.status === 'open'
      if (filter === 'confirmed') return f.status === 'confirmed'
      return true
    })
    return [...byFilter].sort((a, b) => SEV_RANK[a.severity] - SEV_RANK[b.severity])
  }, [findings, filter])

  async function setStatus(fid: string, status: FindingStatus) {
    try {
      const updated = await api.updateFinding(id, fid, { status })
      setFindings((cur) => cur.map((f) => (f.id === fid ? updated : f)))
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : String(e))
    }
  }

  return (
    <div className="screen screen-pad">
      <div className="row">
        <h1>Findings</h1>
        <span className="spacer" />
        <a className="badge accent" href={api.reportUrl(id)} download>
          Export report
        </a>
      </div>
      <Link className="btn-link" to={`/runs/${id}`}>
        ← Back to session
      </Link>

      {err && <div className="error-banner">{err}</div>}

      <div className="sev-cards">
        {SEVERITIES.map((s) => (
          <div key={s} className={`sev-card ${s}`}>
            <div className="n">{counts[s]}</div>
            <div className="l">{s}</div>
          </div>
        ))}
      </div>

      <div className="filter-bar">
        {(['all', 'open', 'confirmed'] as Filter[]).map((f) => (
          <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
            {f[0].toUpperCase() + f.slice(1)}
          </button>
        ))}
        <span className="spacer" />
        <span className="foot-note">{visible.length} shown</span>
      </div>

      {visible.length === 0 && <p className="muted">No findings match this filter.</p>}

      {visible.map((f) => (
        <div key={f.id} className="finding">
          <div
            className="finding-head"
            onClick={() => setExpanded(expanded === f.id ? null : f.id)}
          >
            <span className={`sev-badge ${f.severity}`}>{f.severity}</span>
            {f.cvss != null && <span className="badge">CVSS {f.cvss}</span>}
            <span className="finding-title">{f.title}</span>
            <span className="spacer" />
            <select
              value={f.status}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setStatus(f.id, e.target.value as FindingStatus)}
            >
              <option value="open">open</option>
              <option value="needs-review">needs-review</option>
              <option value="confirmed">confirmed</option>
            </select>
          </div>
          {expanded === f.id && (
            <div className="finding-body">
              {f.tags?.map((t) => (
                <span key={t} className="tag">
                  {t}
                </span>
              ))}
              {f.description && <p>{f.description}</p>}
              {f.remediation && (
                <p>
                  <strong>Remediation:</strong> {f.remediation}
                </p>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  )
}
