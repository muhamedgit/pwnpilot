#!/usr/bin/env bash
# PwnPilot — one-time VPN setup. Run inside WSL/Linux, with sudo:
#   sudo bash scripts/vpn-setup.sh
#
# Installs OpenVPN (if missing) and a *scoped* passwordless sudoers rule so the backend
# can bring the lab tunnel up/down without a password prompt. The rule permits ONLY the
# openvpn binary and killing openvpn processes — nothing else. Remove it anytime with:
#   sudo rm /etc/sudoers.d/pwnpilot-openvpn
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Run with sudo:  sudo bash scripts/vpn-setup.sh" >&2
  exit 1
fi

TARGET_USER="${SUDO_USER:-$(id -un)}"

echo "==> Installing OpenVPN if missing"
if ! command -v openvpn >/dev/null 2>&1; then
  apt-get update -y
  apt-get install -y openvpn
fi
OPENVPN_BIN="$(command -v openvpn || echo /usr/sbin/openvpn)"
PKILL_BIN="$(command -v pkill || echo /usr/bin/pkill)"
echo "    openvpn: $OPENVPN_BIN"

echo "==> Installing scoped sudoers rule for '$TARGET_USER'"
RULE="/etc/sudoers.d/pwnpilot-openvpn"
cat > "$RULE" <<EOF
# Installed by PwnPilot scripts/vpn-setup.sh — lets the local control panel bring the lab
# VPN up/down without a password. Scoped to openvpn + killing openvpn only, nothing else.
$TARGET_USER ALL=(root) NOPASSWD: $OPENVPN_BIN, $PKILL_BIN -f openvpn*
EOF
chmod 0440 "$RULE"

# Validate before trusting it — a bad sudoers file must never be left in place.
if visudo -cf "$RULE" >/dev/null 2>&1; then
  echo "    installed + validated: $RULE"
else
  rm -f "$RULE"
  echo "ERROR: sudoers rule failed validation; removed. Nothing applied." >&2
  exit 1
fi

echo "==> Verifying passwordless openvpn for '$TARGET_USER'"
if runuser -u "$TARGET_USER" -- sudo -n "$OPENVPN_BIN" --version >/dev/null 2>&1; then
  echo "    OK — '$TARGET_USER' can run openvpn without a password."
else
  echo "    NOTE: couldn't confirm here; try a fresh shell. The rule is installed." >&2
fi

echo "==> Done. Connect VPNs from PwnPilot → Settings → Network / VPN."
