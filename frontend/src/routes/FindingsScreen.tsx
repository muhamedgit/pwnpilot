import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, ApiError } from '../api/client'
import type { Finding, FindingStatus, RunDetail, Severity } from '../api/types'
import { ArrowLeftIcon, ChevronDownIcon, DownloadIcon } from '../components/icons'
import { shortId } from '../lib/ids'
import './screens.css'

const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low']
const SEV_RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 }
const NEXT_STATUS: Record<FindingStatus, FindingStatus> = {
  open: 'needs-review',
  'needs-review': 'confirmed',
  confirmed: 'open',
}
type Filter = 'all' | 'open' | 'confirmed'

export function FindingsScreen() {
  const { id = '' } = useParams()
  const [findings, setFindings] = useState<Finding[]>([])
  const [loaded, setLoaded] = useState(false)
  const [detail, setDetail] = useState<RunDetail | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [expanded, setExpanded] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const load = useCallback(() => {
    api
      .findings(id)
      .then(setFindings)
      .catch((e) => setErr(e instanceof ApiError ? e.message : String(e)))
      .finally(() => setLoaded(true))
  }, [id])

  useEffect(() => {
    if (id) load()
  }, [id, load])

  useEffect(() => {
    if (!id) return
    let cancelled = false
    api
      .runDetail(id)
      .then((d) => {
        if (!cancelled) setDetail(d)
      })
      .catch(() => {
        // Non-fatal: the subtitle gracefully falls back to the session id.
      })
    return () => {
      cancelled = true
    }
  }, [id])

  const runName = detail?.name || detail?.goal || detail?.target || null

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

  async function cycleStatus(fid: string, status: FindingStatus) {
    try {
      const updated = await api.updateFinding(id, fid, { status: NEXT_STATUS[status] })
      setFindings((cur) => cur.map((f) => (f.id === fid ? updated : f)))
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : String(e))
    }
  }

  async function remove(fid: string) {
    try {
      await api.deleteFinding(id, fid)
      setFindings((cur) => cur.filter((f) => f.id !== fid))
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : String(e))
    }
  }

  return (
    <div className="findings-page">
      <header className="findings-header">
        <Link to={`/runs/${id}`} className="findings-back">
          <ArrowLeftIcon size={16} /> Session
        </Link>
        <div className="findings-title-block">
          <h1 className="findings-h1">Findings</h1>
          <span className="findings-sub">
            {runName ? `${runName} · ` : ''}session #{shortId(id)}
          </span>
        </div>
        <div className="findings-header-actions">
          <a href={api.reportUrl(id)} download className="export-btn">
            <DownloadIcon size={15} /> Export report
          </a>
        </div>
      </header>

      <div className="findings-scroll">
        {err && <div className="error-banner" style={{ margin: '16px 28px 0' }}>{err}</div>}

        <div className="sev-cards">
          {SEVERITIES.map((s) => (
            <div key={s} className={`sev-card ${s}`}>
              <div className="n">{loaded ? counts[s] : <span className="skel skel-num" />}</div>
              <div className="l">{s}</div>
            </div>
          ))}
        </div>

        <div className="findings-toolbar">
          <div className="filter-chips">
            {(['all', 'open', 'confirmed'] as Filter[]).map((f) => (
              <button
                key={f}
                className={`filter-chip${filter === f ? ' on' : ''}`}
                onClick={() => setFilter(f)}
              >
                {f === 'all'
                  ? `All${loaded ? ` (${findings.length})` : ''}`
                  : f[0].toUpperCase() + f.slice(1)}
              </button>
            ))}
          </div>
          <span className="sorted-label">sorted by severity</span>
        </div>

        {loaded && visible.length === 0 && (
          <p className="muted findings-empty">No findings match this filter.</p>
        )}

        <div className="findings-list">
          {visible.map((f) => {
            const open = expanded === f.id
            return (
              <article className={`finding-card${open ? ' open' : ''}`} key={f.id}>
                <div
                  className="finding-head"
                  onClick={() => setExpanded(open ? null : f.id)}
                >
                  <span className={`sev-badge ${f.severity}`}>{f.severity.toUpperCase()}</span>
                  <div className="finding-meta">
                    <div className="finding-title-row">
                      <h2 className="finding-title">{f.title}</h2>
                      {f.cvss != null && <span className="cvss-label">CVSS {f.cvss}</span>}
                    </div>
                    {f.description && <p className="finding-desc">{f.description}</p>}
                    <div className="finding-tags">
                      {f.tags?.map((t) => (
                        <span key={t} className="tag-chip">
                          {t}
                        </span>
                      ))}
                      <span
                        className={`status-chip ${f.status}`}
                        title="Click to change status"
                        onClick={(e) => {
                          e.stopPropagation()
                          cycleStatus(f.id, f.status)
                        }}
                      >
                        {f.status.replace('-', ' ')}
                      </span>
                    </div>
                  </div>
                  <button
                    aria-label="Expand finding"
                    className="expand-btn"
                    onClick={(e) => {
                      e.stopPropagation()
                      setExpanded(open ? null : f.id)
                    }}
                  >
                    <ChevronDownIcon size={16} />
                  </button>
                </div>
                {open && (
                  <div className="finding-body">
                    {f.remediation && (
                      <>
                        <div className="remediation-label">Recommended remediation</div>
                        <p className="remediation-text">{f.remediation}</p>
                      </>
                    )}
                    <button
                      className="finding-remove"
                      aria-label={`Remove ${f.title}`}
                      onClick={() => remove(f.id)}
                    >
                      Remove finding
                    </button>
                  </div>
                )}
              </article>
            )
          })}
        </div>
      </div>
    </div>
  )
}
