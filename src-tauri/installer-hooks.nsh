; Model Workshop was Model Painter until 0.9.0, installed in a folder of its
; own name ($LOCALAPPDATA\Model Painter) with its library beside it.
; Installing Model Workshop moves that library into this install's folder and
; removes the old app quietly. Settings and work kept in the app data folder
; stay where they are: the app's identifier did not change.
!macro NSIS_HOOK_PREINSTALL
  Push $R0
  Push $R1
  ReadRegStr $R0 SHCTX "Software\Microsoft\Windows\CurrentVersion\Uninstall\Model Painter" "InstallLocation"
  ${If} $R0 != ""
    ; written with quotes round it
    StrCpy $R1 $R0 1
    ${If} $R1 == '"'
      StrCpy $R0 $R0 "" 1
      StrCpy $R0 $R0 -1
    ${EndIf}
    ${If} ${FileExists} "$R0\Model Painter Library\*.*"
    ${AndIfNot} ${FileExists} "$INSTDIR\Model Workshop Library\*.*"
      Rename "$R0\Model Painter Library" "$INSTDIR\Model Workshop Library"
    ${EndIf}
    ${If} ${FileExists} "$R0\uninstall.exe"
      ; its uninstaller deletes only its own files and shortcuts, never the
      ; folder's other contents, and keeps the app data when run silently
      ExecWait '"$R0\uninstall.exe" /S _?=$R0'
      Delete "$R0\uninstall.exe"
      RMDir "$R0"
    ${EndIf}
  ${EndIf}
  Pop $R1
  Pop $R0
!macroend
