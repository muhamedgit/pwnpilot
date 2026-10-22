import { useEffect, useState } from 'react'
import { api, ApiError } from '../api/client'
import type { Settings } from '../api/types'
import './screens.css'

const PROVIDERS = ['openai', 'anthropic', 'gemini', 'deepseek', 'ollama'] as const
const PROVIDER_LABEL: Record<string, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  gemini: 'Gemini',
  deepseek: 'DeepSeek',
  ollama: 'Ollama host',
}
const MODEL_OPTIONS = ['', 'gpt-4o', 'o3', 'claude-sonnet-4', 'deepseek-reasoner', 'gemini-1.5-pro']
const SUBNAV = ['Providers', 'Agent behavior', 'Safety & scope', 'Appearance']

type Tab = 'agentic' | 'legacy'

const LOGIN_CMD: Record<string, string> = {
  claude: 'claude setup-token',
  codex: 'codex login',
}

export function SettingsScreen() {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [tab, setTab] = useState<Tab>('agentic')
  const [keys, setKeys] = useState<Record<string, string>>({})
  const [reasoning, setReasoning] = useState('')
  const [parsing, setParsing] = useState('')
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    api
      .settings()
      .then((s) => {
        setSettings(s)
        setReasoning(s.reasoning_model ?? '')
        setParsing(s.parsing_model ?? '')
      })
      .catch((e) => setErr(e instanceof ApiError ? e.message : String(e)))
  }, [])

  async function save() {
    setSaving(true)
    setMsg(null)
    setErr(null)
    try {
      const providers: Record<string, string> = {}
      for (const [k, v] of Object.entries(keys)) if (v.trim()) providers[k] = v.trim()
      const updated = await api.saveSettings({
        reasoning_model: reasoning || null,
        parsing_model: parsing || null,
        providers,
      })
      setSettings(updated)
      setKeys({})
      setMsg('Saved to .env')
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  function copy(text: string) {
    navigator.clipboard?.writeText(text).then(
      () => setMsg(`Copied: ${text}`),
      () => setMsg(null),
    )
  }

  return (
    <div className="settings-page">
      <div className="settings-header">
        <h1>Settings</h1>
        <nav className="settings-subnav">
          {SUBNAV.map((s) => (
            <button key={s} type="button" className={`subnav-pill${s === 'Providers' ? ' on' : ''}`}>
              {s}
            </button>
          ))}
        </nav>
      </div>

      <div className="settings-body">
        <div className="seg-ctrl" role="tablist" aria-label="Provider mode">
          <button
            role="tab"
            aria-selected={tab === 'agentic'}
            className={`seg-btn${tab === 'agentic' ? ' on' : ''}`}
            onClick={() => setTab('agentic')}
          >
            Agentic
          </button>
          <button
            role="tab"
            aria-selected={tab === 'legacy'}
            className={`seg-btn${tab === 'legacy' ? ' on' : ''}`}
            onClick={() => setTab('legacy')}
          >
            Legacy
          </button>
        </div>

        {err && <div className="error-banner">{err}</div>}
        {msg && <p className="settings-msg">{msg}</p>}

        {!settings && !err && <p className="muted">Loading…</p>}

        {settings && tab === 'agentic' && (
          <div className="agentic-cards">
            {(['claude', 'codex'] as const).map((cli) => {
              const authed = settings.auth[cli]
              return (
                <div key={cli} className="agentic-card">
                  <div className="agentic-card-head">
                    <span className={`auth-dot ${authed ? 'on' : 'off'}`} />
                    <strong>{cli === 'claude' ? 'Claude Code' : 'Codex'}</strong>
                    <span className="auth-label">{authed ? 'Authenticated' : 'Not authenticated'}</span>
                  </div>
                  {!authed && (
                    <div className="copy-cmd-row">
                      <code className="copy-cmd-text">{LOGIN_CMD[cli]}</code>
                      <button onClick={() => copy(LOGIN_CMD[cli])}>Copy</button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {settings && tab === 'legacy' && (
          <div>
            <div className="model-select-row" style={{ marginBottom: 14 }}>
              <label htmlFor="set-reasoning">Reasoning</label>
              <select
                id="set-reasoning"
                value={reasoning}
                onChange={(e) => setReasoning(e.target.value)}
              >
                {MODEL_OPTIONS.map((m) => (
                  <option key={m} value={m}>
                    {m || '— default —'}
                  </option>
                ))}
              </select>
            </div>
            <div className="model-select-row">
              <label htmlFor="set-parsing">Parsing</label>
              <select id="set-parsing" value={parsing} onChange={(e) => setParsing(e.target.value)}>
                {MODEL_OPTIONS.map((m) => (
                  <option key={m} value={m}>
                    {m || '— default —'}
                  </option>
                ))}
              </select>
            </div>

            <div className="key-section-head">Provider keys</div>
            {PROVIDERS.map((p) => {
              const state = settings.providers[p]
              return (
                <div key={p} className="key-input-row">
                  <label className="key-label" htmlFor={`key-${p}`}>
                    {PROVIDER_LABEL[p]}
                  </label>
                  <input
                    id={`key-${p}`}
                    className="key-input"
                    type="password"
                    value={keys[p] ?? ''}
                    placeholder={state?.set ? `saved (${state.masked})` : 'not set'}
                    onChange={(e) => setKeys((k) => ({ ...k, [p]: e.target.value }))}
                  />
                </div>
              )
            })}
            <p className="foot-note" style={{ marginTop: 10 }}>
              Leave a field blank to keep the stored key. Keys are masked on reload and never
              returned in plaintext.
            </p>

            <div className="settings-actions">
              <button className="primary" onClick={save} disabled={saving}>
                {saving ? 'Saving…' : 'Save .env'}
              </button>
              <button disabled title="Planned — see PP-11">
                Smoke-test providers
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
