param(
  [switch]$Lan,
  [ValidateRange(1,65535)][int]$Port = 5550,
  [string]$PhpPath = $env:CAFE_PHP_EXECUTABLE
)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
if (-not $PhpPath) {
  $bundled = Join-Path $root '.runtime\php-8.4.27\php.exe'
  if (Test-Path -LiteralPath $bundled) { $PhpPath = $bundled }
  else {
    $command = Get-Command php -ErrorAction SilentlyContinue
    if ($command) { $PhpPath = $command.Source }
  }
}
if (-not $PhpPath -or -not (Test-Path -LiteralPath $PhpPath)) {
  throw 'PHP not found. Install a supported security release with PDO SQLite, or pass -PhpPath C:\php\php.exe. See README.md.'
}
$options = @('-d', 'display_errors=0', '-d', 'log_errors=1', '-d', 'session.upload_progress.enabled=0', '-d', 'file_uploads=0', '-d', 'expose_php=0')
$extension = Join-Path (Split-Path -Parent $PhpPath) 'ext\php_pdo_sqlite.dll'
$probe = Join-Path $root 'src\check-runtime.php'
$runtimeStatus = & $PhpPath @options $probe
if ($LASTEXITCODE -eq 2 -and (Test-Path -LiteralPath $extension)) {
  $options += @('-d', ('extension_dir=' + (Split-Path -Parent $extension)), '-d', 'extension=pdo_sqlite')
}
& $PhpPath @options $probe
if ($LASTEXITCODE -ne 0) { throw 'A supported PHP security release, PDO SQLite, and disabled session upload progress are required.' }
$address = if ($Lan) { '0.0.0.0' } else { '127.0.0.1' }
$env:CAFE_PHP_HOST = $address
Write-Host "PHP demo (separate database): http://127.0.0.1:$Port/prototype/staff.html"
Write-Host "Monitor: http://127.0.0.1:$Port/prototype/display.html"
Write-Host "Drag version: http://127.0.0.1:$Port/prototype/staff-drag.html"
Write-Host 'Stop: Ctrl+C. Keep this window open. Not a production server.'
if ($Lan) {
  Write-Host "LAN: use http://<this-PC-IPv4>:$Port/prototype/staff.html on the tablet."
  Write-Host 'Trusted, permitted LAN only. No authentication is installed. Do not expose this to the Internet.'
}
& $PhpPath @options -S "${address}:$Port" -t (Join-Path $root 'public') (Join-Path $root 'public\router.php')
exit $LASTEXITCODE
