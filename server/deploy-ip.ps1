# Fresh Debian 12 VPS only. SSH handles host key verification and authentication.
param(
    [Parameter(Mandatory)][string]$Ip,
    [ValidateRange(1,65535)][int]$Port=22,
    [switch]$AcceptLetsEncryptTos,
    [switch]$ResumeRenewal,
    [switch]$UpdateApi
)
$ErrorActionPreference = 'Stop'
$address = $null
if (-not [Net.IPAddress]::TryParse($Ip, [ref]$address) -or
    $address.AddressFamily -ne [System.Net.Sockets.AddressFamily]::InterNetwork -or
    $address.ToString() -cne $Ip) { throw 'Expected a canonical public IPv4 address.' }
if ($ResumeRenewal -and $UpdateApi) { throw 'Use one operation at a time.' }
if (-not $ResumeRenewal -and -not $UpdateApi -and -not $AcceptLetsEncryptTos) {
    throw 'Read https://letsencrypt.org/repository/ and pass -AcceptLetsEncryptTos to request a certificate.'
}
$target = "root@$Ip"
if ($ResumeRenewal) {
    $remote = @(
        'set -eu'
        "grep -Fxq '$Ip' ~/lumemusic-sync/.ip-install"
        'test -s /etc/systemd/system/lumemusic-renew.timer'
        'test -s /etc/systemd/system/lumemusic-renew.service'
        'test -s /etc/letsencrypt/live/lumemusic-ip/fullchain.pem'
        'systemctl daemon-reload'
        'systemctl enable --now lumemusic-renew.timer'
        'systemctl is-active lumemusic-renew.timer'
        'systemctl list-timers --no-pager lumemusic-renew.timer'
        'systemctl start lumemusic-renew.service || { journalctl -u lumemusic-renew.service -n 20 --no-pager; exit 1; }'
        "curl -fsS --max-time 10 --connect-to ${Ip}:443:127.0.0.1:443 https://$Ip/v1/health"
        'echo'
    ) -join '; '
} else {
    $name = 'lume-upload-' + [Guid]::NewGuid().ToString('N') + '.tar.gz'
    $archive = Join-Path ([IO.Path]::GetTempPath()) $name
    try {
        & tar.exe -czf $archive -C $PSScriptRoot service.mjs Dockerfile .dockerignore compose.yaml install-ip.sh
        if ($LASTEXITCODE -ne 0) { throw 'Failed to package the service.' }
        & scp.exe -P $Port -o ConnectTimeout=12 $archive ("{0}:{1}" -f $target,$name)
        if ($LASTEXITCODE -ne 0) { throw 'Upload failed. Check SSH access and the host key.' }
    } finally {
        if (Test-Path -LiteralPath $archive) { Remove-Item -LiteralPath $archive }
    }
    # Windows PowerShell 5.1 drops embedded double quotes in native arguments.
    # Keep the sed expression single-quoted so the remote shell passes \r intact.
    $remote = 'set -eu; umask 077; stage=$(mktemp -d); tar -xzf {0} -C "$stage"; rm -f -- {0}; cd "$stage"; ' -f $name
    if ($UpdateApi) {
        $remote += @(
            "grep -Fxq '$Ip' ~/lumemusic-sync/.ip-install"
            "grep -Fxq 'LUME_DOMAIN=$Ip' ~/lumemusic-sync/.env"
            'install -m 0644 service.mjs Dockerfile .dockerignore compose.yaml ~/lumemusic-sync/'
            'cd ~/lumemusic-sync'
            'docker compose up -d --build --wait api'
        ) -join '; '
    } else {
        $remote += 'sed -i ''s/\r$//'' install-ip.sh; bash install-ip.sh {0}' -f $Ip
    }
}
& ssh.exe -p $Port -o ConnectTimeout=12 -o ServerAliveInterval=20 $target $remote
if ($LASTEXITCODE -ne 0) { throw 'Server setup failed. Review the preceding message before retrying.' }
$result = Invoke-RestMethod -Uri "https://$Ip/v1/health" -MaximumRedirection 0 -TimeoutSec 15
if ($result.ok -ne $true) { throw 'Unexpected health response.' }
Write-Output "Ready: https://$Ip"
Write-Output "Use the invitation button in the new client. Set LUME_SELF_SIGNUP=0 in the server .env to disable public signup and recreate the API container."
