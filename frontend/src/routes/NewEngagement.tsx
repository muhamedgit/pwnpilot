import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, ApiError } from '../api/client'
import type { Backend, ControlLevel } from '../api/types'
import './screens.css'

type Mode = 'agent' | 'legacy'

export function NewEngagement() {
  const nav = useNavigate()
  const [name, setName] = useState('')
  const [target, setTarget] = useState('')
  const [outOfScope, setOutOfScope] = useState('')
  const [mode, setMode] = useState<Mode>('agent')
  const [backend, setBackend] = useState<Backend>('claude')
  const [control, setControl] = useState<ControlLevel>('approval')
  const [authorized, setAuthorized] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const canStart = authorized && target.trim().length > 0 && !busy

  async function start() {
    if (!canStart) return
    if (mode === 'legacy') {
      // Legacy mode is a conversational chat, not an agent run.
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
    <div className="screen screen-pad">
      <div className="form-wrap">
        <h1>New engagement</h1>

        <div className="field">
          <label htmlFor="ne-name">Engagement name</label>
          <input
            id="ne-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="HTB — Lab box"
          />
        </div>

        <div className="field">
          <label htmlFor="ne-target">Target host / URL</label>
          <input
            id="ne-target"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder="10.10.10.10 or https://app.example.test"
          />
        </div>

        <div className="field">
          <label htmlFor="ne-oos">Out of scope</label>
          <textarea
            id="ne-oos"
            value={outOfScope}
            onChange={(e) => setOutOfScope(e.target.value)}
            placeholder="Hosts, paths, or actions that must NOT be touched"
          />
        </div>

        <div className="field">
          <label>Operating mode</label>
          <div className="seg" role="radiogroup" aria-label="Operating mode">
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'agent'}
              className={mode === 'agent' ? 'on' : ''}
              onClick={() => setMode('agent')}
            >
              Agent
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'legacy'}
              className={mode === 'legacy' ? 'on' : ''}
              onClick={() => setMode('legacy')}
            >
              Legacy chat
            </button>
          </div>
        </div>

        {mode === 'agent' && (
          <div className="field">
            <label>Provider</label>
            <div className="provider-cards">
              {(['claude', 'codex'] as Backend[]).map((b) => (
                <div
                  key={b}
                  className={`provider-card${backend === b ? ' on' : ''}`}
                  onClick={() => setBackend(b)}
                >
                  <strong>{b === 'claude' ? 'Claude Code' : 'Codex'}</strong>
                  <div className="foot-note">{b} backend</div>
                </div>
              ))}
            </div>
            <a className="btn-link" href="/settings" onClick={(e) => { e.preventDefault(); nav('/settings') }}>
              Manage providers →
            </a>
          </div>
        )}

        {mode === 'agent' && (
          <details className="advanced">
            <summary>Advanced</summary>
            <div className="field">
              <label htmlFor="ne-control">Control level</label>
              <select
                id="ne-control"
                value={control}
                onChange={(e) => setControl(e.target.value as ControlLevel)}
              >
                <option value="approval">Approval — operator approves every command</option>
                <option value="ask">Ask — agent asks for decisions</option>
                <option value="none">Autonomous — agent runs itself</option>
              </select>
            </div>
          </details>
        )}

        <label className="auth-row">
          <input
            type="checkbox"
            checked={authorized}
            onChange={(e) => setAuthorized(e.target.checked)}
          />
          <span>
            I confirm I am <strong>authorized</strong> to test this target and accept the{' '}
            terms in the engagement disclaimer.
          </span>
        </label>

        {err && <div className="error-banner">{err}</div>}

        <div className="row">
          <button className="primary" disabled={!canStart} onClick={start}>
            {busy ? 'Starting…' : mode === 'agent' ? 'Start engagement' : 'Open chat'}
          </button>
          <span className="foot-note">
            Authorized use only. Services bound to 127.0.0.1.
          </span>
        </div>
      </div>
    </div>
  )
}
