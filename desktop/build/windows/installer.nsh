; The camera driver is loaded by Windows' own camera services, so it is
; registered for the whole computer (docs/design/106-frame-feed.md). These
; services keep the DLL open after a call: stop them, or an upgrade cannot
; replace it. Windows starts them again by itself.
!macro webcamoFreeDriver
  nsExec::Exec 'taskkill /F /IM webcamo-vcam-ctl.exe'
  Pop $0
  nsExec::Exec 'net stop FrameServerMonitor /y'
  Pop $0
  nsExec::Exec 'net stop FrameServer /y'
  Pop $0
!macroend

; Ends everything that runs from the install folder: the app, its daemon, ffmpeg,
; the camera helper. electron-builder only looks for the app itself, and the app
; starts its daemon again when only that one is ended.
!macro customCheckAppRunning
  ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ; A running app may be in a call: ask first, except in a silent install.
    nsExec::Exec `"$CmdPath" /C tasklist /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /NH | "$SYSDIR\findstr.exe" /I /C:"${APP_EXECUTABLE_FILENAME}"`
    Pop $0
    ${If} $0 == 0
    ${AndIfNot} ${Silent}
      MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" IDOK +2
      Quit
    ${EndIf}
    DetailPrint "$(appClosing)"
    nsExec::Exec 'taskkill /F /T /IM "${APP_EXECUTABLE_FILENAME}"'
    Pop $0
    !insertmacro webcamoFreeDriver
    nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -C "Get-CimInstance Win32_Process | ? {$$_.Path -and $$_.Path.StartsWith('$INSTDIR\', 'CurrentCultureIgnoreCase')} | % { Stop-Process -Id $$_.ProcessId -Force }"`
    Pop $0
    Sleep 1000
  ${EndIf}
!macroend

!macro customInit
  ${IfNot} ${AtLeastBuild} 22000
    MessageBox MB_OK|MB_ICONINFORMATION "Webcamo needs Windows 11 to show up as a camera in other programs. On this Windows it will install, but calls will not see it." /SD IDOK
  ${EndIf}
!macroend

!macro customInstall
  nsExec::ExecToLog '"$INSTDIR\resources\vcam\webcamo-vcam-ctl.exe" --register'
  Pop $0
  ${If} $0 != 0
    DetailPrint "The camera driver could not be registered ($0)."
  ${EndIf}
!macroend

!macro customUnInit
  !insertmacro webcamoFreeDriver
!macroend

!macro customUnInstall
  !insertmacro webcamoFreeDriver
  nsExec::ExecToLog '"$INSTDIR\resources\vcam\webcamo-vcam-ctl.exe" --unregister'
  Pop $0
!macroend
