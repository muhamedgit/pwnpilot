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
      setKeys({}) // clear entered secrets; masked values come from the server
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
    <div className="screen screen-pad">
      <h1>Settings</h1>

      <div className="settings-nav">
        {SUBNAV.map((s) => (
          <span key={s} className={`pill${s === 'Providers' ? ' on' : ''}`}>
            {s}
          </span>
        ))}
      </div>

      <div className="seg" role="tablist" aria-label="Provider mode">
        <button
          role="tab"
          aria-selected={tab === 'agentic'}
          className={tab === 'agentic' ? 'on' : ''}
          onClick={() => setTab('agentic')}
        >
          Agentic
        </button>
        <button
          role="tab"
          aria-selected={tab === 'legacy'}
          className={tab === 'legacy' ? 'on' : ''}
          onClick={() => setTab('legacy')}
        >
          Legacy
        </button>
      </div>

      {err && <div className="error-banner">{err}</div>}
      {msg && <p className="foot-note">{msg}</p>}

      {!settings && !err && <p className="muted">Loading…</p>}

      {settings && tab === 'agentic' && (
        <div className="provider-cards" style={{ marginTop: 16 }}>
          {(['claude', 'codex'] as const).map((cli) => {
            const authed = settings.auth[cli]
            return (
              <div key={cli} className="provider-card card">
                <div className="row">
                  <span className={`auth-dot ${authed ? 'on' : 'off'}`} />
                  <strong>{cli === 'claude' ? 'Claude Code' : 'Codex'}</strong>
                </div>
                <div className="foot-note">
                  {authed ? 'Authenticated' : 'Not authenticated'}
                </div>
                {!authed && (
                  <div style={{ marginTop: 10 }}>
                    <span className="foot-note">Log in from a terminal:</span>
                    <div className="copy-cmd">
                      <code>{LOGIN_CMD[cli]}</code>
                      <button onClick={() => copy(LOGIN_CMD[cli])}>Copy</button>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {settings && tab === 'legacy' && (
        <div style={{ marginTop: 16 }}>
          <div className="row" style={{ gap: 20 }}>
            <div className="field" style={{ flex: 1 }}>
              <label htmlFor="set-reasoning">Reasoning model</label>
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
            <div className="field" style={{ flex: 1 }}>
              <label htmlFor="set-parsing">Parsing model</label>
              <select
                id="set-parsing"
                value={parsing}
                onChange={(e) => setParsing(e.target.value)}
              >
                {MODEL_OPTIONS.map((m) => (
                  <option key={m} value={m}>
                    {m || '— default —'}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <h2 style={{ fontSize: 13, textTransform: 'uppercase', color: 'var(--muted)' }}>
            Provider keys
          </h2>
          {PROVIDERS.map((p) => {
            const state = settings.providers[p]
            return (
              <div key={p} className="key-card">
                <label htmlFor={`key-${p}`}>{PROVIDER_LABEL[p]}</label>
                <input
                  id={`key-${p}`}
                  type="password"
                  value={keys[p] ?? ''}
                  placeholder={state?.set ? `saved (${state.masked})` : 'not set'}
                  onChange={(e) => setKeys((k) => ({ ...k, [p]: e.target.value }))}
                />
              </div>
            )
          })}
          <p className="foot-note">
            Leave a field blank to keep the stored key. Keys are masked on reload and never
            returned in plaintext.
          </p>

          <div className="row" style={{ marginTop: 12 }}>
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
  )
}
