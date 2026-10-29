import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, ApiError } from '../api/client'
import type { Settings } from '../api/types'
import {
  ArrowLeftIcon,
  ClockIcon,
  ProvidersIcon,
  ShieldIcon,
  SlidersIcon,
} from '../components/icons'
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

type Section = 'providers' | 'behavior' | 'safety' | 'appearance'
type Tab = 'agentic' | 'legacy'

const SECTIONS: { id: Section; label: string; icon: typeof ProvidersIcon }[] = [
  { id: 'providers', label: 'Providers', icon: ProvidersIcon },
  { id: 'behavior', label: 'Agent behavior', icon: ClockIcon },
  { id: 'safety', label: 'Safety & scope', icon: ShieldIcon },
  { id: 'appearance', label: 'Appearance', icon: SlidersIcon },
]

const LOGIN_CMD: Record<string, string> = {
  claude: 'claude setup-token',
  codex: 'codex login',
}

export function SettingsScreen() {
  const [section, setSection] = useState<Section>('providers')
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
      <header className="ne-header">
        <Link to="/" className="ne-back">
          <ArrowLeftIcon size={16} /> Back
        </Link>
        <div className="ne-logo">
          <span className="logo-mark">&gt;_</span>
          <span className="logo-name">PwnPilot</span>
        </div>
        <h1 className="settings-title">Settings</h1>
      </header>

      <div className="settings-split">
        <nav className="settings-nav" aria-label="Settings sections">
          {SECTIONS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={`settings-nav-item${section === id ? ' on' : ''}`}
              aria-current={section === id ? 'page' : undefined}
              onClick={() => setSection(id)}
            >
              <Icon size={16} />
              {label}
            </button>
          ))}
        </nav>

        <div className="settings-content">
          {section === 'providers' && (
            <ProvidersSection
              settings={settings}
              tab={tab}
              setTab={setTab}
              keys={keys}
              setKeys={setKeys}
              reasoning={reasoning}
              setReasoning={setReasoning}
              parsing={parsing}
              setParsing={setParsing}
              saving={saving}
              save={save}
              copy={copy}
              msg={msg}
              err={err}
            />
          )}
          {section === 'behavior' && (
            <ComingSoon
              title="Agent behavior"
              note="Model, effort, turn and decision budgets will live here (PP-D16)."
            />
          )}
          {section === 'safety' && (
            <ComingSoon
              title="Safety & scope"
              note="Out-of-scope rules and the command-gating editor will live here (PP-D17)."
            />
          )}
          {section === 'appearance' && (
            <ComingSoon
              title="Appearance"
              note="Theme and display preferences will live here (PP-D18)."
            />
          )}
        </div>
      </div>
    </div>
  )
}

function ComingSoon({ title, note }: { title: string; note: string }) {
  return (
    <div className="settings-section-head">
      <h2>{title}</h2>
      <p className="muted">Coming soon. {note}</p>
    </div>
  )
}

type ProvidersSectionProps = {
  settings: Settings | null
  tab: Tab
  setTab: (t: Tab) => void
  keys: Record<string, string>
  setKeys: (fn: (k: Record<string, string>) => Record<string, string>) => void
  reasoning: string
  setReasoning: (v: string) => void
  parsing: string
  setParsing: (v: string) => void
  saving: boolean
  save: () => void
  copy: (text: string) => void
  msg: string | null
  err: string | null
}

function ProvidersSection({
  settings,
  tab,
  setTab,
  keys,
  setKeys,
  reasoning,
  setReasoning,
  parsing,
  setParsing,
  saving,
  save,
  copy,
  msg,
  err,
}: ProvidersSectionProps) {
  return (
    <>
      <div className="settings-section-head">
        <h2>Model providers</h2>
        <p className="muted">
          PentestGPT has two runtimes, each connecting to AI providers differently. Choose the
          one you run, then configure its backend.
        </p>
      </div>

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
    </>
  )
}
