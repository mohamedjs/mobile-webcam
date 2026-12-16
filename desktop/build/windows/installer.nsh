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

!macro customInit
  ${If} ${AtLeastWin11}
  ${Else}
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
