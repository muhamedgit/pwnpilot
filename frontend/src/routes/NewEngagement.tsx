import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, ApiError } from '../api/client'
import type { Backend, ControlLevel } from '../api/types'
import { ArrowLeftIcon, ArrowRightIcon, PlusIcon, WarningIcon } from '../components/icons'
import './screens.css'

type Mode = 'agent' | 'legacy'

const PROVIDERS: { id: Backend; name: string; sub: string }[] = [
  { id: 'claude', name: 'Claude Code', sub: 'claude CLI · agentic' },
  { id: 'codex', name: 'Codex', sub: 'codex CLI · agentic' },
]

export function NewEngagement() {
  const nav = useNavigate()
  const [name, setName] = useState('')
  const [target, setTarget] = useState('')
  const [outOfScope, setOutOfScope] = useState('')
  const [mode, setMode] = useState<Mode>('agent')
  // Launch-shaping defaults; seeded from saved config on mount (PP-D19), with
  // these hardcoded values as the fallback if the config fetch fails.
  const [backend, setBackend] = useState<Backend>('claude')
  const [control, setControl] = useState<ControlLevel>('approval')
  const [model, setModel] = useState('opus')
  // Non-visible global agent-behavior defaults (no form controls) — seeded from
  // config, applied to the launch (PP-D16/PP-D17).
  const [effort, setEffort] = useState('high')
  const [executorMaxTurns, setExecutorMaxTurns] = useState(20)
  const [maxDecisions, setMaxDecisions] = useState(120)
  const [authorized, setAuthorized] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    api
      .getConfig()
      .then((cfg) => {
        if (!live) return
        setControl(cfg.control)
        setBackend(cfg.backend)
        setModel(cfg.model)
        setEffort(cfg.effort)
        setExecutorMaxTurns(cfg.executor_max_turns)
        setMaxDecisions(cfg.max_decisions)
        setOutOfScope(cfg.out_of_scope)
      })
      .catch(() => {
        // Keep the hardcoded defaults when config is unavailable.
      })
    return () => {
      live = false
    }
  }, [])

  const canStart = authorized && target.trim().length > 0 && !busy

  async function start() {
    if (!canStart) return
    if (mode === 'legacy') {
      nav('/?mode=legacy')
      return
    }
    setBusy(true)
    setErr(null)
    try {
      const res = await api.launch({
        name: name.trim() || undefined,
        target: target.trim(),
        goal: name.trim() || `Engagement against ${target.trim()}`,
        out_of_scope: outOfScope.trim() || undefined,
        backend,
        model,
        effort,
        executor_max_turns: executorMaxTurns,
        max_decisions: maxDecisions,
        control,
        authorized,
      })
      nav(`/runs/${res.run_id}`)
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : String(e))
      setBusy(false)
    }
  }

  return (
    <div className="ne-page">
      <header className="ne-header">
        <Link to="/" className="ne-back">
          <ArrowLeftIcon size={16} /> Back
        </Link>
        <div className="ne-logo">
          <span className="logo-mark">&gt;_</span>
          <span className="logo-name">PwnPilot</span>
        </div>
      </header>

      <div className="ne-scroll">
        <div className="ne-form">
          <div className="ne-intro">
            <h1>New engagement</h1>
            <p>
              Define the target, scope, and how the agent should operate. In approval mode the
              agent pauses before every command so you stay in control.
            </p>
          </div>

          <div className="auth-banner">
            <WarningIcon size={18} />
            <p>
              Only test systems you own or have explicit written authorization to assess. The agent
              will pause before any intrusive action.
            </p>
          </div>

          <section className="form-section">
            <h2>Target &amp; scope</h2>
            <div className="ne-field">
              <label htmlFor="ne-name">Engagement name</label>
              <input
                id="ne-name"
                className="ne-input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="HTB — Lab box"
              />
            </div>
            <div className="ne-field">
              <label htmlFor="ne-target">Target host / URL</label>
              <input
                id="ne-target"
                className="ne-input mono"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                placeholder="10.10.10.10 or https://app.example.test"
              />
            </div>
            <div className="ne-field">
              <label htmlFor="ne-oos">Out of scope</label>
              <textarea
                id="ne-oos"
                className="ne-input mono"
                value={outOfScope}
                onChange={(e) => setOutOfScope(e.target.value)}
                placeholder="Hosts, paths, or actions that must NOT be touched"
              />
            </div>
          </section>

          <section className="form-section">
            <h2>Operating mode</h2>
            <div className="mode-cards" role="radiogroup" aria-label="Operating mode">
              <label className={`mode-card ${mode === 'agent' ? 'on' : ''}`}>
                <input
                  type="radio"
                  name="mode"
                  checked={mode === 'agent'}
                  onChange={() => setMode('agent')}
                />
                <span className="mode-card-body">
                  <span className="mode-card-title">
                    Agent mode <span className="mode-rec">RECOMMENDED</span>
                  </span>
                  <span className="mode-card-desc">
                    The agent plans and runs the engagement, pausing for approval per your control
                    level.
                  </span>
                </span>
              </label>
              <label className={`mode-card ${mode === 'legacy' ? 'on' : ''}`}>
                <input
                  type="radio"
                  name="mode"
                  checked={mode === 'legacy'}
                  onChange={() => setMode('legacy')}
                />
                <span className="mode-card-body">
                  <span className="mode-card-title">Legacy chat</span>
                  <span className="mode-card-desc">
                    A conversational assistant with no autonomous execution — you drive every step.
                  </span>
                </span>
              </label>
            </div>
          </section>

          {mode === 'agent' && (
            <section className="form-section">
              <h2>Provider</h2>
              <div className="provider-grid">
                {PROVIDERS.map((p) => (
                  <label key={p.id} className={`provider-card ${backend === p.id ? 'on' : ''}`}>
                    <input
                      type="radio"
                      name="prov"
                      checked={backend === p.id}
                      onChange={() => setBackend(p.id)}
                    />
                    <span className="prov-text">
                      <span className="prov-name">{p.name}</span>
                      <span className="prov-sub">{p.sub}</span>
                    </span>
                  </label>
                ))}
                <Link to="/settings" className="provider-card add-prov">
                  <PlusIcon size={16} /> Manage providers
                </Link>
              </div>
            </section>
          )}

          {err && <div className="error-banner">{err}</div>}

          <div className="ne-actions">
            <label className="auth-check">
              <input
                type="checkbox"
                checked={authorized}
                onChange={(e) => setAuthorized(e.target.checked)}
              />
              I confirm I am authorized to test this target
            </label>
            <button className="ne-cancel" type="button" onClick={() => nav('/')}>
              Cancel
            </button>
            <button className="ne-start" disabled={!canStart} onClick={start}>
              {busy ? 'Starting…' : mode === 'agent' ? 'Start engagement' : 'Open chat'}
              <ArrowRightIcon size={16} />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
