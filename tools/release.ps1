<#
.SYNOPSIS
  LumeMusic 一键修改版本号、提交改动、打标签并推送到 GitHub 的发布脚本。

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\release.ps1
  powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\release.ps1 -Version 0.3.3 -Message "发现音乐接入平台推荐歌单"
  powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\release.ps1 -Version 0.3.3 -DryRun
#>
[CmdletBinding()]
param(
  [string]$Version,
  [string]$Message,
  [string]$ReleaseTitle,
  [string]$Remote = 'origin',
  [string]$Branch,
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
    [string[]]$Args,
    [switch]$AllowFailure
  )
  $prevPref = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $raw = & git -C $RepoRoot @Args 2>&1
    $code = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $prevPref
  }
  $text = (($raw | ForEach-Object { $_.ToString() }) -join "`n")
  if (-not $AllowFailure -and $code -ne 0) {
    throw "git $($Args -join ' ') 执行失败 (exit $code)`n$($text.Trim())"
  }
  return [pscustomobject]@{
    ExitCode  = $code
    Output    = $text.Trim()
    RawOutput = $text.TrimEnd()
  }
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
if (-not $Branch) {
  $Branch = (Invoke-Git -Args @('rev-parse', '--abbrev-ref', 'HEAD')).Output
}
if (-not $Branch -or $Branch -eq 'HEAD') {
  throw '当前处于游离 HEAD 状态，请先切换到目标分支（如 main），或用 -Branch 指定分支。'
}

Write-Host "仓库目录: $RepoRoot"
Write-Host "当前分支: $Branch"
Write-Host "当前版本: $currentVersion"

if ([string]::IsNullOrWhiteSpace($Version)) {
  $Version = Read-Host "请输入新版本号（例如 0.3.3 或 v0.3.3）"
}
$Version = $Version.Trim()
if ($Version -match '^[vV](.+)$') {
  $Version = $Matches[1]
}
if ($Version -notmatch '^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$') {
  throw "版本号格式无效：'$Version'。请使用类似 0.3.3 的语义化版本号。"
}
$Tag = "v$Version"

# 检查标签是否已存在
$localTag = Invoke-Git -Args @('rev-parse', '-q', '--verify', "refs/tags/$Tag") -AllowFailure
if ($localTag.ExitCode -eq 0) {
  throw "本地标签 $Tag 已存在。如确需重建，请先手动执行：git tag -d $Tag"
}

$remoteCheck = Invoke-Git -Args @('ls-remote', '--tags', $Remote, "refs/tags/$Tag") -AllowFailure
if ($remoteCheck.ExitCode -eq 0 -and -not [string]::IsNullOrWhiteSpace($remoteCheck.Output)) {
  throw "远程仓库 $Remote 已存在标签 $Tag。请更换版本号或先在远程删除旧标签。"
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

Write-Step "推送分支 $Branch 与标签 $Tag 到 $Remote"
$pushArgs = @('push', $Remote, $Branch, $Tag)
$prevPref = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try {
  & git -C $RepoRoot @pushArgs
  $pushCode = $LASTEXITCODE
} finally {
  $ErrorActionPreference = $prevPref
}
if ($pushCode -ne 0) {
  throw "推送失败 (exit $pushCode)。本地提交和标签 $Tag 已保留，排查网络或凭据后可手动执行：git push $Remote $Branch $Tag"
}

Write-Host "`n发布完成！" -ForegroundColor Green
Write-Host "  Release : https://github.com/Zero-zl-0/LumeMusic/releases/tag/$Tag"
Write-Host "  Actions : https://github.com/Zero-zl-0/LumeMusic/actions"
