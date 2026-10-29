// Typed client for the PwnPilot backend. One place for base URL + errors.
import type {
  ChatMsg,
  ControlList,
  Decision,
  EpisodeEvent,
  Finding,
  LaunchReq,
  LaunchResp,
  AppConfig,
  NewFinding,
  RunDetail,
  RunSummary,
  Settings,
  SettingsUpdate,
  SmokeTestResult,
  StreamMessage,
} from './types'

export const API_BASE = '/api'

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(API_BASE + path, {
    headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
    ...init,
  })
  if (!res.ok) {
    let detail = res.statusText
    try {
      const body = await res.json()
      detail = (body && (body.detail || body.error)) || detail
    } catch {
      // non-JSON error body; keep statusText
    }
    throw new ApiError(res.status, `${res.status} ${detail}`)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

export const api = {
  health: () => req<{ ok: boolean; runs_dir: string; agent_dir: string }>('/health'),

  runs: () => req<{ runs: RunSummary[] }>('/runs').then((r) => r.runs),
  runDetail: (id: string) => req<RunDetail>(`/runs/${encodeURIComponent(id)}`),
  stop: (id: string) =>
    req<{ stopped?: string; cleaned?: string; killed?: number[] }>(
      `/runs/${encodeURIComponent(id)}/stop`,
      { method: 'POST' },
    ),

  launch: (body: LaunchReq) =>
    req<LaunchResp>('/launch', { method: 'POST', body: JSON.stringify(body) }),

  controlList: (id: string) => req<ControlList>(`/runs/${encodeURIComponent(id)}/control`),
  controlDecide: (id: string, itemId: string, dec: Decision) =>
    req<{ ok: boolean; item_id: string }>(
      `/runs/${encodeURIComponent(id)}/control/${encodeURIComponent(itemId)}`,
      { method: 'POST', body: JSON.stringify(dec) },
    ),

  // Findings (PP-05)
  findings: (id: string) =>
    req<{ findings: Finding[] }>(`/runs/${encodeURIComponent(id)}/findings`).then(
      (r) => r.findings,
    ),
  addFinding: (id: string, f: NewFinding) =>
    req<Finding>(`/runs/${encodeURIComponent(id)}/findings`, {
      method: 'POST',
      body: JSON.stringify(f),
    }),
  updateFinding: (id: string, fid: string, patch: Partial<Finding>) =>
    req<Finding>(`/runs/${encodeURIComponent(id)}/findings/${encodeURIComponent(fid)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteFinding: (id: string, fid: string) =>
    req<{ deleted: string }>(
      `/runs/${encodeURIComponent(id)}/findings/${encodeURIComponent(fid)}`,
      { method: 'DELETE' },
    ),
  reportUrl: (id: string) => `${API_BASE}/runs/${encodeURIComponent(id)}/report`,

  // Settings (PP-07)
  settings: () => req<Settings>('/settings'),
  saveSettings: (body: SettingsUpdate) =>
    req<Settings>('/settings', { method: 'PUT', body: JSON.stringify(body) }),

  // App config store (PP-16)
  getConfig: () => req<AppConfig>('/config'),
  saveConfig: (partial: Partial<AppConfig>) =>
    req<AppConfig>('/config', { method: 'PUT', body: JSON.stringify(partial) }),

  // Provider smoke-test (PP-11)
  smokeTest: (provider: string) =>
    req<SmokeTestResult>(`/providers/${encodeURIComponent(provider)}/smoke-test`, {
      method: 'POST',
    }),
}

// --- SSE stream helper for a run's live transcript ---
export interface StreamHandlers {
  onEpisode?: (ev: EpisodeEvent) => void
  onMessage?: (ev: StreamMessage) => void
  onDone?: (summary: RunSummary) => void
  onError?: (err: { error: string }) => void
}

export function openRunStream(id: string, h: StreamHandlers): () => void {
  const es = new EventSource(`${API_BASE}/runs/${encodeURIComponent(id)}/stream`)
  const parse = <T>(e: MessageEvent): T | null => {
    try {
      return JSON.parse(e.data) as T
    } catch {
      return null
    }
  }
  es.addEventListener('episode', (e) => {
    const d = parse<EpisodeEvent>(e as MessageEvent)
    if (d) h.onEpisode?.(d)
  })
  es.addEventListener('message', (e) => {
    const d = parse<StreamMessage>(e as MessageEvent)
    if (d) h.onMessage?.(d)
  })
  es.addEventListener('done', (e) => {
    const d = parse<RunSummary>(e as MessageEvent)
    if (d) h.onDone?.(d)
    es.close()
  })
  es.addEventListener('error', (e) => {
    const d = parse<{ error: string }>(e as MessageEvent)
    if (d) h.onError?.(d)
  })
  return () => es.close()
}

// --- Legacy chat: POST /api/chat streams text/plain chunks ---
export async function streamChat(
  messages: ChatMsg[],
  model: string | undefined,
  onChunk: (text: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(`${API_BASE}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages, model }),
    signal,
  })
  if (!res.ok || !res.body) throw new ApiError(res.status, `chat failed: ${res.status}`)
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    if (value) onChunk(dec.decode(value, { stream: true }))
  }
}
