import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError } from '../api/client'
import type { VpnReach, VpnStatus } from '../api/types'
import { ArrowRightIcon, CopyIcon, PaperclipIcon, RefreshIcon, ShieldIcon, TrashIcon } from './icons'

const SETUP_CMD = 'sudo bash scripts/vpn-setup.sh'

export function VpnPanel() {
  const [status, setStatus] = useState<VpnStatus | null>(null)
  const [configs, setConfigs] = useState<string[]>([])
  const [creds, setCreds] = useState<Record<string, boolean>>({})
  // A profile that needs a username/password: pending import (content set) or
  // an update of stored creds for an already-saved profile (content null).
  const [credFor, setCredFor] = useState<{ name: string; content: string | null } | null>(null)
  const [credUser, setCredUser] = useState('')
  const [credPass, setCredPass] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [reachHost, setReachHost] = useState('')
  const [reachPort, setReachPort] = useState('')
  const [reach, setReach] = useState<VpnReach | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const importRef = useRef<HTMLInputElement>(null)

  const refresh = useCallback(async () => {
    try {
      const [s, c] = await Promise.all([api.vpnStatus(), api.vpnConfigs()])
      setStatus(s)
      setConfigs(c.configs)
      setCreds(c.credentials)
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : String(e))
    }
  }, [])

  // Initial load + light polling so the status dot/IP stays current. We fetch in
  // a .then (not a synchronous setState), mirroring the other screens.
  const connecting = status?.state === 'connecting'
  useEffect(() => {
    let alive = true
    const load = () => {
      api.vpnStatus().then((s) => alive && setStatus(s)).catch(() => {})
      api
        .vpnConfigs()
        .then((c) => {
          if (!alive) return
          setConfigs(c.configs)
          setCreds(c.credentials)
        })
        .catch(() => {})
    }
    load()
    // Poll faster while a tunnel is coming up so "connecting" resolves promptly.
    const t = setInterval(load, connecting ? 1500 : 4000)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [connecting])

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

  async function runImport(
    name: string,
    content: string,
    opts: { username?: string; password?: string } = {},
  ) {
    const r = await api.vpnImport(name, content, { autoConnect: true, ...opts })
    if (r.needs_credentials) {
      setCredFor({ name, content })
      setCredUser('')
      setCredPass('')
      setMsg(`${r.saved} needs a username and password.`)
    } else {
      setCredFor(null)
      setCredUser('')
      setCredPass('')
      setMsg(`Imported ${r.saved} — connecting…`)
    }
    if (r.status) setStatus(r.status)
    await refresh()
  }

  async function onImport(file: File) {
    const content = await file.text()
    await runImport(file.name, content)
    if (importRef.current) importRef.current.value = ''
  }

  const submitCreds = guard(async () => {
    if (!credFor) return
    if (!credUser || !credPass) throw new ApiError(400, 'Enter both a username and a password')
    if (credFor.content != null) {
      await runImport(credFor.name, credFor.content, { username: credUser, password: credPass })
    } else {
      await api.vpnSetCredentials(credFor.name, credUser, credPass)
      setMsg(`Credentials updated for ${credFor.name}`)
      setCredFor(null)
      setCredUser('')
      setCredPass('')
      await refresh()
    }
  })

  const clearCreds = (name: string) =>
    guard(async () => {
      await api.vpnClearCredentials(name)
      setMsg(`Cleared stored credentials for ${name}`)
      await refresh()
    })()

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
  const failed = status?.state === 'failed'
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
          <strong>
            {connected
              ? 'Connected'
              : connecting
                ? 'Connecting…'
                : failed
                  ? 'Connection failed'
                  : 'Disconnected'}
          </strong>
          {connected && status?.tun_ip && (
            <>
              <span className="muted">—</span>
              <span className="vpn-ip mono">{status.tun_ip}</span>
            </>
          )}
          {(connecting || failed) && status?.config && (
            <span className="backend-tag">{status.config}</span>
          )}
          {connected && status?.config && <span className="backend-tag">{status.config}</span>}
          <div className="vpn-status-actions">
            <button className="ghost-btn sm" type="button" onClick={refresh}>
              <RefreshIcon size={13} /> Refresh
            </button>
            {(connected || connecting || failed) && (
              <button className="ghost-btn sm" type="button" onClick={disconnect} disabled={busy}>
                Disconnect
              </button>
            )}
          </div>
        </div>
        {failed && status?.detail && (
          <p className="vpn-reach-result bad" role="alert">
            {status.detail}
          </p>
        )}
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
          <span className="field-label">
            Import a .ovpn profile (from THM / HTB / your provider) and connect in one step
          </span>
          <label
            className={`primary-btn sm file-btn${busy || !setupReady ? ' disabled' : ''}`}
          >
            <ArrowRightIcon size={14} /> Import &amp; connect
            <input
              ref={importRef}
              type="file"
              accept=".ovpn"
              aria-label="Import and connect .ovpn profile"
              disabled={busy || !setupReady}
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) guard(() => onImport(f))()
              }}
            />
          </label>
        </div>
        {credFor && (
          <form
            className="field vpn-creds"
            onSubmit={(e) => {
              e.preventDefault()
              submitCreds()
            }}
          >
            <span className="field-label">
              {credFor.name} requires a username and password. They are stored on the agent host
              (0600) and never shown again.
            </span>
            <input
              className="ne-input mono"
              type="text"
              placeholder="Username"
              aria-label="VPN username"
              autoComplete="off"
              value={credUser}
              onChange={(e) => setCredUser(e.target.value)}
              disabled={busy}
            />
            <input
              className="ne-input mono"
              type="password"
              placeholder="Password"
              aria-label="VPN password"
              autoComplete="new-password"
              value={credPass}
              onChange={(e) => setCredPass(e.target.value)}
              disabled={busy}
            />
            <button className="primary-btn sm" type="submit" disabled={busy}>
              {credFor.content != null ? 'Save & connect' : 'Save credentials'}
            </button>
            <button
              className="ghost-btn sm"
              type="button"
              onClick={() => setCredFor(null)}
              disabled={busy}
            >
              Cancel
            </button>
          </form>
        )}
        <div className="field vpn-upload">
          <span className="field-label">Or upload without connecting</span>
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
                {creds[name] && (
                  <>
                    <span className="backend-tag">credentials stored</span>
                    <button
                      className="ghost-btn sm"
                      type="button"
                      onClick={() => {
                        setCredFor({ name, content: null })
                        setCredUser('')
                        setCredPass('')
                      }}
                      disabled={busy}
                      aria-label={`Update credentials for ${name}`}
                    >
                      Update
                    </button>
                    <button
                      className="ghost-btn sm"
                      type="button"
                      onClick={() => clearCreds(name)}
                      disabled={busy}
                      aria-label={`Clear credentials for ${name}`}
                    >
                      Clear
                    </button>
                  </>
                )}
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
