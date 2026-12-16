# Installs the real setup, checks that the app's camera works, upgrades over
# itself while the camera is in use, and checks that removing leaves nothing.
$ErrorActionPreference = 'Stop'
$key = 'HKLM:\Software\Classes\CLSID\{9B4A2F7E-3C81-4D5A-A6E2-71C8F0B43E91}\InprocServer32'
$setup = (Get-Item desktop/release/Webcamo-Setup-*.exe).FullName

# Server has camera access off and nobody can answer the question here. On
# Windows 11 it is on by default.
foreach ($root in 'HKLM:', 'HKCU:') {
  $k = "$root\SOFTWARE\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\webcam"
  New-Item -Force $k, "$k\NonPackaged" | Out-Null
  Set-ItemProperty $k Value Allow
  Set-ItemProperty "$k\NonPackaged" Value Allow
}

function Install {
  $p = Start-Process $setup -ArgumentList '/S' -Wait -PassThru
  if ($p.ExitCode) {
    Write-Host '--- who still uses the old files?'
    Get-Process | Where-Object { $_.Path -like "C:\Program Files\Webcamo*" } | Format-Table Id, Path | Out-Host
    tasklist /m WebcamoVCam.dll | Out-Host
    Get-Service FrameServer, FrameServerMonitor | Format-Table Name, Status | Out-Host
    Get-ChildItem "C:\Program Files\Webcamo" -Recurse -File | ForEach-Object {
      try { [IO.File]::Move($_.FullName, "$($_.FullName).t"); [IO.File]::Move("$($_.FullName).t", $_.FullName) }
      catch { Write-Host "locked: $($_.TargetObject) $($_.Exception.Message)" }
    }
    throw "setup exit code $($p.ExitCode)" }
  $dll = (Get-ItemProperty $key).'(default)'
  if (-not (Test-Path $dll)) { throw "driver registered at '$dll', which is not there" }
  Write-Host "driver: $dll"
  Split-Path (Split-Path (Split-Path $dll))
}

$dir = Install
$ctl = "$dir\resources\vcam\webcamo-vcam-ctl.exe"
& $ctl --check
if ($LASTEXITCODE) { throw 'the driver does not answer' }

# adb's server looks for phones when it starts, so this one is plugged in first.
$android = Start-Process node -ArgumentList 'packaging/ci/fake-android.mjs' -PassThru -NoNewWindow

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
# An iPhone is plugged in: its picture must come out of the camera. Only what
# the installer brought may be used, so hide any other ffmpeg.
$phone = Start-Process node -ArgumentList 'packaging/ci/fake-iphone.mjs' -PassThru -NoNewWindow
$state = ''
foreach ($i in 1..40) {
  Start-Sleep 1
  $state = (Invoke-RestMethod http://127.0.0.1:47800/api/status -TimeoutSec 5).state
  if ($state -eq 'STREAMING') { break }
}
Start-Sleep 3
$out = & $ctl --probe 1280x720@30 60
$code = $LASTEXITCODE
$out | Select-Object -Last 5 | Write-Host
$last = ($out | Select-String '^frame').Line | Select-Object -Last 1
if ($code -or $state -ne 'STREAMING' -or $last -notmatch ' u=1[789]\d v=[89]\d') {
  Get-ChildItem $env:APPDATA, $env:LOCALAPPDATA -Recurse -Filter webcamo-daemon.log -ErrorAction SilentlyContinue | Get-Content -Tail 60
  throw "the phone's picture did not reach the camera (state $state, exit $code)"
}
$ff = (Get-Process ffmpeg).Path
Write-Host "ffmpeg: $ff"
if ($ff -notlike "$dir*") { throw 'not the ffmpeg from the installer' }
Write-Host 'PHONE TO CAMERA: PASS'

# Unplug the iPhone: the Android phone takes over, through the bundled adb.
Stop-Process -Id $phone.Id -Force
$s = $null
foreach ($i in 1..40) {
  Start-Sleep 1
  $s = Invoke-RestMethod http://127.0.0.1:47800/api/status -TimeoutSec 5
  if ($s.state -eq 'STREAMING' -and $s.device.platform -eq 'android') { break }
}
Start-Sleep 3
$out = & $ctl --probe 1280x720@30 60
$last = ($out | Select-String '^frame').Line | Select-Object -Last 1
Write-Host "$($s.device.name): $last"
if ($s.device.platform -ne 'android' -or $last -notmatch ' u=1[789]\d v=[89]\d') {
  Get-ChildItem $env:APPDATA -Recurse -Filter webcamo-daemon.log -ErrorAction SilentlyContinue | Get-Content -Tail 60
  throw "the Android phone's picture did not reach the camera (state $($s.state))"
}
$adb = @((Get-Process adb).Path | Select-Object -Unique)
Write-Host "adb: $adb"
if ($adb.Count -ne 1 -or $adb[0] -notlike "$dir*") { throw 'not the adb from the installer' }
Write-Host 'ANDROID TO CAMERA: PASS'

# Upgrade while everything runs.
Install | Out-Null
Start-Sleep 3
foreach ($n in 'Webcamo', 'webcamo-vcam-ctl', 'ffmpeg', 'adb') {
  if (Get-Process $n -ErrorAction SilentlyContinue) { throw "$n is still running after the upgrade" }
}

Stop-Process -Id $android.Id -Force
Start-Process (Get-Item "$dir\Uninstall*.exe").FullName -ArgumentList '/S' -Wait
foreach ($i in 1..30) { if (-not (Test-Path $key)) { break }; Start-Sleep 1 }
if (Test-Path $key) { throw 'the driver registration was left behind' }
Write-Host 'INSTALLER: PASS'
