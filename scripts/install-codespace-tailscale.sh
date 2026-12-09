#!/usr/bin/env bash
set -euo pipefail

[[ "${CODESPACES:-}" == "true" ]] || { echo "This installer is only for GitHub Codespaces." >&2; exit 1; }
if command -v tailscale >/dev/null 2>&1 && command -v tailscaled >/dev/null 2>&1; then
  exit 0
fi
command -v curl >/dev/null 2>&1 || { echo "curl is required to install Tailscale." >&2; exit 1; }
sudo -n true 2>/dev/null || { echo "Passwordless sudo is required to install Tailscale." >&2; exit 1; }

install_script="$(mktemp)"
trap 'rm -f "$install_script"' EXIT
curl --fail --silent --show-error --location --connect-timeout 5 --max-time 60 \
  https://tailscale.com/install.sh --output "$install_script"
sudo -n sh "$install_script"
command -v tailscale >/dev/null 2>&1 && command -v tailscaled >/dev/null 2>&1 || {
  echo "Tailscale installation completed without both CLI binaries on PATH." >&2
  exit 1
}
