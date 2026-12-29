param(
  [switch]$Uninstall,
  [int]$Minutes = 5
)

$ErrorActionPreference = "Stop"
$TaskName = "MonevBot-AntigravitySync"
$ProjectDir = (Resolve-Path "$PSScriptRoot\..").Path

if ($Uninstall) {
  schtasks.exe /Delete /TN $TaskName /F 2>$null | Out-Null
  Write-Output "Scheduled Task '$TaskName' telah dihapus."
  exit 0
}

$VbsPath = Join-Path $ProjectDir "scripts\run-antigravity-sync-hidden.vbs"
$VbsContent = @"
Set WshShell = CreateObject("WScript.Shell")
WshShell.CurrentDirectory = "$ProjectDir"
WshShell.Run "cmd.exe /c npx.cmd tsx --env-file=.env scripts/sync-antigravity.ts", 0, False
"@
Set-Content -Path $VbsPath -Value $VbsContent -Encoding ASCII

schtasks.exe /Create /TN $TaskName /SC MINUTE /MO $Minutes /TR "wscript.exe `"$VbsPath`"" /F
if ($LASTEXITCODE -ne 0) {
  Write-Error "Gagal mendaftarkan Scheduled Task '$TaskName'."
  exit 1
}

Write-Output "✅ Scheduled Task '$TaskName' aktif (auto-sync silent tiap $Minutes menit tanpa popup)."
