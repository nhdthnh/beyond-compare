; electron-builder skips the desktop shortcut when installing over an existing copy.
; Running the installer by hand always (re)creates it. An automatic update adds it only if
; this was never done before, so a shortcut the user deleted on purpose stays deleted.
!macro customInstall
  ReadRegStr $0 SHELL_CONTEXT "Software\${PRODUCT_NAME}" "DesktopShortcut"
  ${ifNot} ${isUpdated}
  ${orIf} $0 != "1"
    CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
    WriteRegStr SHELL_CONTEXT "Software\${PRODUCT_NAME}" "DesktopShortcut" "1"
    System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
  ${endIf}
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey SHELL_CONTEXT "Software\${PRODUCT_NAME}"
  ${endIf}
!macroend
