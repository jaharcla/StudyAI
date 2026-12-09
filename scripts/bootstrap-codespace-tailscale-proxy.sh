#!/usr/bin/env bash
set -euo pipefail

[[ "${CODESPACES:-}" == "true" ]] || { echo "This bootstrap is only for GitHub Codespaces." >&2; exit 1; }
script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
workspace_root="$(cd -- "$script_dir/.." && pwd)"
state_dir="${STUDYAI_TAILSCALE_STATE_DIR:-$workspace_root/.codespace/tailscale}"
state_file="$state_dir/tailscaled.state"
socket=/var/run/tailscale/tailscaled.sock

bash "$script_dir/install-codespace-tailscale.sh"

command -v tailscale >/dev/null 2>&1 || { echo "Tailscale CLI is not installed." >&2; exit 1; }
sudo -n true 2>/dev/null || { echo "Passwordless sudo is required to configure tailscaled." >&2; exit 1; }
sudo -n install -d -m 700 -o root -g root "$state_dir"
sudo -n install -d -m 755 -o root -g root "$(dirname -- "$socket")"

if ! sudo -n test -r "$state_file" && sudo -n test -r /var/lib/tailscale/tailscaled.state; then
  sudo -n install -m 600 -o root -g root /var/lib/tailscale/tailscaled.state "$state_file"
fi

sudo -n pkill -KILL -x tailscaled 2>/dev/null || true
sleep 1
sudo -n sh -c "nohup /usr/sbin/tailscaled --tun=userspace-networking --socks5-server=127.0.0.1:1055 --outbound-http-proxy-listen=127.0.0.1:1056 --state=\"$state_file\" --socket=\"$socket\" </dev/null >/dev/null 2>&1 &"

for _ in {1..80}; do
  if sudo -n test -S "$socket"; then break; fi
  sleep 0.25
done
if ! sudo -n test -S "$socket"; then
  echo "Tailscale daemon did not create its control socket." >&2
  exit 1
fi

echo "Authorizing this Codespace in Tailscale. If a login URL appears, open it on your laptop, approve the device, then rerun this command."
sudo -n tailscale --socket="$socket" up --accept-dns=false
echo "Tailscale state is stored under ignored .codespace/ for future Codespace rebuilds."
