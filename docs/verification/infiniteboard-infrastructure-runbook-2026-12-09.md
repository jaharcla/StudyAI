# InfiniteBoard infrastructure checkpoint

Date: 2026-12-09  
Prior job: `d1a1b63302384438ac11d2d6879ccf72`

## Codespace

- Repository: `jaharcla/InfiniteBoard`
- Existing Codespace: `infiniteboard-qv445vx5jx9g2xq5` (kept; no duplicate created)
- Devcontainer commit: `b637cae8f9ee9ddd102d7226b8964e4055b026bd`
- Changed only `.devcontainer/devcontainer.json`; added `ghcr.io/devcontainers/features/sshd:1`.
- The official feature reference uses major tag `:1`; its `version` option is documented as unused: https://github.com/devcontainers/features/blob/main/src/sshd/README.md
- The Codespace is still `Available` on `main`, with no uncommitted changes. Its rebuild has not run.
- Local GitHub CLI authentication is invalid, and its API request is blocked by the configured sandbox proxy. The GitHub MCP connector successfully committed and reread the file.

After `gh auth refresh -h github.com`, run this standard cached rebuild against the existing Codespace (do not use `--full`):

```powershell
gh codespace rebuild --codespace infiniteboard-qv445vx5jx9g2xq5 --repo jaharcla/InfiniteBoard
```

Then verify SSH and repository identity:

```powershell
gh codespace ssh --codespace infiniteboard-qv445vx5jx9g2xq5 --repo jaharcla/InfiniteBoard -- 'set -eu; test -x /usr/sbin/sshd; pgrep -x sshd >/dev/null; git -C /workspaces/InfiniteBoard remote get-url origin | grep -q "jaharcla/InfiniteBoard"; printf "sshd=ready repo=jaharcla/InfiniteBoard\n"'
```

GitHub documents rebuilds as preserving `/workspaces` content; cached rebuild also avoids discarding the container image cache: https://docs.github.com/en/codespaces/developing-in-a-codespace/rebuilding-the-container-in-a-codespace

## MCPProxy

- Installed MCPProxy: `v0.73.0`; existing config has 26 upstreams, and original plus dated backups remain in `C:\Users\Owner\.mcpproxy`.
- Initial startup failed because sandbox permissions denied access to `config.db` and log rotation. Starting through the managed approval path succeeded.
- Existing tunnel client owns port 8080. MCPProxy is running on `127.0.0.1:8081`; `--require-mcp-auth` is enabled and the existing configured API key was not read or copied. Unauthenticated `POST /mcp` returned HTTP 401.
- Health at startup: 24 ready; `computer-control` error; `penpot` pending auth. The computer-control log identifies an incompatible dependency: `computer-control-mcp==0.3.18` pins `onnxruntime==1.22.0`, which has no wheel for the active `cp314` ABI. Penpot requires its normal OAuth login. No routes were removed or changed.
- Reconnect command, if needed:

```powershell
mcpproxy serve --listen 127.0.0.1:8081 --require-mcp-auth --log-to-file --log-level info
```

## Remaining gates

- `gh codespace rebuild` and exact-target `gh codespace ssh` await local GitHub CLI reauthentication; this session has no browser host and must not bypass the network sandbox.
- No InfiniteBoard MCP bridge was registered: remote SSH is not yet testable. After SSH works, test a namespaced bridge limited to Codespace status, repository-scoped terminal/files, and jobs; register it only after those tests. Use the existing authenticated GitHub connection/private transport; do not publish a shell endpoint.
- Repository inspection found only `.devcontainer`, `README.md`, and `AGENTS.md` at the root; no model-provider endpoint configuration was present. No paid inference or provider credentials were used. MCP upstream health is not evidence of model-provider connectivity.
