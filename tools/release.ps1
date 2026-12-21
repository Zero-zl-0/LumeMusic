<#
.SYNOPSIS
  LumeMusic 一键修改版本号、提交改动、打标签并推送到 GitHub 的发布脚本。

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\release.ps1
  powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\release.ps1 -Version 0.3.3 -Message "发现音乐接入平台推荐歌单"
  powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\release.ps1 -Version 0.3.3 -DryRun
  powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\release.ps1 -Version 0.5.3 -Resume
#>
[CmdletBinding()]
param(
  [string]$Version,
  [string]$Message,
  [string]$ReleaseTitle,
  [string]$Remote = 'origin',
  [string]$Branch,
  [switch]$Resume,
  [switch]$DryRun,
  [switch]$Yes
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Utf8NoBom = [System.Text.UTF8Encoding]::new($false)

function Write-Step([string]$Text) {
  Write-Host "`n==> $Text" -ForegroundColor Cyan
}

function Read-Utf8([string]$Path) {
  return [System.IO.File]::ReadAllText($Path, $Utf8NoBom)
}

function Write-Utf8([string]$Path, [string]$Content) {
  [System.IO.File]::WriteAllText($Path, $Content, $Utf8NoBom)
}

function Invoke-Git {
  param(
    [Parameter(Mandatory = $true)]
    [Alias('Args')]
    [string[]]$GitArguments,
    [switch]$AllowFailure
  )
  $prevPref = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $raw = & git -C $RepoRoot @GitArguments 2>&1
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $prevPref
  }
  $text = (($raw | ForEach-Object { $_.ToString() }) -join "`n")
  if (-not $AllowFailure -and $code -ne 0) {
    throw "git $($GitArguments -join ' ') 执行失败 (exit $code)`n$($text.Trim())"
  }
  return [pscustomobject]@{
    ExitCode  = $code
    Output    = $text.Trim()
    RawOutput = $text.TrimEnd()
  }
}

function Push-ReleaseRefs {
  Write-Step "一起推送 $Branch 和 $Tag 到 $Remote"
  # If either ref is rejected, leave both remote refs unchanged.
  & git -C $RepoRoot push --atomic --no-follow-tags $Remote "HEAD:refs/heads/$Branch" "refs/tags/${Tag}:refs/tags/$Tag"
  if ($LASTEXITCODE -ne 0) {
    throw "推送失败。本地提交和 $Tag 已保留，请检查网络和分支状态，解决后用 -Version $Version -Resume 续传。"
  }
  Write-Host "`n分支与标签已同步。安装包发布结果请查看 GitHub Actions。" -ForegroundColor Green
  Write-Host "  Release : https://github.com/Zero-zl-0/LumeMusic/releases/tag/$Tag"
  Write-Host "  Actions : https://github.com/Zero-zl-0/LumeMusic/actions"
}

function Replace-Once {
  param(
    [string]$Text,
    [string]$Pattern,
    [string]$Replacement,
    [string]$Label
  )
  $regex = [regex]::new($Pattern, [System.Text.RegularExpressions.RegexOptions]::Multiline)
  $matches = $regex.Matches($Text)
  if ($matches.Count -ne 1) {
    throw "更新 $Label 失败：预期匹配 1 处，实际匹配 $($matches.Count) 处。"
  }
  return $regex.Replace($Text, $Replacement, 1)
}

function Update-PackageJson([string]$Path, [string]$NewVersion) {
  $text = Read-Utf8 $Path
  return Replace-Once -Text $text `
    -Pattern '(?<=^\s*"version"\s*:\s*")[^"]+(?=")' `
    -Replacement $NewVersion `
    -Label 'package.json version'
}

function Update-PackageLock([string]$Path, [string]$NewVersion) {
  $text = Read-Utf8 $Path
  $updated = Replace-Once -Text $text `
    -Pattern '(?<=^\{\r?\n\s*"name"\s*:\s*"lumemusic",\r?\n\s*"version"\s*:\s*")[^"]+(?=")' `
    -Replacement $NewVersion `
    -Label 'package-lock.json 顶层 version'
  $updated = Replace-Once -Text $updated `
    -Pattern '(?<="packages"\s*:\s*\{\r?\n\s*""\s*:\s*\{\r?\n\s*"name"\s*:\s*"lumemusic",\r?\n\s*"version"\s*:\s*")[^"]+(?=")' `
    -Replacement $NewVersion `
    -Label 'package-lock.json packages[""] version'
  return $updated
}

function Update-CargoToml([string]$Path, [string]$NewVersion) {
  $text = Read-Utf8 $Path
  return Replace-Once -Text $text `
    -Pattern '(?<=^\[package\]\r?\nname\s*=\s*"lumemusic"\r?\nversion\s*=\s*")[^"]+(?=")' `
    -Replacement $NewVersion `
    -Label 'src-tauri/Cargo.toml version'
}

function Update-CargoLock([string]$Path, [string]$NewVersion) {
  $text = Read-Utf8 $Path
  return Replace-Once -Text $text `
    -Pattern '(?<=^\[\[package\]\]\r?\nname\s*=\s*"lumemusic"\r?\nversion\s*=\s*")[^"]+(?=")' `
    -Replacement $NewVersion `
    -Label 'src-tauri/Cargo.lock lumemusic version'
}

function Update-TauriConf([string]$Path, [string]$NewVersion) {
  $text = Read-Utf8 $Path
  return Replace-Once -Text $text `
    -Pattern '(?<="productName"\s*:\s*"LumeMusic",\r?\n\s*"version"\s*:\s*")[^"]+(?=")' `
    -Replacement $NewVersion `
    -Label 'src-tauri/tauri.conf.json version'
}

function Update-Readme([string]$Path, [string]$NewVersion, [string]$HeadingTitle) {
  $text = Read-Utf8 $Path
  $updated = Replace-Once -Text $text `
    -Pattern '(?<=^# LumeMusic )\d+\.\d+\.\d+(?:[-+][\w.-]+)?(?=\r?$)' `
    -Replacement $NewVersion `
    -Label 'README.md 标题版本'

  $unreleased = [regex]::new('^## 未发布\r?$', [System.Text.RegularExpressions.RegexOptions]::Multiline)
  if ($unreleased.IsMatch($updated)) {
    $section = if ([string]::IsNullOrWhiteSpace($HeadingTitle)) {
      "## $NewVersion"
    } else {
      "## $NewVersion $HeadingTitle"
    }
    $updated = $unreleased.Replace($updated, $section, 1)
  }
  return $updated
}

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  throw '未找到 git 命令，请先安装 Git 并加入 PATH。'
}

$packageJsonPath = Join-Path $RepoRoot 'package.json'
$packageLockPath = Join-Path $RepoRoot 'package-lock.json'
$cargoTomlPath   = Join-Path $RepoRoot 'src-tauri\Cargo.toml'
$cargoLockPath   = Join-Path $RepoRoot 'src-tauri\Cargo.lock'
$tauriConfPath   = Join-Path $RepoRoot 'src-tauri\tauri.conf.json'
$readmePath      = Join-Path $RepoRoot 'README.md'

foreach ($required in @($packageJsonPath, $packageLockPath, $cargoTomlPath, $cargoLockPath, $tauriConfPath, $readmePath)) {
  if (-not (Test-Path -LiteralPath $required)) {
    throw "缺少预期文件：$required"
  }
}

$currentVersion = (Read-Utf8 $packageJsonPath | ConvertFrom-Json).version
$activeBranch = (Invoke-Git -Args @('rev-parse', '--abbrev-ref', 'HEAD')).Output
if (-not $Branch) {
  $Branch = $activeBranch
}
if (-not $Branch -or $Branch -eq 'HEAD') {
  throw '当前处于游离 HEAD 状态，请先切换到目标分支（如 main），或用 -Branch 指定分支。'
}
if ($activeBranch -ne 'HEAD' -and $activeBranch -cne $Branch) {
  throw "当前分支是 $activeBranch，请先切换到要发布的分支 $Branch。"
}
Invoke-Git -Args @('check-ref-format', '--branch', $Branch) | Out-Null
if ($Remote.StartsWith('-')) { throw '远程仓库名称无效。' }

Write-Host "仓库目录: $RepoRoot"
Write-Host "当前分支: $Branch"
Write-Host "当前版本: $currentVersion"

if ($Resume -and [string]::IsNullOrWhiteSpace($Version)) { $Version = $currentVersion }
if ([string]::IsNullOrWhiteSpace($Version)) {
  $Version = Read-Host "请输入新版本号（例如 0.3.3 或 v0.3.3）"
}
$Version = $Version.Trim()
if ($Version -match '^[vV](.+)$') {
  $Version = $Matches[1]
}
if ($Version -notmatch '^[0-9]+\.[0-9]+\.[0-9]+$') {
  throw "当前发布工作流仅支持稳定版本，请使用类似 0.5.3 的版本号。"
}
$Tag = "v$Version"

# Check both refs before editing files. A failed network check must abort the release.
Write-Step "检查远端 $Branch 和 $Tag"
$refs = (Invoke-Git -Args @('ls-remote', '--refs', $Remote, "refs/heads/$Branch", "refs/tags/$Tag")).Output
$remoteBranch = $null
$remoteTag = $null
foreach ($line in ($refs -split "`n")) {
  if (-not $line) { continue }
  $hash, $ref = $line -split '\s+', 2
  if ($ref -ceq "refs/heads/$Branch") { $remoteBranch = $hash }
  if ($ref -ceq "refs/tags/$Tag") { $remoteTag = $hash }
}
if ($remoteBranch) {
  $included = Invoke-Git -Args @('merge-base', '--is-ancestor', $remoteBranch, 'HEAD') -AllowFailure
  if ($included.ExitCode -ne 0) {
    throw "当前 HEAD 尚未包含远端 $Remote/$Branch 的最新提交。请先拉取并合并远端改动，再重新运行脚本。"
  }
}

$localTag = Invoke-Git -Args @('rev-parse', '-q', '--verify', "refs/tags/$Tag") -AllowFailure
if ($Resume) {
  if ($localTag.ExitCode -ne 0 -or $Version -cne $currentVersion) {
    throw "续传需要本地已有标签 $Tag，且与当前项目版本 $currentVersion 一致。"
  }
  if ($remoteTag -and $remoteTag -cne $localTag.Output) {
    throw "远端 $Tag 与本地标签不同。为保留已发布版本，已停止推送。"
  }
  $tagCommit = (Invoke-Git -Args @('rev-parse', '--verify', "refs/tags/$Tag^{}")).Output
  $tagPackage = (Invoke-Git -Args @('show', "refs/tags/${Tag}:package.json")).Output | ConvertFrom-Json
  $included = Invoke-Git -Args @('merge-base', '--is-ancestor', $tagCommit, 'HEAD') -AllowFailure
  if ($included.ExitCode -ne 0 -or $tagPackage.version -cne $Version) {
    throw "当前分支未包含对应版本的发布提交 $Tag，无法续传。"
  }
  if ((Invoke-Git -Args @('status', '--porcelain')).Output) {
    throw '续传仅推送已提交的内容，请先处理工作区中的未提交改动。'
  }
  Write-Host "复用已有标签 $Tag ($tagCommit)，保留原来的版本号和发布提交。"
  if ($DryRun) { Write-Step '续传预览完成，未推送。'; exit 0 }
  if (-not $Yes) {
    $confirm = (Read-Host "确认续传当前分支 $Branch 和已有标签 $Tag 到 $Remote？(y/N)").Trim()
    if ($confirm -notin @('y', 'Y', 'yes', 'YES')) { exit 0 }
  }
  Push-ReleaseRefs
  exit 0
}
if ($localTag.ExitCode -eq 0) {
  throw "本地标签 $Tag 已存在。若上次推送中断，请使用 -Version $Version -Resume 续传。"
}
if ($remoteTag) {
  throw "远程仓库 $Remote 已存在标签 $Tag，请更换版本号。"
}

$hasUnreleased = [regex]::IsMatch(
  (Read-Utf8 $readmePath),
  '^## 未发布\r?$',
  [System.Text.RegularExpressions.RegexOptions]::Multiline
)
if ($hasUnreleased -and [string]::IsNullOrWhiteSpace($ReleaseTitle) -and -not $Yes) {
  $ReleaseTitle = (Read-Host "检测到 README.md 有「## 未发布」，请输入 $Version 小节标题（留空则直接写 ## $Version）").Trim()
}

if ([string]::IsNullOrWhiteSpace($Message)) {
  if ($Yes) {
    $Message = "发布 $Tag"
  } else {
    $inputMsg = (Read-Host "请输入提交说明（留空默认：发布 $Tag）").Trim()
    $Message = if ($inputMsg) { $inputMsg } else { "发布 $Tag" }
  }
}

# 检查 git user.name / user.email，缺失时提醒（沿用仓库最近一次提交或要求输入）
$gitName  = (Invoke-Git -Args @('config', 'user.name') -AllowFailure).Output
$gitEmail = (Invoke-Git -Args @('config', 'user.email') -AllowFailure).Output
$commitIdentityArgs = @()
if (-not $gitName -or -not $gitEmail) {
  $fallbackName  = (Invoke-Git -Args @('log', '-1', '--format=%an') -AllowFailure).Output
  $fallbackEmail = (Invoke-Git -Args @('log', '-1', '--format=%ae') -AllowFailure).Output
  if ($fallbackName -and $fallbackEmail) {
    Write-Host "提示：当前未配置 git user.name / user.email，本次提交将沿用最近提交者 $fallbackName <$fallbackEmail>。" -ForegroundColor Yellow
    $commitIdentityArgs = @('-c', "user.name=$fallbackName", '-c', "user.email=$fallbackEmail")
  } else {
    throw '未配置 git user.name 或 user.email，请先执行 git config user.name / git config user.email。'
  }
}

Write-Step "预览发布计划"
Write-Host "  版本变更 : $currentVersion -> $Version"
Write-Host "  目标标签 : $Tag"
Write-Host "  提交说明 : $Message"
Write-Host "  推送目标 : $Remote $Branch + $Tag"
$statusBefore = (Invoke-Git -Args @('status', '--short')).RawOutput
if ($statusBefore) {
  Write-Host "  当前已有未提交改动："
  $statusBefore -split "`r?`n" | ForEach-Object { if ($_) { Write-Host "    $_" } }
}

# 预先计算全部文件内容，避免只改了一半失败
$planned = [ordered]@{
  $packageJsonPath = Update-PackageJson -Path $packageJsonPath -NewVersion $Version
  $packageLockPath = Update-PackageLock -Path $packageLockPath -NewVersion $Version
  $cargoTomlPath   = Update-CargoToml   -Path $cargoTomlPath   -NewVersion $Version
  $cargoLockPath   = Update-CargoLock   -Path $cargoLockPath   -NewVersion $Version
  $tauriConfPath   = Update-TauriConf   -Path $tauriConfPath   -NewVersion $Version
  $readmePath      = Update-Readme      -Path $readmePath      -NewVersion $Version -HeadingTitle $ReleaseTitle
}

if ($DryRun) {
  Write-Step 'DryRun 模式：所有版本替换校验通过，未写入文件，也未执行提交和推送。'
  exit 0
}

if (-not $Yes) {
  $confirm = (Read-Host "`n确认修改版本号、提交改动、创建 $Tag 并推送到 $Remote？(y/N)").Trim()
  if ($confirm -notin @('y', 'Y', 'yes', 'YES')) {
    Write-Host '已取消操作，未修改任何文件。' -ForegroundColor Yellow
    exit 0
  }
}

Write-Step "写入版本号 $Version"
foreach ($entry in $planned.GetEnumerator()) {
  Write-Utf8 -Path $entry.Key -Content $entry.Value
  $rel = $entry.Key.Substring($RepoRoot.Length + 1)
  Write-Host "  已更新 $rel"
}

Write-Step '暂存并提交改动'
Invoke-Git -Args @('add', '-A') | Out-Null
$staged = (Invoke-Git -Args @('diff', '--cached', '--stat')).Output
if ([string]::IsNullOrWhiteSpace($staged)) {
  throw '没有检测到任何需要提交的改动。'
}
Write-Host $staged

$commitArgs = @() + $commitIdentityArgs + @('commit', '-m', $Message)
$commitRes = Invoke-Git -Args $commitArgs
Write-Host $commitRes.Output

Write-Step "创建附注标签 $Tag"
Invoke-Git -Args (@() + $commitIdentityArgs + @('tag', '-a', $Tag, '-m', "LumeMusic $Version")) | Out-Null
Write-Host "  已创建标签 $Tag"

Push-ReleaseRefs
