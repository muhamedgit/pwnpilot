// Shared API types — mirror the shapes returned by backend/app.py.

export interface RunSummary {
  run_id: string
  status: string
  db_status: string
  revision: number | null
  target: string | null
  goal: string | null
  model: string | null
  backend: string | null
  alive: boolean
  last_activity: number
  mtime: number
  // PP-03 meta additions (optional for older runs without meta.json):
  name?: string | null
  out_of_scope?: string | null
  control?: string | null
}

export interface Task {
  task_id: string
  kind: string
  status: string
  target: string | null
  objective: string | null
}

export interface Attempt {
  attempt_id: string
  task_id: string
  status: string
  summary: string | null
  failure_kind: string | null
  failure_message: string | null
}

export interface Observation {
  task_id: string
  attempt_id: string
  statement: string
}

export interface RunDetail extends RunSummary {
  tasks: Task[]
  attempts: Attempt[]
  observations: Observation[]
  error?: string
}

export type DecisionAction = 'approve' | 'deny' | 'answer'

export interface Decision {
  action: DecisionAction
  note?: string
  answer?: string
  command?: string // operator-edited command on approve
}

export interface RuleHint {
  match: 'deny' | 'allow' | null
  rule: string | null
}

export interface ControlItem {
  id: string
  type: 'approval' | 'question'
  command?: string
  description?: string
  question?: string
  ts: number
  status: string
  resolved: boolean
  decision: Decision | null
  rule_hint?: RuleHint // advisory gating hint (PP-17); never auto-acts
  gate_reason?: 'deny' | 'noisy' | null // why stealth paused this card (PP-D20)
  gate_rule?: string | null // the deny/noisy pattern that matched
}

export interface ControlList {
  items: ControlItem[]
  pending: ControlItem[]
}

export type ControlLevel = 'none' | 'stealth' | 'ask' | 'approval'
export type Backend = 'claude' | 'codex'

export interface LaunchReq {
  target: string
  goal: string
  name?: string
  out_of_scope?: string
  backend?: Backend
  model?: string
  effort?: string
  executor_max_turns?: number
  max_decisions?: number
  control?: ControlLevel | null
  authorized?: boolean
}

export interface LaunchResp {
  run_id: string
  pid: number
  control: string | null
}

export interface ChatMsg {
  role: 'user' | 'assistant'
  content: string
}

// --- Chat threads (PP-22) + provider router (PP-21) ---
export type ChatBackend = 'claude' | 'codex' | 'local'

export interface ChatThreadSummary {
  id: string
  title: string
  backend: ChatBackend | null
  model: string | null
  updated: number
  messages: number
}

export interface ChatThread {
  id: string
  title: string
  backend: ChatBackend | null
  model: string | null
  created: number
  updated: number
  messages: ChatMsg[]
}

// --- Local model manager (PP-20) + hardware recommendation (PP-27) ---
export interface LocalStatus {
  installed: boolean
  running: boolean
  version: string | null
  base_url: string
  hint: string | null
}

export interface LocalModel {
  name: string
  size_bytes: number | null
  family: string | null
  params: string | null
  quant: string | null
  modified: string | null
}

export interface PullFrame {
  status: string
  digest?: string
  total?: number
  completed?: number
  percent?: number
  detail?: string
}

export interface GpuInfo {
  name: string
  vram_total_gb: number | null
  vram_free_gb: number | null
}

export interface Hardware {
  ram_total_gb: number | null
  ram_free_gb: number | null
  gpus: GpuInfo[]
  cpu_cores: number | null
  source: string
}

export interface ModelCandidate {
  model: string
  role: string
  est_gb: number
  fits: boolean
  rationale: string
}

export interface Recommendation {
  budget_gb: number
  basis: 'vram' | 'ram'
  recommended: string | null
  candidates: ModelCandidate[]
}

// --- Streaming (SSE) events from /api/runs/{id}/stream ---
export interface EpisodeEvent {
  episode: string
  role: 'supervisor' | 'executor'
  label: string | null
}

export type StreamMessage =
  | { kind: 'think'; text: string; episode?: string }
  | { kind: 'command'; command: string; desc?: string | null; episode?: string }
  | { kind: 'tool'; name: string; input: unknown; episode?: string }
  | { kind: 'result'; output: string; is_error: boolean; episode?: string }
  | { kind: 'turn_end'; success?: boolean; cost_usd?: number | null; error?: string | null; episode?: string }
  | {
      kind: 'plan'
      summary?: string | null
      new_tasks?: string[]
      finish?: unknown
      episode?: string
    }

// --- Findings (PP-05) ---
export type Severity = 'critical' | 'high' | 'medium' | 'low'
export type FindingStatus = 'open' | 'needs-review' | 'confirmed'

export interface Finding {
  id: string
  title: string
  severity: Severity
  cvss?: number | null
  status: FindingStatus
  description?: string
  remediation?: string
  tags: string[]
  ts?: number
}

export type NewFinding = Omit<Finding, 'id' | 'ts'> & { id?: string }

// --- Settings (PP-07) ---
export interface ProviderKeyState {
  set: boolean
  masked: string | null
}

export interface AuthStatus {
  claude: boolean
  codex: boolean
}

export interface LocalBackendStatus {
  reachable: boolean
  base_url: string
  model: string
}

export interface Settings {
  reasoning_model: string | null
  parsing_model: string | null
  providers: Record<string, ProviderKeyState> // openai, anthropic, gemini, deepseek, ollama
  auth: AuthStatus
  local: LocalBackendStatus // local OpenAI-compatible backend (PP-19)
}

export interface SettingsUpdate {
  reasoning_model?: string | null
  parsing_model?: string | null
  // only non-empty values are written; empty/omitted leaves the key untouched
  providers?: Record<string, string>
}

// --- App config store (PP-16) ---
// Launch-shaping defaults + advisory gating rules; separate from .env secrets.
export interface AppConfig {
  control: ControlLevel
  backend: Backend
  model: string
  effort: string
  executor_max_turns: number
  max_decisions: number
  require_authorization: boolean
  out_of_scope: string
  allow_rules: string[]
  deny_rules: string[]
  noisy_rules: string[] // IDS-noisy patterns gated in stealth control (PP-D20)
  // Local OpenAI-compatible backend for chat + legacy (PP-19). Local-only, no secret.
  local_base_url: string
  local_model: string
  // Chat behavior (PP-23). Direct mode is honored for the local backend only.
  chat_system_prompt: string
  chat_direct_mode: boolean
}

// --- Provider smoke-test (PP-11) ---
// name is an agentic backend (claude|codex) or a legacy provider id.
export interface SmokeTestResult {
  ok: boolean
  latency_ms: number | null
  detail: string
}

// --- VPN manager (Phase 5) ---
export type VpnState = 'down' | 'connecting' | 'connected' | 'failed'

export interface VpnImportResult {
  ok?: boolean
  saved: string
  needs_credentials: boolean
  status?: VpnStatus
}

export interface VpnStatus {
  installed: boolean
  sudo_ready: boolean // scoped passwordless-sudo rule present (vpn-setup.sh run)
  connected: boolean
  state?: VpnState // down | connecting | connected | failed
  detail?: string | null // failure reason
  config: string | null
  tun_ip: string | null
  iface: string
  since: number | null
  log_tail: string[]
}

// VPN-07 — reachability probe through the tunnel
export interface VpnReach {
  reachable: boolean
  host: string
  port: number | null
  method: 'tcp' | 'ping'
  latency_ms: number | null
  detail: string
}
