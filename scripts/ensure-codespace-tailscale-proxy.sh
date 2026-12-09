#!/usr/bin/env bash
set -euo pipefail

# Opt in only for this Codespaces-specific loopback proxy configuration.
[[ "${CODESPACES:-}" == "true" ]] || exit 0
[[ "${STUDYAI_HTTP_PROXY:-}" == "http://127.0.0.1:1056" ]] || exit 0

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
workspace_root="$(cd -- "$script_dir/.." && pwd)"
state_dir="${STUDYAI_TAILSCALE_STATE_DIR:-$workspace_root/.codespace/tailscale}"
state_file="$state_dir/tailscaled.state"
legacy_state_file=/var/lib/tailscale/tailscaled.state
socket=/var/run/tailscale/tailscaled.sock

bash "$script_dir/install-codespace-tailscale.sh"
if ! command -v ss >/dev/null 2>&1 || ! command -v flock >/dev/null 2>&1; then
  echo "StudyAI Tailscale proxy: ss and flock are required." >&2
  exit 1
fi
sudo -n install -d -m 700 -o root -g root "$state_dir"
if ! sudo -n test -r "$state_file"; then
  if sudo -n test -r "$legacy_state_file"; then
    sudo -n install -m 600 -o root -g root "$legacy_state_file" "$state_file"
  else
    echo "StudyAI Tailscale proxy: persistent Tailscale state is missing; run 'bash scripts/bootstrap-codespace-tailscale-proxy.sh' once to authorize this Codespace." >&2
    exit 1
  fi
fi
if [[ -n "${OMNIROUTE_BASE_URL:-}" ]] && ! command -v curl >/dev/null 2>&1; then
  echo "StudyAI Tailscale proxy: curl is required to verify OmniRoute connectivity." >&2
  exit 1
fi

proxy_ready() {
  ss -ltn 2>/dev/null | grep -q '127.0.0.1:1056' || return 1
  [[ -n "${OMNIROUTE_BASE_URL:-}" ]] || return 0
  local status
  status=$(curl --silent --show-error --connect-timeout 3 --max-time 6 \
    --proxy "$STUDYAI_HTTP_PROXY" --output /dev/null --write-out '%{http_code}' \
    "${OMNIROUTE_BASE_URL%/}/models" 2>/dev/null || true)
  [[ "$status" =~ ^[1-4][0-9][0-9]$ ]]
}

if proxy_ready; then
  exit 0
fi
if ! sudo -n true 2>/dev/null; then
  echo "StudyAI Tailscale proxy: passwordless sudo is required to configure tailscaled." >&2
  exit 1
fi

# Keep stop/start in a detached root shell: losing the terminal connection while
# replacing the daemon must not interrupt the recovery worker.
sudo -n sh -c "nohup /usr/bin/flock -n /run/lock/studyai-tailscale-proxy.lock /bin/sh -c 'pkill -KILL -x tailscaled 2>/dev/null || true; sleep 1; exec /usr/sbin/tailscaled --tun=userspace-networking --socks5-server=127.0.0.1:1055 --outbound-http-proxy-listen=127.0.0.1:1056 --state=\"$state_file\" --socket=\"$socket\"' </dev/null >/dev/null 2>&1 &"
for _ in {1..80}; do
  if proxy_ready; then
    exit 0
  fi
  sleep 0.25
done
echo "StudyAI Tailscale proxy: recovery worker did not open 127.0.0.1:1056." >&2
exit 1
