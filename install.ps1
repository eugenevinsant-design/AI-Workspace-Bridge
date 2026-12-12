[CmdletBinding()]
param([switch]$SkipTests)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$extension = Join-Path $root 'vscode-extension'
$browser = Join-Path $root 'browser-extension'
foreach ($name in @('node', 'npm', 'npx', 'code')) {
  if (-not (Get-Command $name -ErrorAction SilentlyContinue)) { throw "Required command missing: $name" }
}
Push-Location $extension
try {
  if (-not $SkipTests) { npm test; if ($LASTEXITCODE -ne 0) { throw 'Tests failed' } }
  $version = (Get-Content package.json -Raw | ConvertFrom-Json).version
  $vsix = Join-Path $extension "ai-workspace-bridge-$version.vsix"
  npx --yes @vscode/vsce package --skip-license --out "$vsix"
  if ($LASTEXITCODE -ne 0) { throw 'Packaging failed' }
  code --install-extension "$vsix" --force
  if ($LASTEXITCODE -ne 0) { throw 'VS Code extension installation failed' }
} finally { Pop-Location }
Write-Host "VS Code extension installed: $version"
Write-Host "Reload or load unpacked browser extension from: $browser"
Write-Host 'Edge: edge://extensions (Developer mode > Load unpacked or Reload).'
Write-Host 'Chrome: chrome://extensions (Developer mode > Load unpacked or Reload).'
Write-Host 'Restart VS Code, then open a trusted project and use the Bridge sidebar.'
