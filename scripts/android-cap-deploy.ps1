param(
  [ValidateSet('angular', 'badge')]
  [string]$Target = 'angular',
  [switch]$Release,
  [switch]$SkipInstall,
  [string]$DeviceSerial = ''
)

$ErrorActionPreference = 'Stop'
$appDir = Split-Path -Parent $PSScriptRoot
$sharedScript = Resolve-Path (Join-Path $appDir '..\lemon-universal\packages\mobile-shell\scripts\build-capacitor-apk.ps1')

$env:LEMON_QUICK_CAP_TARGET = $Target
$buildCmd = if ($Target -eq 'badge') { 'npm run badge:mobile:build' } else { 'npm run build' }
$apkName = if ($Target -eq 'badge') {
  if ($Release) { 'lemon-quick-badge-release-unsigned.apk' } else { 'lemon-quick-badge-debug.apk' }
} else {
  if ($Release) { 'lemon-quick-release-unsigned.apk' } else { 'lemon-quick-debug.apk' }
}

$params = @{
  AppDir       = $appDir
  AppId        = 'stack.lemon.quick'
  BuildCommand = $buildCmd
  ApkOutName   = $apkName
  Release      = [bool]$Release
  Install      = (-not $SkipInstall -and -not $Release)
}
if ($DeviceSerial) { $params.DeviceSerial = $DeviceSerial }

& $sharedScript @params
exit $LASTEXITCODE
