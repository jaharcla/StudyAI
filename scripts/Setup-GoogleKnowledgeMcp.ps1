param(
    [switch]$NoStart
)

$ErrorActionPreference = 'Stop'

$developer = @{
    Name = 'google-developer-knowledge'
    Url = 'https://developerknowledge.googleapis.com/mcp'
    Header = 'X-Goog-Api-Key'
    Secret = 'google-developer-knowledge-api-key'
}
$dataCommons = @{
    Name = 'google-data-commons'
    Url = 'https://api.datacommons.org/mcp'
    Header = 'X-API-Key'
    Secret = 'google-data-commons-api-key'
}
$proxyAddress = '127.0.0.1:8080'
$profileName = 'google-sources-readonly'
$hermesClient = 'google-hermes'
$hermesEnvName = 'MCPPROXY_GOOGLE_SOURCES_TOKEN'

function Invoke-McpProxy {
    param([string[]]$Arguments, [string]$Failure)
    $output = & $script:proxy.Source @Arguments 2>&1
    if ($LASTEXITCODE -ne 0) { throw $Failure }
    return ,$output
}

function Read-McpReply {
    param($Response)
    $raw = [string]$Response.Content
    if ($raw -match '(?m)^data:\s*(\{.*\})\s*$') { $raw = $Matches[1] }
    try { return ($raw | ConvertFrom-Json -ErrorAction Stop) }
    catch { throw 'MCP discovery returned an unreadable response.' }
}

function Get-McpTools {
    param([string]$Url, [string]$HeaderName, [string]$Secret, [string]$Label)
    $headers = @{ $HeaderName = $Secret; Accept = 'application/json, text/event-stream' }
    $initialize = @{
        jsonrpc = '2.0'; id = 1; method = 'initialize'
        params = @{
            protocolVersion = '2025-03-26'
            capabilities = @{}
            clientInfo = @{ name = 'google-mcp-local-setup'; version = '1.0' }
        }
    } | ConvertTo-Json -Depth 8 -Compress
    try {
        $response = Invoke-WebRequest -Method Post -Uri $Url -Headers $headers -ContentType 'application/json' -Body $initialize -TimeoutSec 30
        $session = $response.Headers['Mcp-Session-Id']
        if ($session) { $headers['MCP-Session-Id'] = $session }
        $headers['MCP-Protocol-Version'] = '2025-03-26'
        $notice = @{ jsonrpc = '2.0'; method = 'notifications/initialized' } | ConvertTo-Json -Compress
        $null = Invoke-WebRequest -Method Post -Uri $Url -Headers $headers -ContentType 'application/json' -Body $notice -TimeoutSec 30
        $list = @{ jsonrpc = '2.0'; id = 2; method = 'tools/list'; params = @{} } | ConvertTo-Json -Compress
        $response = Invoke-WebRequest -Method Post -Uri $Url -Headers $headers -ContentType 'application/json' -Body $list -TimeoutSec 30
        $reply = Read-McpReply $response
        if (-not $reply.result.tools) { throw 'No tools returned.' }
        $names = @($reply.result.tools | ForEach-Object { [string]$_.name })
        Write-Host "${Label}: discovered $($names.Count) tools: $($names -join ', ')"
        return $names
    }
    catch {
        $status = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
        if ($status -in @(401, 403)) { throw "$Label rejected its stored credential (HTTP $status)." }
        throw "$Label read-only MCP discovery failed (HTTP $status). Secret values were suppressed."
    }
}

function Set-HermesMcpEntry {
    param([string]$Path, [string]$TokenVariable)
    $content = if (Test-Path -LiteralPath $Path) { @(Get-Content -LiteralPath $Path) } else { @() }
    $start = -1
    $end = $content.Count
    for ($i = 0; $i -lt $content.Count; $i++) {
        if ($content[$i] -match '^mcp_servers:\s*$') { $start = $i; break }
    }
    if ($start -ge 0) {
        for ($i = $start + 1; $i -lt $content.Count; $i++) {
            if ($content[$i] -match '^\S' -and $content[$i] -notmatch '^#') { $end = $i; break }
        }
    }
    $serverStart = -1
    $serverEnd = $end
    if ($start -ge 0) {
        for ($i = $start + 1; $i -lt $end; $i++) {
            if ($content[$i] -match '^  google-sources:\s*$') { $serverStart = $i; break }
        }
        if ($serverStart -ge 0) {
            for ($i = $serverStart + 1; $i -lt $end; $i++) {
                if ($content[$i] -match '^  [A-Za-z0-9_.-]+:\s*$') { $serverEnd = $i; break }
            }
        }
    }
    $entry = @(
        '  google-sources:'
        '    url: "http://127.0.0.1:8080/mcp"'
        '    headers:'
        ('      X-API-Key: "${' + $TokenVariable + '}"')
        '    connect_timeout: 30'
    )
    $lines = [System.Collections.Generic.List[string]]::new()
    foreach ($line in $content) { $lines.Add($line) }
    if ($serverStart -ge 0) {
        for ($i = $serverEnd - 1; $i -ge $serverStart; $i--) { $lines.RemoveAt($i) }
        $insertAt = $serverStart
    } elseif ($start -ge 0) {
        $insertAt = $end
    } else {
        $lines.Add('mcp_servers:')
        $insertAt = $lines.Count
    }
    for ($i = $entry.Count - 1; $i -ge 0; $i--) { $lines.Insert($insertAt, $entry[$i]) }
    if (Test-Path -LiteralPath $Path) {
        Copy-Item -LiteralPath $Path -Destination "$Path.bak-$(Get-Date -Format yyyyMMdd-HHmmss)" -ErrorAction Stop
    }
    Set-Content -LiteralPath $Path -Value $lines.ToArray() -Encoding utf8
}

$script:proxy = Get-Command mcpproxy -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $script:proxy) { throw 'MCPProxy is required. Install it before running this script.' }
$codex = Get-Command codex -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $codex) { throw 'Codex CLI is required.' }

foreach ($server in @($developer, $dataCommons)) {
    $storedSecret = & $script:proxy.Source secrets get $server.Secret --masked=false 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $storedSecret) {
        Write-Host "Enter the $($server.Name) API key in MCPProxy's masked prompt."
        & $script:proxy.Source secrets set $server.Secret
        if ($LASTEXITCODE -ne 0) { throw 'Could not store the API key in Windows Credential Manager.' }
    }
}

$upstreamOutput = Invoke-McpProxy @('upstream', 'list', '-o', 'json') 'Could not inspect configured MCPProxy upstreams.'
$upstreamJson = ($upstreamOutput | Out-String) | ConvertFrom-Json
$upstreams = if ($upstreamJson -is [array]) { $upstreamJson } elseif ($upstreamJson.servers) { @($upstreamJson.servers) } elseif ($upstreamJson.mcpServers) { @($upstreamJson.mcpServers) } else { @() }
foreach ($server in @($developer, $dataCommons)) {
    $existing = @($upstreams | Where-Object { $_.name -eq $server.Name })
    if ($existing.Count -gt 0) {
        if ($existing[0].url -ne $server.Url) { throw "MCPProxy already has a different upstream named $($server.Name); leaving it untouched." }
        continue
    }
    $headerReference = "$($server.Header): `${keyring:$($server.Secret)}"
    $null = Invoke-McpProxy @('upstream', 'add', $server.Name, $server.Url, '--header', $headerReference, '--if-not-exists', '--trust-mode', 'scan') 'Could not register the Google MCP upstream.'
}

if (-not $NoStart) {
    $existingListener = Get-NetTCPConnection -State Listen -LocalPort 8080 -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($existingListener) {
        $listenerProcess = Get-CimInstance Win32_Process -Filter "ProcessId = $($existingListener.OwningProcess)" -ErrorAction SilentlyContinue
        if (-not $listenerProcess -or $listenerProcess.CommandLine -notmatch '(?i)mcpproxy.*serve.*--require-mcp-auth') {
            throw 'Port 8080 is already in use and MCP authentication cannot be confirmed. No listener settings were changed.'
        }
    } else {
        $logDir = Join-Path $env:LOCALAPPDATA 'MCPProxy\logs'
        New-Item -ItemType Directory -Path $logDir -Force | Out-Null
        $proxyExe = $script:proxy.Source
        $process = Start-Process -FilePath $proxyExe -ArgumentList @('serve', '--listen', $proxyAddress, '--require-mcp-auth') -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $logDir 'google-mcp-setup.out.log') -RedirectStandardError (Join-Path $logDir 'google-mcp-setup.err.log')
        $deadline = (Get-Date).AddSeconds(30)
        do {
            Start-Sleep -Milliseconds 500
            $existingListener = Get-NetTCPConnection -State Listen -LocalPort 8080 -ErrorAction SilentlyContinue | Select-Object -First 1
        } until ($existingListener -or $process.HasExited -or (Get-Date) -gt $deadline)
        if (-not $existingListener) { throw 'MCPProxy did not start on loopback port 8080. See its local log files.' }
        Write-Host "MCPProxy started on $proxyAddress (authenticated, loopback only)."
    }
}

if (-not $NoStart) {
    foreach ($server in @($developer, $dataCommons)) {
        $headerReference = "$($server.Header): `${keyring:$($server.Secret)}"
        $null = Invoke-McpProxy @('upstream', 'patch', $server.Name, '--header', $headerReference) 'Could not apply the MCPProxy keyring reference to the upstream.'
    }
}

foreach ($server in @($developer, $dataCommons)) {
    $keyOutput = & $script:proxy.Source secrets get $server.Secret --masked=false 2>$null
    if ($LASTEXITCODE -ne 0) { throw "Could not read the stored $($server.Name) key from Windows Credential Manager." }
    $key = ($keyOutput | Out-String).Trim()
    if (-not $key) { throw "The stored $($server.Name) key is empty." }
    try {
        $null = Get-McpTools -Url $server.Url -HeaderName $server.Header -Secret $key -Label $server.Name
    }
    catch {
        if ($_.Exception.Message -notmatch 'rejected its stored credential \(HTTP (401|403)\)') { throw }
        Write-Host "$($server.Name) rejected its stored key. Enter a rotated key in MCPProxy's masked prompt."
        & $script:proxy.Source secrets set $server.Secret
        if ($LASTEXITCODE -ne 0) { throw 'Could not store the rotated key in Windows Credential Manager.' }
        $keyOutput = & $script:proxy.Source secrets get $server.Secret --masked=false 2>$null
        if ($LASTEXITCODE -ne 0) { throw 'Could not read the rotated key from Windows Credential Manager.' }
        $key = ($keyOutput | Out-String).Trim()
        $null = Get-McpTools -Url $server.Url -HeaderName $server.Header -Secret $key -Label $server.Name
    }
    $key = $null
}

if (-not $NoStart) {
    foreach ($server in @($developer, $dataCommons)) {
        $null = Invoke-McpProxy @('review', 'fetch', $server.Name) 'Could not fetch upstream tool definitions for review.'
        $scan = Invoke-McpProxy @('security', 'scan', $server.Name) 'MCPProxy security scanning failed.'
        $scan | ForEach-Object { Write-Host $_ }
        $show = Invoke-McpProxy @('review', 'show', $server.Name) 'Could not show the captured tool review.'
        $show | ForEach-Object { Write-Host $_ }
        $approval = Read-Host "Approve the displayed $($server.Name) tools after reviewing them? [y/N]"
        if ($approval -match '^(y|yes)$') {
            $null = Invoke-McpProxy @('review', 'approve', $server.Name, '--yes') 'MCPProxy did not approve the reviewed tools.'
        } else {
            throw "MCPProxy kept $($server.Name) quarantined. Rerun this script to continue after review."
        }
    }

    $profileList = (Invoke-McpProxy @('profile', 'list', '-o', 'json') 'Could not inspect MCPProxy profiles.' | Out-String) | ConvertFrom-Json
    $profileItems = if ($profileList -is [array]) { $profileList } elseif ($profileList.profiles) { @($profileList.profiles) } else { @() }
    $existingProfile = @($profileItems | Where-Object { $_.name -eq $profileName })
    if ($existingProfile.Count -eq 0) {
        $null = Invoke-McpProxy @('profile', 'create', $profileName, '--servers', "$($developer.Name),$($dataCommons.Name)", '--max-tier', 'read', '--unannotated', 'deny', '--management-tools', 'off', '--code-execution', 'off', '--title', 'Google sources (read-only)', '--description', 'Google Developer Knowledge and Data Commons read-only tools.') 'Could not create the restricted Google read-only profile.'
    } else {
        $profileDetails = (Invoke-McpProxy @('profile', 'show', $profileName, '--effective', '-o', 'json') 'Could not verify the existing Google read-only profile.' | Out-String) | ConvertFrom-Json
        $profileText = $profileDetails | ConvertTo-Json -Depth 12 -Compress
        if ($profileText -notmatch 'google-developer-knowledge' -or $profileText -notmatch 'google-data-commons' -or $profileText -notmatch '"max_tier":"read"' -or $profileText -notmatch '"management_tools":"off"' -or $profileText -notmatch '"code_execution":"off"' -or $profileText -notmatch '"unannotated":"deny"') {
            throw 'An existing profile named google-sources-readonly does not match the requested restrictions; leaving it untouched.'
        }
    }

    $codexConnect = Invoke-McpProxy @('connect', 'codex', '--profile', $profileName, '--lock', '--name', 'google-sources') 'Could not register MCPProxy in Codex.'
    Write-Host 'Codex was registered with an authenticated, profile-locked MCPProxy connector.'

    $hermesHome = if ($env:HERMES_HOME) { $env:HERMES_HOME } else { Join-Path $env:LOCALAPPDATA 'hermes' }
    $hermesConfig = Join-Path $hermesHome 'config.yaml'
    if (-not (Test-Path -LiteralPath $hermesConfig)) { throw 'Active Hermes config.yaml was not found.' }
    $hermesToken = $null
    $existingTokenLine = if (Test-Path (Join-Path $hermesHome '.env')) { Select-String -Path (Join-Path $hermesHome '.env') -Pattern "^$hermesEnvName=(.*)$" | Select-Object -Last 1 } else { $null }
    if ($existingTokenLine) {
        $hermesToken = $existingTokenLine.Matches[0].Groups[1].Value.Trim('"')
    } else {
        $clientOutput = Invoke-McpProxy @('client', 'add', $hermesClient, '--display-name', 'Hermes Google sources', '--profile', $profileName, '--lock') 'Could not create a scoped Hermes credential.'
        $clientText = $clientOutput | Out-String
        if ($clientText -notmatch '(mcp_cli_[A-Za-z0-9_-]+)') { throw 'MCPProxy did not return a client credential; it was not written to Hermes.' }
        $hermesToken = $Matches[1]
    }
    $hermesEnvPath = Join-Path $hermesHome '.env'
    $envLines = if (Test-Path -LiteralPath $hermesEnvPath) { Get-Content -LiteralPath $hermesEnvPath } else { @() }
    $envLines = @($envLines | Where-Object { $_ -notmatch "^$hermesEnvName=" }) + "$hermesEnvName=$hermesToken"
    if (Test-Path -LiteralPath $hermesEnvPath) { Copy-Item -LiteralPath $hermesEnvPath -Destination "$hermesEnvPath.bak-$(Get-Date -Format yyyyMMdd-HHmmss)" }
    Set-Content -LiteralPath $hermesEnvPath -Value $envLines -Encoding utf8
    Set-HermesMcpEntry -Path $hermesConfig -TokenVariable $hermesEnvName
    $gatewayTools = @(Get-McpTools -Url "http://$proxyAddress/mcp" -HeaderName 'X-API-Key' -Secret $hermesToken -Label 'MCPProxy local gateway')
    if (-not ($gatewayTools -match 'google_developer_knowledge|google-data-commons|data_commons')) {
        throw 'The authenticated local gateway did not return the Google tools through the read-only profile.'
    }
    $hermesToken = $null

    Write-Host 'Setup finished. Restart Hermes and Codex, then confirm the google-sources tools appear.'
}
