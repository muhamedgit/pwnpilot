import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError } from '../api/client'
import type { VpnReach, VpnStatus } from '../api/types'
import { ArrowRightIcon, CopyIcon, PaperclipIcon, RefreshIcon, ShieldIcon, TrashIcon } from './icons'

const SETUP_CMD = 'sudo bash scripts/vpn-setup.sh'

export function VpnPanel() {
  const [status, setStatus] = useState<VpnStatus | null>(null)
  const [configs, setConfigs] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [reachHost, setReachHost] = useState('')
  const [reachPort, setReachPort] = useState('')
  const [reach, setReach] = useState<VpnReach | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const refresh = useCallback(async () => {
    try {
      const [s, c] = await Promise.all([api.vpnStatus(), api.vpnConfigs()])
      setStatus(s)
      setConfigs(c)
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : String(e))
    }
  }, [])

  // Initial load + light polling so the status dot/IP stays current. We fetch in
  // a .then (not a synchronous setState), mirroring the other screens.
  useEffect(() => {
    let alive = true
    const load = () => {
      api.vpnStatus().then((s) => alive && setStatus(s)).catch(() => {})
      api.vpnConfigs().then((c) => alive && setConfigs(c)).catch(() => {})
    }
    load()
    const t = setInterval(load, 4000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [])

  const guard = (fn: () => Promise<void>) => async () => {
    setErr(null)
    setMsg(null)
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function onUpload(file: File) {
    const content = await file.text()
    const { name } = await api.vpnUpload(file.name, content)
    setMsg(`Uploaded ${name}`)
    await refresh()
    if (fileRef.current) fileRef.current.value = ''
  }

  const connect = (name: string) =>
    guard(async () => {
      await api.vpnConnect(name)
      setMsg(`Connecting ${name}…`)
      await refresh()
    })()
  const disconnect = guard(async () => {
    await api.vpnDisconnect()
    await refresh()
  })
  const remove = (name: string) =>
    guard(async () => {
      await api.vpnDeleteConfig(name)
      await refresh()
    })()

  const testReach = guard(async () => {
    setReach(null)
    const host = reachHost.trim()
    if (!host) throw new ApiError(400, 'Enter a target host or IP')
    const port = reachPort.trim() ? Number(reachPort.trim()) : null
    const r = await api.vpnReachable(host, port)
    setReach(r)
    const where = `${r.host}${r.port ? `:${r.port}` : ''}`
    setMsg(
      r.reachable
        ? `${where} is reachable${r.latency_ms != null ? ` (${r.latency_ms} ms)` : ''}`
        : `${where} is not reachable — ${r.detail}`,
    )
  })

  function copy(text: string) {
    navigator.clipboard?.writeText(text).then(
      () => setMsg(`Copied: ${text}`),
      () => {},
    )
  }

  const connected = status?.connected ?? false
  // Ready to connect only when openvpn is installed AND the scoped sudo rule is
  // in place (vpn-setup.sh was run). Either gap surfaces the setup banner and
  // keeps Connect disabled, so Connect never fails on a sudo prompt. (SENT-35)
  const needsSetup = !!status && (!status.installed || !status.sudo_ready)
  const setupReady = !!status?.installed && !!status?.sudo_ready

  return (
    <>
      <div className="settings-section-head">
        <h2>Network / VPN</h2>
        <p className="muted">
          Connect the agent's network to a lab VPN — TryHackMe, HackTheBox, or any OpenVPN
          provider — so the agent can reach the attack boxes. The tunnel runs where the agent
          runs. Only connect to labs you are authorized to use.
        </p>
      </div>

      {err && <div className="error-banner">{err}</div>}
      {msg && <p className="settings-msg">{msg}</p>}

      {needsSetup && (
        <div className="info-banner warn">
          <ShieldIcon size={18} />
          <div>
            {status && !status.installed
              ? "OpenVPN isn't installed yet. Run this once in your WSL/Linux shell, then come back:"
              : 'OpenVPN needs its one-time setup (the scoped sudo rule). Run this once in your WSL/Linux shell, then come back:'}
            <div className="cmd-line">
              $ {SETUP_CMD}
              <button className="ghost-btn sm" type="button" onClick={() => copy(SETUP_CMD)}>
                <CopyIcon size={13} /> Copy
              </button>
            </div>
          </div>
        </div>
      )}

      <section className={`vpn-status-card${connected ? ' on' : ''}`}>
        <div className="vpn-status-head">
          <span className={`auth-dot ${connected ? 'on' : 'off'}`} />
          <strong>{connected ? 'Connected' : 'Disconnected'}</strong>
          {connected && status?.tun_ip && <span className="vpn-ip mono">{status.tun_ip}</span>}
          {connected && status?.config && <span className="backend-tag">{status.config}</span>}
          <div className="vpn-status-actions">
            <button className="ghost-btn sm" type="button" onClick={refresh}>
              <RefreshIcon size={13} /> Refresh
            </button>
            {connected && (
              <button className="ghost-btn sm" type="button" onClick={disconnect} disabled={busy}>
                Disconnect
              </button>
            )}
          </div>
        </div>
        {!connected && status && status.log_tail.length > 0 && (
          <pre className="vpn-log mono">{status.log_tail.join('\n')}</pre>
        )}
      </section>

      {connected && (
        <section className="vpn-reach">
          <div className="key-section-head">Reachability check</div>
          <p className="muted">
            Confirm an attack box is up <strong>through the tunnel</strong> before launching the
            agent. Leave the port blank to ping, or set one for a TCP check.
          </p>
          <div className="vpn-reach-row">
            <input
              className="ne-input mono"
              type="text"
              placeholder="10.10.10.5 or target.thm"
              aria-label="Target host"
              value={reachHost}
              onChange={(e) => setReachHost(e.target.value)}
              disabled={busy}
            />
            <input
              className="ne-input mono vpn-reach-port"
              type="text"
              inputMode="numeric"
              placeholder="port"
              aria-label="Target port (optional)"
              value={reachPort}
              onChange={(e) => setReachPort(e.target.value)}
              disabled={busy}
            />
            <button className="ghost-btn sm" type="button" onClick={testReach} disabled={busy}>
              <ArrowRightIcon size={13} /> Test
            </button>
          </div>
          {reach && (
            <p className={`vpn-reach-result ${reach.reachable ? 'ok' : 'bad'}`}>
              <span className={`auth-dot ${reach.reachable ? 'on' : 'off'}`} />
              <span className="mono">
                {reach.host}
                {reach.port ? `:${reach.port}` : ''}
              </span>{' '}
              — {reach.reachable ? 'reachable' : 'unreachable'}
              {reach.latency_ms != null ? ` · ${reach.latency_ms} ms` : ''}
              <span className="muted mono"> ({reach.method})</span>
            </p>
          )}
        </section>
      )}

      <section className="vpn-configs">
        <div className="key-section-head">Saved profiles</div>
        <div className="field vpn-upload">
          <span className="field-label">Upload a .ovpn profile (from THM / HTB / your provider)</span>
          <label className={`ghost-btn sm file-btn${busy ? ' disabled' : ''}`}>
            <PaperclipIcon size={14} /> Choose .ovpn file
            <input
              ref={fileRef}
              type="file"
              accept=".ovpn"
              aria-label="Upload .ovpn profile"
              disabled={busy}
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) guard(() => onUpload(f))()
              }}
            />
          </label>
        </div>
        <ul className="rule-list">
          {configs.length === 0 && (
            <li className="rule-empty muted">No profiles yet. Upload a .ovpn from THM/HTB above.</li>
          )}
          {configs.map((name) => {
            const active = connected && status?.config === name
            return (
              <li key={name} className="vpn-config-item">
                <code className="rule-pattern">{name}</code>
                {active ? (
                  <span className="vpn-active-tag">active</span>
                ) : (
                  <button
                    className="ghost-btn sm"
                    type="button"
                    onClick={() => connect(name)}
                    disabled={busy || !setupReady}
                  >
                    <ArrowRightIcon size={13} /> Connect
                  </button>
                )}
                <button
                  className="rule-remove"
                  type="button"
                  aria-label={`Delete ${name}`}
                  onClick={() => remove(name)}
                  disabled={busy}
                >
                  <TrashIcon size={14} />
                </button>
              </li>
            )
          })}
        </ul>
      </section>
    </>
  )
}
