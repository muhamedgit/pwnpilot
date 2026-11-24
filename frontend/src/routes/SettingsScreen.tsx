import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, ApiError } from '../api/client'
import type { AppConfig, Backend, ControlLevel, Settings, SmokeTestResult } from '../api/types'
import {
  ArrowLeftIcon,
  CheckSquareIcon,
  ClockIcon,
  GlobeIcon,
  MessageIcon,
  ProvidersIcon,
  RefreshIcon,
  ShieldIcon,
  SlidersIcon,
  TrashIcon,
  ZapIcon,
} from '../components/icons'
import { LocalModelsPanel } from '../components/LocalModels'
import { VpnPanel } from '../components/VpnPanel'
import './screens.css'

const PROVIDERS = ['openai', 'anthropic', 'gemini', 'deepseek', 'ollama'] as const
const PROVIDER_LABEL: Record<string, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  gemini: 'Google Gemini',
  deepseek: 'DeepSeek',
  ollama: 'Ollama · local',
}
const PROVIDER_ENV: Record<string, string> = {
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  gemini: 'GEMINI_API_KEY',
  deepseek: 'DEEPSEEK_API_KEY',
  ollama: 'OLLAMA_HOST',
}
const MODEL_OPTIONS = [
  '',
  'claude-opus-4-8',
  'claude-sonnet-4',
  'gpt-5.5',
  'gpt-4o',
  'o3',
  'gemini-3.1-pro',
  'deepseek-reasoner',
  'ollama:qwen3',
]

// Per-backend agentic model menus (illustrative, bend to real CLIs).
const AGENTIC_MODELS: Record<Backend, string[]> = {
  claude: ['opus', 'sonnet', 'haiku'],
  codex: ['gpt-5.5', 'gpt-5.5-pro', 'gpt-5.3-codex'],
}
const AGENTIC_LABEL: Record<Backend, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
}

const CONTROL_OPTIONS: { v: ControlLevel; label: string }[] = [
  { v: 'approval', label: 'Approval — operator approves every command' },
  { v: 'stealth', label: 'Stealth — autonomous, but pause on IDS-noisy commands' },
  { v: 'ask', label: 'Ask — agent asks for decisions' },
  { v: 'none', label: 'Autonomous — agent runs itself' },
]
const BACKEND_OPTIONS: Backend[] = ['claude', 'codex']
const EFFORT_OPTIONS = ['high', 'medium', 'low']

// --- Appearance prefs (PP-D18): localStorage only, no server, no light theme ---
type Density = 'comfortable' | 'compact'
type MonoSize = 'sm' | 'md' | 'lg'
type AppearancePrefs = { density: Density; monoSize: MonoSize; reduceMotion: boolean }
const DEFAULT_PREFS: AppearancePrefs = { density: 'comfortable', monoSize: 'md', reduceMotion: false }
const PREFS_KEY = 'pwnpilot.appearance'

function loadPrefs(): AppearancePrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY)
    if (raw) return { ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<AppearancePrefs>) }
  } catch {
    /* storage blocked or corrupt — fall back to defaults */
  }
  return DEFAULT_PREFS
}

function savePrefs(p: AppearancePrefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p))
  } catch {
    /* storage blocked — prefs stay in-memory for this session */
  }
}

function applyPrefs(p: AppearancePrefs) {
  try {
    const el = document.documentElement
    el.dataset.density = p.density
    el.dataset.monoSize = p.monoSize
    el.dataset.reduceMotion = p.reduceMotion ? 'on' : 'off'
  } catch {
    /* no document (non-DOM env) — nothing to apply */
  }
}

type Section = 'providers' | 'behavior' | 'safety' | 'chat' | 'vpn' | 'appearance'
type Tab = 'agentic' | 'legacy'
type SmokeState = Record<string, SmokeTestResult | { running: true } | undefined>

const SECTIONS: { id: Section; label: string; icon: typeof ProvidersIcon }[] = [
  { id: 'providers', label: 'Providers', icon: ProvidersIcon },
  { id: 'behavior', label: 'Agent behavior', icon: ClockIcon },
  { id: 'safety', label: 'Safety & scope', icon: ShieldIcon },
  { id: 'chat', label: 'Chat', icon: MessageIcon },
  { id: 'vpn', label: 'Network / VPN', icon: GlobeIcon },
  { id: 'appearance', label: 'Appearance', icon: SlidersIcon },
]

const LOGIN_CMD: Record<string, string> = {
  claude: 'claude setup-token',
  codex: 'codex login',
}

export function SettingsScreen() {
  const [section, setSection] = useState<Section>('providers')
  const [settings, setSettings] = useState<Settings | null>(null)
  const [config, setConfig] = useState<AppConfig | null>(null)
  const [tab, setTab] = useState<Tab>('agentic')
  const [keys, setKeys] = useState<Record<string, string>>({})
  const [reasoning, setReasoning] = useState('')
  const [parsing, setParsing] = useState('')
  const [saving, setSaving] = useState(false)
  const [smoke, setSmoke] = useState<SmokeState>({})
  const [prefs, setPrefs] = useState<AppearancePrefs>(loadPrefs)
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  // Apply + persist appearance prefs whenever they change (and on first mount).
  useEffect(() => {
    applyPrefs(prefs)
    savePrefs(prefs)
  }, [prefs])

  useEffect(() => {
    let alive = true
    api
      .settings()
      .then((s) => {
        if (!alive) return
        setSettings(s)
        setReasoning(s.reasoning_model ?? '')
        setParsing(s.parsing_model ?? '')
      })
      .catch((e) => alive && setErr(e instanceof ApiError ? e.message : String(e)))
    api
      .getConfig()
      .then((c) => alive && setConfig(c))
      .catch(() => {
        /* config store optional for the Providers view */
      })
    return () => {
      alive = false
    }
  }, [])

  async function patchConfig(partial: Partial<AppConfig>) {
    const prev = config
    setConfig((c) => (c ? { ...c, ...partial } : c))
    try {
      const updated = await api.saveConfig(partial)
      setConfig(updated)
    } catch (e) {
      setConfig(prev)
      setErr(e instanceof ApiError ? e.message : String(e))
    }
  }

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

  async function runSmoke(name: string) {
    setSmoke((s) => ({ ...s, [name]: { running: true } }))
    try {
      const r = await api.smokeTest(name)
      setSmoke((s) => ({ ...s, [name]: r }))
    } catch (e) {
      setSmoke((s) => ({
        ...s,
        [name]: { ok: false, latency_ms: null, detail: e instanceof ApiError ? e.message : String(e) },
      }))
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
              config={config}
              patchConfig={patchConfig}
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
              smoke={smoke}
              runSmoke={runSmoke}
              msg={msg}
              err={err}
            />
          )}
          {section === 'behavior' && (
            <AgentBehaviorSection config={config} patchConfig={patchConfig} />
          )}
          {section === 'safety' && (
            <SafetyScopeSection config={config} patchConfig={patchConfig} />
          )}
          {section === 'chat' && (
            <ChatBehaviorSection config={config} patchConfig={patchConfig} />
          )}
          {section === 'vpn' && <VpnPanel />}
          {section === 'appearance' && (
            <AppearanceSection prefs={prefs} setPrefs={setPrefs} />
          )}
        </div>
      </div>
    </div>
  )
}

function AppearanceSection({
  prefs,
  setPrefs,
}: {
  prefs: AppearancePrefs
  setPrefs: (fn: (p: AppearancePrefs) => AppearancePrefs) => void
}) {
  return (
    <>
      <div className="settings-section-head">
        <h2>Appearance</h2>
        <p className="muted">
          Display preferences for this browser. Stored locally — they never leave your machine and
          are not part of your engagement config. PwnPilot is dark by design; there is no light
          theme.
        </p>
      </div>

      <div className="safety-stack">
        <label className="toggle-row">
          <input
            type="checkbox"
            aria-label="Compact density"
            checked={prefs.density === 'compact'}
            onChange={(e) =>
              setPrefs((p) => ({ ...p, density: e.target.checked ? 'compact' : 'comfortable' }))
            }
          />
          <span>
            <strong>Compact density</strong>
            <span className="muted"> — tighter spacing to fit more on screen.</span>
          </span>
        </label>

        <label className="field" style={{ maxWidth: 260 }}>
          <span className="field-label">Monospace text size</span>
          <select
            aria-label="Monospace text size"
            value={prefs.monoSize}
            onChange={(e) => setPrefs((p) => ({ ...p, monoSize: e.target.value as MonoSize }))}
          >
            <option value="sm">Small</option>
            <option value="md">Medium</option>
            <option value="lg">Large</option>
          </select>
        </label>

        <label className="toggle-row">
          <input
            type="checkbox"
            aria-label="Reduce motion"
            checked={prefs.reduceMotion}
            onChange={(e) => setPrefs((p) => ({ ...p, reduceMotion: e.target.checked }))}
          />
          <span>
            <strong>Reduce motion</strong>
            <span className="muted"> — minimize transitions and animations.</span>
          </span>
        </label>
      </div>
    </>
  )
}

// Text/number field that commits to the store on blur (not every keystroke),
// so dragging a number doesn't fire a PUT per digit.
function CommitField({
  label,
  value,
  type = 'text',
  onCommit,
}: {
  label: string
  value: string | number
  type?: 'text' | 'number'
  onCommit: (v: string) => void
}) {
  // Uncontrolled + keyed on the committed value: the input remounts when the
  // store value changes, so there is no sync-in-effect. Commit happens on blur.
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <input
        key={String(value)}
        aria-label={label}
        type={type}
        defaultValue={String(value)}
        onBlur={(e) => {
          if (e.target.value !== String(value)) onCommit(e.target.value)
        }}
      />
    </label>
  )
}

function AgentBehaviorSection({
  config,
  patchConfig,
}: {
  config: AppConfig | null
  patchConfig: (partial: Partial<AppConfig>) => void
}) {
  if (!config) {
    return (
      <div className="settings-section-head">
        <h2>Agent behavior</h2>
        <p className="muted">Loading…</p>
      </div>
    )
  }
  const commitInt = (key: 'executor_max_turns' | 'max_decisions') => (v: string) => {
    const n = parseInt(v, 10)
    if (!Number.isNaN(n) && n > 0) patchConfig({ [key]: n })
  }
  return (
    <>
      <div className="settings-section-head">
        <h2>Agent behavior</h2>
        <p className="muted">
          These are the defaults applied to every new engagement. The target and scope are still
          chosen per engagement on the New Engagement screen.
        </p>
      </div>

      <div className="config-grid">
        <label className="field">
          <span className="field-label">Default control level</span>
          <select
            aria-label="Default control level"
            value={config.control}
            onChange={(e) => patchConfig({ control: e.target.value as ControlLevel })}
          >
            {CONTROL_OPTIONS.map((o) => (
              <option key={o.v} value={o.v}>
                {o.label}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span className="field-label">Default backend</span>
          <select
            aria-label="Default backend"
            value={config.backend}
            onChange={(e) => patchConfig({ backend: e.target.value as Backend })}
          >
            {BACKEND_OPTIONS.map((b) => (
              <option key={b} value={b}>
                {AGENTIC_LABEL[b]}
              </option>
            ))}
          </select>
        </label>

        <CommitField
          label="Default model"
          value={config.model}
          onCommit={(v) => patchConfig({ model: v })}
        />

        <label className="field">
          <span className="field-label">Reasoning effort</span>
          <select
            aria-label="Reasoning effort"
            value={config.effort}
            onChange={(e) => patchConfig({ effort: e.target.value })}
          >
            {EFFORT_OPTIONS.map((ef) => (
              <option key={ef} value={ef}>
                {ef}
              </option>
            ))}
          </select>
        </label>

        <CommitField
          label="Executor max turns"
          type="number"
          value={config.executor_max_turns}
          onCommit={commitInt('executor_max_turns')}
        />
        <CommitField
          label="Max decisions"
          type="number"
          value={config.max_decisions}
          onCommit={commitInt('max_decisions')}
        />
      </div>
    </>
  )
}

const RULE_META: Record<'allow' | 'deny' | 'noisy', { head: string; placeholder: string }> = {
  allow: { head: 'Allow patterns', placeholder: 'nmap -sV *' },
  deny: { head: 'Deny patterns', placeholder: 'rm -rf *' },
  noisy: { head: 'IDS-noisy patterns', placeholder: '*nmap *-T4*' },
}

function RuleEditor({
  kind,
  rules,
  onChange,
}: {
  kind: 'allow' | 'deny' | 'noisy'
  rules?: string[]
  onChange: (next: string[]) => void
}) {
  const [draft, setDraft] = useState('')
  const meta = RULE_META[kind]
  const items = rules ?? []
  function add() {
    const pattern = draft.trim()
    if (!pattern || items.includes(pattern)) return
    onChange([...items, pattern])
    setDraft('')
  }
  return (
    <div className={`rule-editor ${kind}`}>
      <div className="key-section-head">{meta.head}</div>
      <ul className="rule-list">
        {items.length === 0 && <li className="rule-empty muted">No {kind} patterns yet.</li>}
        {items.map((r) => (
          <li key={r} className="rule-item">
            <span className={`rule-dot ${kind}`} />
            <code className="rule-pattern">{r}</code>
            <button
              type="button"
              className="rule-remove"
              aria-label={`Remove ${kind} rule ${r}`}
              onClick={() => onChange(items.filter((x) => x !== r))}
            >
              <TrashIcon size={14} />
            </button>
          </li>
        ))}
      </ul>
      <div className="rule-add">
        <input
          className="key-input mono"
          aria-label={`New ${kind} pattern`}
          placeholder={meta.placeholder}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              add()
            }
          }}
        />
        <button type="button" className="ghost-btn sm" onClick={add}>
          Add {kind} rule
        </button>
      </div>
    </div>
  )
}

function SafetyScopeSection({
  config,
  patchConfig,
}: {
  config: AppConfig | null
  patchConfig: (partial: Partial<AppConfig>) => void
}) {
  if (!config) {
    return (
      <div className="settings-section-head">
        <h2>Safety &amp; scope</h2>
        <p className="muted">Loading…</p>
      </div>
    )
  }
  return (
    <>
      <div className="settings-section-head">
        <h2>Safety &amp; scope</h2>
        <p className="muted">
          Guardrails applied to every engagement. The command rules below are advisory only.
        </p>
      </div>

      <div className="safety-stack">
        <label className="field">
          <span className="field-label">Default control level</span>
          <select
            aria-label="Default control level"
            value={config.control}
            onChange={(e) => patchConfig({ control: e.target.value as ControlLevel })}
          >
            {CONTROL_OPTIONS.map((o) => (
              <option key={o.v} value={o.v}>
                {o.label}
              </option>
            ))}
          </select>
        </label>

        <label className="toggle-row">
          <input
            type="checkbox"
            aria-label="Require authorization"
            checked={config.require_authorization}
            onChange={(e) => patchConfig({ require_authorization: e.target.checked })}
          />
          <span>
            <strong>Require authorization before launch</strong>
            <span className="muted"> — the operator must confirm they are authorized to test the target.</span>
          </span>
        </label>

        <label className="field">
          <span className="field-label">Default out-of-scope</span>
          <textarea
            key={config.out_of_scope}
            aria-label="Default out-of-scope"
            className="oos-textarea mono"
            rows={3}
            defaultValue={config.out_of_scope}
            placeholder="Hosts, ranges or endpoints the agent must never touch"
            onBlur={(e) => {
              if (e.target.value !== config.out_of_scope) patchConfig({ out_of_scope: e.target.value })
            }}
          />
        </label>

        <div className="advisory-banner info-banner">
          <ShieldIcon size={18} />
          <div>
            Command rules are <strong>advisory only</strong>. They annotate the approval card with a
            matching-rule hint (deny wins over allow) — nothing auto-runs or auto-denies. The
            operator still approves, edits or denies every command.
          </div>
        </div>

        <div className="rule-editors">
          <RuleEditor
            kind="allow"
            rules={config.allow_rules}
            onChange={(next) => patchConfig({ allow_rules: next })}
          />
          <RuleEditor
            kind="deny"
            rules={config.deny_rules}
            onChange={(next) => patchConfig({ deny_rules: next })}
          />
        </div>

        <div className="advisory-banner info-banner">
          <ShieldIcon size={18} />
          <div>
            In <strong>Stealth</strong> control the agent runs autonomously, but any command matching
            a pattern below (or a deny rule above) pauses for your approve/edit/deny — everything else
            runs on its own. These are classic intrusion-detection trip-wires; edit or clear them
            freely. This reduces obvious noise on your own lab, it does <strong>not</strong> guarantee
            evading any particular IDS.
          </div>
        </div>

        <div className="rule-editors">
          <RuleEditor
            kind="noisy"
            rules={config.noisy_rules}
            onChange={(next) => patchConfig({ noisy_rules: next })}
          />
        </div>
      </div>
    </>
  )
}

function SmokeLine({ result }: { result: SmokeTestResult | { running: true } | undefined }) {
  if (!result) return null
  if ('running' in result) return <span className="smoke-line running">Testing…</span>
  const latency = result.latency_ms != null ? ` · ${result.latency_ms} ms` : ''
  return (
    <span className={`smoke-line ${result.ok ? 'ok' : 'bad'}`}>
      {result.ok ? 'OK' : 'Failed'}
      {latency} · {result.detail}
    </span>
  )
}

type ProvidersSectionProps = {
  settings: Settings | null
  config: AppConfig | null
  patchConfig: (partial: Partial<AppConfig>) => void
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
  smoke: SmokeState
  runSmoke: (name: string) => void
  msg: string | null
  err: string | null
}

function ChatBehaviorSection({
  config,
  patchConfig,
}: {
  config: AppConfig | null
  patchConfig: (p: Partial<AppConfig>) => void
}) {
  const direct = !!config?.chat_direct_mode

  return (
    <>
      <div className="settings-section-head">
        <h2>Chat behavior</h2>
        <p className="muted">
          How the conversational chat talks to the model. These settings affect chat replies
          only — never the agent's operator controls.
        </p>
      </div>

      <label className="field">
        <span className="field-label">System prompt</span>
        <textarea
          key={config?.chat_system_prompt ?? ''}
          className="ne-input"
          rows={4}
          defaultValue={config?.chat_system_prompt ?? ''}
          placeholder="Leave blank to use the built-in PwnPilot assistant prompt."
          onBlur={(e) => {
            const v = e.target.value
            if (v !== (config?.chat_system_prompt ?? '')) patchConfig({ chat_system_prompt: v })
          }}
        />
      </label>
      <button
        className="ghost-btn"
        type="button"
        disabled={!config?.chat_system_prompt}
        onClick={() => patchConfig({ chat_system_prompt: '' })}
      >
        Reset to default
      </button>

      <div className="info-banner warn direct-banner">
        <ZapIcon size={18} />
        <div>
          <strong>Direct mode</strong> removes the <em>model's</em> own refusals and safety
          caveats — for the <strong>local backend only</strong>. It does <strong>not</strong>{' '}
          relax PwnPilot's operator controls: command approval, scope rules, and the
          authorization gate still apply.
        </div>
      </div>
      <label className="toggle-row">
        <input
          type="checkbox"
          checked={direct}
          onChange={(e) => patchConfig({ chat_direct_mode: e.target.checked })}
        />
        <span>Enable Direct mode (local models)</span>
      </label>
      {direct && (
        <p className="foot-note">
          Has no effect on the Claude or Codex backends — those enforce their own policy and we
          do not bypass it.
        </p>
      )}
    </>
  )
}

function ProvidersSection({
  settings,
  config,
  patchConfig,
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
  smoke,
  runSmoke,
  msg,
  err,
}: ProvidersSectionProps) {
  // Local picks keep both backend cards showing a model; the config-default
  // backend reflects the stored model.
  const [picks, setPicks] = useState<Record<string, string>>({})
  function modelFor(cli: Backend): string {
    if (picks[cli]) return picks[cli]
    if (config?.backend === cli && config.model) return config.model
    return AGENTIC_MODELS[cli][0]
  }
  function pickModel(cli: Backend, model: string) {
    setPicks((p) => ({ ...p, [cli]: model }))
    patchConfig({ backend: cli, model })
  }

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
          className={`seg-btn col${tab === 'agentic' ? ' on' : ''}`}
          onClick={() => setTab('agentic')}
        >
          <span className="seg-title">Agentic mode</span>
          <span className="seg-sub">pentestgpt · CLI backends</span>
        </button>
        <button
          role="tab"
          aria-selected={tab === 'legacy'}
          className={`seg-btn col${tab === 'legacy' ? ' on' : ''}`}
          onClick={() => setTab('legacy')}
        >
          <span className="seg-title">Legacy mode</span>
          <span className="seg-sub">pentestgpt-legacy · API keys</span>
        </button>
      </div>

      {err && <div className="error-banner">{err}</div>}
      {msg && <p className="settings-msg">{msg}</p>}

      {!settings && !err && <p className="muted">Loading…</p>}

      {settings && tab === 'agentic' && (
        <div className="agentic-cards">
          <div className="info-banner accent">
            <ZapIcon size={18} />
            <div>
              Agentic mode drives locally installed, pre-authenticated vendor CLIs —{' '}
              <span className="mono">claude</span> and <span className="mono">codex</span>. No API
              keys are stored here; you authenticate each CLI once with its own login.
            </div>
          </div>

          {(['claude', 'codex'] as const).map((cli) => {
            const authed = settings.auth[cli]
            const isDefault = config?.backend === cli
            return (
              <section key={cli} className="agentic-card">
                <div className="agentic-card-head">
                  <div className={`backend-tile ${cli}`}>
                    <strong>{cli === 'claude' ? 'C' : '>'}</strong>
                  </div>
                  <div className="backend-id">
                    <div className="backend-name">
                      {AGENTIC_LABEL[cli]}{' '}
                      <span className="backend-tag">BACKEND={cli}</span>
                      {isDefault && <span className="default-badge">Default</span>}
                    </div>
                    <div className="backend-sub">Connects via the {cli} CLI</div>
                  </div>
                  <span className={`auth-status ${authed ? 'on' : 'off'}`}>
                    <span className={`auth-dot ${authed ? 'on' : 'off'}`} />
                    {authed ? 'CLI authenticated' : 'Not authenticated'}
                  </span>
                </div>

                <div className="agentic-card-controls">
                  <label className="field">
                    <span className="field-label">{AGENTIC_LABEL[cli]} model</span>
                    <select
                      aria-label={`${AGENTIC_LABEL[cli]} model`}
                      value={modelFor(cli)}
                      onChange={(e) => pickModel(cli, e.target.value)}
                    >
                      {AGENTIC_MODELS[cli].map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button className="ghost-btn" onClick={() => copy(LOGIN_CMD[cli])}>
                    <RefreshIcon size={14} />
                    {authed ? 'Re-run login' : `Run ${cli} login`}
                  </button>
                  <button className="ghost-btn" onClick={() => runSmoke(cli)}>
                    <CheckSquareIcon size={14} />
                    Smoke-test
                  </button>
                </div>

                <div className="cmd-line">
                  $ {LOGIN_CMD[cli]}
                  <span className={authed ? 'ok' : 'warn'}>
                    {authed ? ' · token stored' : ' · awaiting authentication'}
                  </span>
                </div>
                <SmokeLine result={smoke[cli]} />
              </section>
            )
          })}
        </div>
      )}

      {settings && tab === 'legacy' && (
        <div className="legacy-wrap">
          <div className="info-banner">
            <ClockIcon size={18} />
            <div>
              Legacy mode talks to providers through their official SDKs. Keys are read from your
              environment or <span className="mono">.env</span> — only the providers you configure
              are enabled. Models are chosen per session.
            </div>
          </div>

          <section className="legacy-card">
            <div className="key-section-head">Session models</div>
            <div className="session-model-grid">
              <label className="field">
                <span className="field-label mono">--reasoning-model</span>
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
              </label>
              <label className="field">
                <span className="field-label mono">--parsing-model</span>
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
              </label>
            </div>
          </section>

          <div className="provider-grid">
            {PROVIDERS.map((p) => {
              const state = settings.providers[p]
              const isOllama = p === 'ollama'
              return (
                <div key={p} className={`provider-key-card${isOllama ? ' accent' : ''}`}>
                  <div className="provider-key-head">
                    <span className="provider-key-name">{PROVIDER_LABEL[p]}</span>
                    <span className={`auth-dot ${state?.set ? 'on' : 'off'}`} />
                  </div>
                  <label className="field">
                    <span className="field-label mono">{PROVIDER_ENV[p]}</span>
                    <input
                      id={`key-${p}`}
                      className="key-input mono"
                      aria-label={PROVIDER_LABEL[p]}
                      type={isOllama ? 'text' : 'password'}
                      value={keys[p] ?? ''}
                      placeholder={state?.set ? `saved (${state.masked})` : 'not set'}
                      onChange={(e) => setKeys((k) => ({ ...k, [p]: e.target.value }))}
                    />
                  </label>
                  <div className="provider-key-foot">
                    <button className="ghost-btn sm" onClick={() => runSmoke(p)}>
                      Smoke-test
                    </button>
                    <SmokeLine result={smoke[p]} />
                  </div>
                </div>
              )
            })}
            <p className="provider-add-note foot-note">
              Need Grok, Qwen, Kimi or another model? Run it locally via the{' '}
              <strong>Local models</strong> panel below (any OpenAI-compatible server).
            </p>
          </div>

          <p className="foot-note">
            Leave a field blank to keep the stored key. Keys are masked on reload and never
            returned in plaintext.
          </p>

          <div className="settings-actions">
            <button className="primary" onClick={save} disabled={saving}>
              {saving ? 'Saving…' : 'Save .env'}
            </button>
          </div>
        </div>
      )}

      <LocalModelsPanel config={config} patchConfig={patchConfig} smoke={smoke} runSmoke={runSmoke} />
    </>
  )
}
