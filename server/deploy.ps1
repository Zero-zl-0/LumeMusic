# Run from Windows PowerShell with OpenSSH installed. No password parameters or saved SSH credentials.
param(
    [Parameter(Mandatory)][ValidatePattern('^[a-zA-Z0-9_][a-zA-Z0-9_.-]*@[a-zA-Z0-9][a-zA-Z0-9.-]*$')][string]$Target,
    [Parameter(Mandatory)][ValidatePattern('^([a-zA-Z0-9][a-zA-Z0-9-]*\.)+[a-zA-Z]{2,63}$')][string]$Domain,
    [ValidateRange(1,65535)][int]$Port=22,
    [switch]$ExistingProxy
)
$ErrorActionPreference='Stop'
$dir='lumemusic-sync'
function Invoke-LumeRemote([string]$Command) {
    & ssh -p $Port $Target $Command
    if ($LASTEXITCODE -ne 0) { throw 'Remote command failed. Check SSH, Docker Compose v2 and server ports.' }
}
Invoke-LumeRemote "set -eu; docker compose version; docker info >/dev/null; command -v openssl >/dev/null; umask 077; mkdir -p $dir; cd $dir; test ! -L .env; if test -f .env; then grep -Fxq 'LUME_DOMAIN=$Domain' .env; else echo 'LUME_DOMAIN=$Domain' > .env; printf 'LUME_INVITE=' >> .env; openssl rand -hex 20 >> .env; fi"
$files = 'service.mjs','compose.yaml','Dockerfile','.dockerignore','Caddyfile' | ForEach-Object { Join-Path $PSScriptRoot $_ }
& scp -P $Port @files "${Target}:$dir/"

if ($LASTEXITCODE -ne 0) { throw 'Failed to upload server files.' }
$profile = if ($ExistingProxy) { '' } else { '--profile https' }
Invoke-LumeRemote "cd $dir && docker compose $profile up -d --build --wait && docker compose ps"
Write-Output "Invite is stored in ~/$dir/.env on the server. Keep this file private."
if ($ExistingProxy) {
    Write-Output "Configure the existing HTTPS proxy for $Domain to 127.0.0.1:8787, overwrite X-Real-IP, and allow 13 MiB bodies."
} else {
    for ($i = 0; $i -lt 15; $i++) {
        try {
            $check = Invoke-RestMethod -Uri "https://$Domain/v1/health" -TimeoutSec 5 -MaximumRedirection 0
            if ($check.ok) { Write-Output "Ready: https://$Domain"; return }
        } catch { Start-Sleep -Seconds 4 }
    }
    throw 'HTTPS health check failed. Check DNS, firewall and Caddy logs.'
}
