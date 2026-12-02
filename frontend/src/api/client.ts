// Typed client for the PwnPilot backend. One place for base URL + errors.
import type {
  ChatBackend,
  ChatMsg,
  ChatThread,
  ChatThreadSummary,
  ControlList,
  Decision,
  EpisodeEvent,
  Finding,
  Hardware,
  LaunchReq,
  LaunchResp,
  LocalModel,
  LocalStatus,
  AppConfig,
  NewFinding,
  PullFrame,
  Recommendation,
  RunDetail,
  RunSummary,
  Settings,
  SettingsUpdate,
  SmokeTestResult,
  StreamMessage,
  VpnImportResult,
  VpnReach,
  VpnStatus,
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

  // Chat threads (PP-22)
  chats: () => req<{ chats: ChatThreadSummary[] }>('/chats').then((r) => r.chats),
  chat: (id: string) => req<ChatThread>(`/chats/${encodeURIComponent(id)}`),
  createChat: (body: { title?: string; backend?: ChatBackend; model?: string | null }) =>
    req<ChatThread>('/chats', { method: 'POST', body: JSON.stringify(body) }),
  renameChat: (id: string, title: string) =>
    req<ChatThreadSummary>(`/chats/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ title }),
    }),
  deleteChat: (id: string) =>
    req<{ ok: boolean }>(`/chats/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Local model manager (PP-20) + hardware recommendation (PP-27)
  localStatus: () => req<LocalStatus>('/local/status'),
  localModels: () => req<{ models: LocalModel[] }>('/local/models').then((r) => r.models),
  deleteLocalModel: (name: string) =>
    req<{ ok: boolean }>(`/local/models/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  localHardware: () => req<Hardware>('/local/hardware'),
  localRecommend: (direct = false) =>
    req<Recommendation>(`/local/recommend?direct=${direct ? 'true' : 'false'}`),

  // VPN manager (Phase 5) — THM/HTB/OpenVPN
  vpnStatus: () => req<VpnStatus>('/vpn/status'),
  vpnConfigs: () =>
    req<{ configs: string[]; credentials?: Record<string, boolean> }>('/vpn/configs').then((r) => ({
      configs: r.configs,
      credentials: r.credentials ?? {},
    })),
  vpnImport: (
    name: string,
    content: string,
    opts: { autoConnect?: boolean; username?: string; password?: string } = {},
  ) =>
    req<VpnImportResult>('/vpn/import', {
      method: 'POST',
      body: JSON.stringify({ name, content, autoConnect: opts.autoConnect ?? true, ...opts }),
    }),
  vpnSetCredentials: (name: string, username: string, password: string) =>
    req<{ ok: boolean }>(`/vpn/configs/${encodeURIComponent(name)}/credentials`, {
      method: 'PUT',
      body: JSON.stringify({ username, password }),
    }),
  vpnClearCredentials: (name: string) =>
    req<{ ok: boolean }>(`/vpn/configs/${encodeURIComponent(name)}/credentials`, {
      method: 'DELETE',
    }),
  vpnUpload: (name: string, content: string) =>
    req<{ ok: boolean; name: string }>('/vpn/upload', {
      method: 'POST',
      body: JSON.stringify({ name, content }),
    }),
  vpnConnect: (name: string) =>
    req<{ ok: boolean }>('/vpn/connect', { method: 'POST', body: JSON.stringify({ name }) }),
  vpnDisconnect: () => req<{ ok: boolean }>('/vpn/disconnect', { method: 'POST' }),
  vpnDeleteConfig: (name: string) =>
    req<{ ok: boolean }>(`/vpn/configs/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  vpnReachable: (host: string, port?: number | null) =>
    req<VpnReach>('/vpn/reachable', {
      method: 'POST',
      body: JSON.stringify({ host, port: port ?? null }),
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

// --- Chat: POST /api/chat streams text/plain chunks (PP-21) ---
export interface ChatOptions {
  backend?: ChatBackend
  model?: string
  threadId?: string
}

export async function streamChat(
  messages: ChatMsg[],
  opts: ChatOptions,
  onChunk: (text: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(`${API_BASE}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messages,
      backend: opts.backend,
      model: opts.model,
      thread_id: opts.threadId,
    }),
    signal,
  })
  if (!res.ok || !res.body) throw new ApiError(res.status, `chat failed: ${res.status}`)
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  const errorPrefix = '[PWNPILOT_ERROR]'
  let pending = ''
  let decided = false
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    if (!value) continue
    const chunk = dec.decode(value, { stream: true })
    if (decided) {
      onChunk(chunk)
      continue
    }
    pending += chunk
    if (pending.length >= errorPrefix.length) {
      if (pending.startsWith(errorPrefix)) {
        // These frames are setup/auth failures, never assistant text.
        while (true) {
          const rest = await reader.read()
          if (rest.done) break
        }
        throw new ApiError(503, pending.slice(errorPrefix.length).trim())
      }
      decided = true
      onChunk(pending)
      pending = ''
    }
  }
  if (pending) {
    if (pending.startsWith(errorPrefix)) {
      throw new ApiError(503, pending.slice(errorPrefix.length).trim())
    }
    onChunk(pending)
  }
}

// --- Model pull: POST /api/local/pull streams newline-delimited JSON frames (PP-20) ---
export async function pullModel(
  name: string,
  onFrame: (frame: PullFrame) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(`${API_BASE}/local/pull`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
    signal,
  })
  if (!res.ok || !res.body) throw new ApiError(res.status, `pull failed: ${res.status}`)
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    const lines = buf.split('\n')
    buf = lines.pop() ?? ''
    for (const line of lines) {
      const t = line.trim()
      if (!t) continue
      try {
        onFrame(JSON.parse(t) as PullFrame)
      } catch {
        // ignore malformed frame
      }
    }
  }
}

// Re-export types that screens import alongside the client.
export type { ChatThread, ChatThreadSummary, LocalModel, LocalStatus, Hardware, Recommendation }
