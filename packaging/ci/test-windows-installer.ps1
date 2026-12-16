# Installs the real setup, checks that the app's camera works, upgrades over
# itself while the camera is in use, and checks that removing leaves nothing.
$ErrorActionPreference = 'Stop'
$key = 'HKLM:\Software\Classes\CLSID\{9B4A2F7E-3C81-4D5A-A6E2-71C8F0B43E91}\InprocServer32'
$setup = (Get-Item desktop/release/Webcamo-Setup-*.exe).FullName

function Install {
  $p = Start-Process $setup -ArgumentList '/S' -Wait -PassThru
  if ($p.ExitCode) { throw "setup exit code $($p.ExitCode)" }
  $dll = (Get-ItemProperty $key).'(default)'
  if (-not (Test-Path $dll)) { throw "driver registered at '$dll', which is not there" }
  Write-Host "driver: $dll"
  Split-Path (Split-Path (Split-Path $dll))
}

$dir = Install
$ctl = "$dir\resources\vcam\webcamo-vcam-ctl.exe"
& $ctl --check
if ($LASTEXITCODE) { throw 'the driver does not answer' }

# The app itself, as a user starts it: daemon, feed and camera come up together.
$app = Start-Process "$dir\Webcamo.exe" -PassThru
$ok = $false
foreach ($i in 1..40) {
  Start-Sleep 1
  try {
    $s = Invoke-RestMethod http://127.0.0.1:47800/api/status -TimeoutSec 2
    if ($s.video.exists) { $ok = $true; break }
  } catch { }
}
if (-not $ok) {
  Get-ChildItem "$env:APPDATA" -Recurse -Filter webcamo-daemon.log -ErrorAction SilentlyContinue | Get-Content -Tail 60
  throw 'the app did not create the camera'
}
& $ctl --probe 1280x720@30 10
if ($LASTEXITCODE) { throw 'the camera of the installed app does not open' }

# Upgrade while everything runs.
Install | Out-Null
Start-Sleep 3
foreach ($n in 'Webcamo', 'webcamo-vcam-ctl', 'ffmpeg', 'iproxy') {
  if (Get-Process $n -ErrorAction SilentlyContinue) { throw "$n is still running after the upgrade" }
}

Start-Process (Get-Item "$dir\Uninstall*.exe").FullName -ArgumentList '/S' -Wait
foreach ($i in 1..30) { if (-not (Test-Path $key)) { break }; Start-Sleep 1 }
if (Test-Path $key) { throw 'the driver registration was left behind' }
Write-Host 'INSTALLER: PASS'
