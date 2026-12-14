; Custom NSIS hooks for Webcamo Windows installer.
; Registers the embedded Media Foundation Virtual Camera COM DLL per-user in HKCU
; (no administrator UAC elevation required on Windows 11 / Windows 10 22H2+).

!macro customInstall
  IfFileExists "$INSTDIR\resources\vcam\WebcamoVCam.dll" 0 +2
    ExecWait '"$SYSDIR\regsvr32.exe" /s /n /i:user "$INSTDIR\resources\vcam\WebcamoVCam.dll"'
!macroend

!macro customUnInstall
  IfFileExists "$INSTDIR\resources\vcam\WebcamoVCam.dll" 0 +2
    ExecWait '"$SYSDIR\regsvr32.exe" /s /u /n /i:user "$INSTDIR\resources\vcam\WebcamoVCam.dll"'
!macroend
