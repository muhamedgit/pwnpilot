import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, pullModel } from '../api/client'
import type {
  AppConfig,
  Hardware,
  LocalModel,
  LocalStatus,
  PullFrame,
  Recommendation,
  SmokeTestResult,
} from '../api/types'
import { DownloadIcon, RefreshIcon, TrashIcon, ZapIcon } from './icons'

type SmokeCell = SmokeTestResult | { running: true } | undefined

interface Props {
  config: AppConfig | null
  patchConfig: (p: Partial<AppConfig>) => void
  smoke: Record<string, SmokeCell>
  runSmoke: (name: string) => void
}

function gb(n: number | null | undefined): string {
  return n == null ? '—' : `${n} GB`
}

export function LocalModelsPanel({ config, patchConfig, smoke, runSmoke }: Props) {
  const [status, setStatus] = useState<LocalStatus | null>(null)
  const [models, setModels] = useState<LocalModel[]>([])
  const [hw, setHw] = useState<Hardware | null>(null)
  const [rec, setRec] = useState<Recommendation | null>(null)
  const [pulling, setPulling] = useState<string | null>(null)
  const [progress, setProgress] = useState<PullFrame | null>(null)
  const [pullName, setPullName] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const refreshModels = useCallback(() => {
    api.localModels().then((m) => alive.current && setModels(m ?? [])).catch(() => alive.current && setModels([]))
  }, [])

  const loadStatus = useCallback(() => {
    api.localStatus().then((s) => alive.current && setStatus(s)).catch(() => alive.current && setStatus(null))
  }, [])

  useEffect(() => {
    loadStatus()
  }, [loadStatus])

  // When Ollama is up: load installed models, hardware, and a recommendation.
  useEffect(() => {
    if (!status?.running) return
    refreshModels()
    api.localHardware().then((h) => alive.current && setHw(h)).catch(() => alive.current && setHw(null))
    api
      .localRecommend(!!config?.chat_direct_mode)
      .then((r) => alive.current && setRec(r))
      .catch(() => alive.current && setRec(null))
  }, [status?.running, config?.chat_direct_mode, refreshModels])

  async function startPull(name: string) {
    const n = name.trim()
    if (!n || pulling) return
    setErr(null)
    setPulling(n)
    setProgress({ status: 'starting' })
    const ctrl = new AbortController()
    abortRef.current = ctrl
    try {
      await pullModel(
        n,
        (frame) => {
          setProgress(frame)
          if (frame.status === 'error') setErr(frame.detail || 'pull failed')
        },
        ctrl.signal,
      )
      refreshModels()
    } catch (e) {
      if (!ctrl.signal.aborted) setErr(e instanceof ApiError ? e.message : String(e))
    } finally {
      setPulling(null)
      setProgress(null)
      abortRef.current = null
    }
  }

  function cancelPull() {
    abortRef.current?.abort()
    setPulling(null)
    setProgress(null)
  }

  async function remove(name: string) {
    if (!window.confirm(`Delete local model ${name}?`)) return
    try {
      await api.deleteLocalModel(name)
      refreshModels()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : String(e))
    }
  }

  const installed = status?.installed
  const running = status?.running
  const pct = progress?.percent

  return (
    <section className="local-panel">
      <div className="settings-section-head">
        <h2>Local models</h2>
        <p className="muted">
          Run an OpenAI-compatible server (Ollama / LM Studio / llama.cpp) for chat and legacy
          mode — no API key, nothing leaves this machine.
        </p>
      </div>

      {err && <div className="error-banner">{err}</div>}

      {/* Setup state */}
      {status && !running && (
        <div className="info-banner warn">
          <ZapIcon size={18} />
          <div>
            <strong>{installed ? 'Ollama is not reachable.' : 'Ollama is not installed.'}</strong>
            <p className="foot-note">{status.hint}</p>
            <button className="ghost-btn" type="button" onClick={loadStatus}>
              <RefreshIcon size={14} /> Re-check
            </button>
          </div>
        </div>
      )}

      {/* Endpoint + model card */}
      <div className="agentic-card">
        <div className="agentic-card-head">
          <span className={`auth-dot ${running ? 'on' : 'off'}`} />
          <strong>Local endpoint</strong>
          <span className="auth-label">
            {running ? `reachable${status?.version ? ` · Ollama ${status.version}` : ''}` : 'offline'}
          </span>
        </div>
        <label className="field">
          <span className="field-label">Base URL</span>
          <input
            key={config?.local_base_url ?? ''}
            className="ne-input mono"
            defaultValue={config?.local_base_url ?? ''}
            onBlur={(e) => {
              const v = e.target.value.trim()
              if (v && v !== config?.local_base_url) patchConfig({ local_base_url: v })
            }}
            placeholder="http://127.0.0.1:11434/v1"
          />
        </label>
        <label className="field">
          <span className="field-label">Active model</span>
          <select
            aria-label="Local model"
            value={config?.local_model ?? ''}
            onChange={(e) => patchConfig({ local_model: e.target.value })}
          >
            <option value="">{models.length ? 'select a model' : 'no models installed'}</option>
            {models.map((m) => (
              <option key={m.name} value={m.name}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <div className="smoke-row">
          <button className="ghost-btn" type="button" onClick={() => runSmoke('local')}>
            <RefreshIcon size={14} /> Test connection
          </button>
          <SmokeResult cell={smoke['local']} />
        </div>
      </div>

      {/* Recommendation */}
      {running && hw && rec && (
        <div className="rec-card">
          <div className="rec-head">
            <strong>Recommended for your hardware</strong>
            <span className="rec-specs mono">
              {hw.gpus.length
                ? hw.gpus.map((g) => `${g.name} ${gb(g.vram_total_gb)}`).join(', ')
                : `CPU · ${hw.cpu_cores ?? '?'} cores`}{' '}
              · RAM {gb(hw.ram_total_gb)}
            </span>
          </div>
          {rec.recommended ? (
            <div className="rec-body">
              <div>
                <code className="rec-model">{rec.recommended}</code>
                <span className="foot-note">
                  {rec.candidates.find((c) => c.model === rec.recommended)?.rationale} · ~
                  {rec.budget_gb} GB {rec.basis} budget
                </span>
              </div>
              <button
                className="primary sm"
                type="button"
                disabled={!!pulling}
                onClick={() => startPull(rec.recommended!)}
              >
                <DownloadIcon size={14} /> Pull
              </button>
            </div>
          ) : (
            <p className="foot-note">No catalog model fits your ~{rec.budget_gb} GB budget.</p>
          )}
        </div>
      )}

      {/* Pull by name + progress */}
      {running && (
        <div className="pull-row">
          <input
            className="ne-input mono"
            placeholder="Pull a model, e.g. qwen2.5-coder:7b"
            value={pullName}
            onChange={(e) => setPullName(e.target.value)}
            disabled={!!pulling}
          />
          {pulling ? (
            <button className="ghost-btn" type="button" onClick={cancelPull}>
              Cancel
            </button>
          ) : (
            <button className="primary sm" type="button" onClick={() => startPull(pullName)}>
              <DownloadIcon size={14} /> Pull
            </button>
          )}
        </div>
      )}
      {pulling && (
        <div className="pull-progress">
          <div className="pull-bar">
            <div className="pull-bar-fill" style={{ width: `${pct ?? 0}%` }} />
          </div>
          <span className="foot-note mono">
            {pulling} · {progress?.status}
            {pct != null ? ` · ${pct}%` : ''}
          </span>
        </div>
      )}

      {/* Installed models */}
      {running && (
        <div className="model-list">
          <div className="field-label">Installed models ({models.length})</div>
          {models.length === 0 && <p className="foot-note">None yet — pull one above.</p>}
          {models.map((m) => (
            <div key={m.name} className="model-row">
              <div className="model-id">
                <code>{m.name}</code>
                <span className="foot-note mono">
                  {m.params || '?'} · {m.quant || '?'}
                  {m.size_bytes ? ` · ${(m.size_bytes / 1e9).toFixed(1)} GB` : ''}
                </span>
              </div>
              <button
                className="icon-btn"
                type="button"
                aria-label={`Delete ${m.name}`}
                onClick={() => remove(m.name)}
              >
                <TrashIcon size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

function SmokeResult({ cell }: { cell: SmokeCell }) {
  if (!cell) return null
  if ('running' in cell) return <span className="smoke-note">testing…</span>
  return (
    <span className={`smoke-note ${cell.ok ? 'ok' : 'bad'}`}>
      {cell.ok ? '✓' : '✗'} {cell.detail}
      {cell.latency_ms != null ? ` (${cell.latency_ms} ms)` : ''}
    </span>
  )
}
