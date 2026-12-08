!define MW_CLASSES "Software\Classes"
!define MW_PREVIEW "{8360D352-56CE-4C43-A12E-A73CF9D10214}"
!define MW_PREVIEW_IID "{8895b1c6-b41f-4c1c-a562-0d564250836f}"
!define MW_PREVHOST "{6D2B5079-2F0B-48DD-AB7F-97CEC514D30B}"
!define MW_PREVIEW_LIST "Software\Microsoft\Windows\CurrentVersion\PreviewHandlers"
!define MW_PROGID "MarkWriter.Markdown"
!define MW_APPLICATION "Applications\markwriter.exe"
!define MW_CAPABILITIES "Software\MarkWriter\Capabilities"
!define MW_REGISTERED_APPS "Software\RegisteredApplications"
!define MW_MACHINE_LOCATION "Software\markwriter\MarkWriter"
!define MW_PREVIEW_LABEL "MarkWriter Markdown Preview"
!define MW_CLASS "${MW_CLASSES}\CLSID\${MW_PREVIEW}"
!define MW_COMMAND "$\"$INSTDIR\markwriter.exe$\" --open-from-shell $\"%1$\""
!define MW_ICON "$\"$INSTDIR\markwriter.exe$\",0"

!macro MW_Fail message
  DetailPrint "${message}"
  MessageBox MB_ICONSTOP|MB_OK "${message}" /SD IDOK
  SetErrorLevel 1
  Abort
!macroend

!macro MW_RequireClosed
  nsis_tauri_utils::FindProcess "markwriter.exe"
  Pop $R8
  ${If} $R8 == 0
    !insertmacro MW_Fail "Close MarkWriter in every Windows session, then run this operation again."
  ${EndIf}
!macroend

; Tauri includes its utilities before this file. Keep the template's check
; but make it refuse instead of killing editors in a silent install.
!macroundef CheckIfAppIsRunning
!macro CheckIfAppIsRunning executableName productName
  !insertmacro MW_RequireClosed
!macroend

!macro MW_RequirePreviewUnlocked
  ${If} ${FileExists} "$INSTDIR\MarkWriterPreview.dll"
    System::Call 'kernel32::CreateFileW(w "$INSTDIR\MarkWriterPreview.dll", i 0x40000000, i 0, p 0, i 3, i 0, p 0) p.R8'
    ${If} $R8 == -1
      !insertmacro MW_Fail "Close the File Explorer Preview pane and windows using MarkWriter previews, then retry. If the preview host is still holding the DLL, sign out and back in first."
    ${EndIf}
    System::Call 'kernel32::CloseHandle(p R8)'
  ${EndIf}
!macroend

; Recover the sole file left by the published v2.33.3 uninstaller when its
; machine ownership records are gone. Lock the original directory against
; replacement and delete only through the same exclusive file handle we hash.
Function Retire233Orphan
  System::Call 'kernel32::CreateFileW(w "$INSTDIR", i 0x80, i 1, p 0, i 3, i 0x02200000, p 0) p.r9'
  ${If} $9 == -1
    Return
  ${EndIf}
  ; FileAttributeTagInfo: reject a reparse-point directory.
  System::Call 'kernel32::GetFileInformationByHandleEx(p r9, i 9, *l .r1, i 8) i.r2'
  IntOp $1 $1 & 0x400
  ${If} $2 == 0
  ${OrIf} $1 != 0
    Goto close_directory
  ${EndIf}
  StrCpy $5 0
  ClearErrors
  FindFirst $3 $4 "$INSTDIR\*"
  ${If} ${Errors}
    Goto close_directory
  ${EndIf}
  ${DoWhile} $4 != ""
    ${If} $4 == "uninstall.exe"
      StrCpy $5 1
    ${ElseIf} $4 != "."
    ${AndIf} $4 != ".."
      FindClose $3
      Goto close_directory
    ${EndIf}
    FindNext $3 $4
  ${Loop}
  FindClose $3
  ${If} $5 != 1
    Goto close_directory
  ${EndIf}

  ; GENERIC_READ | DELETE, no sharing, OPEN_EXISTING, OPEN_REPARSE_POINT.
  System::Call 'kernel32::CreateFileW(w "$INSTDIR\uninstall.exe", i 0x80010000, i 0, p 0, i 3, i 0x200000, p 0) p.r0'
  ${If} $0 == -1
    Goto close_directory
  ${EndIf}
  System::Call 'kernel32::GetFileInformationByHandleEx(p r0, i 9, *l .r1, i 8) i.r2'
  IntOp $1 $1 & 0x410
  ${If} $2 == 0
  ${OrIf} $1 != 0
    Goto close_file
  ${EndIf}
  System::Call 'kernel32::GetFileSizeEx(p r0, *l .r1) i.r2'
  ${If} $2 == 0
  ${OrIf} $1 != 80070
    Goto close_file
  ${EndIf}
  System::Alloc 80070
  Pop $3
  System::Alloc 32
  Pop $4
  ${If} $3 != 0
  ${AndIf} $4 != 0
    System::Call 'kernel32::ReadFile(p r0, p r3, i 80070, *i .r1, p 0) i.r2'
    ${If} $2 != 0
    ${AndIf} $1 == 80070
      System::Call 'crypt32::CryptHashCertificate2(w "SHA256", i 0, p 0, p r3, i 80070, p r4, *i 32) i.r2'
      ${If} $2 != 0
        System::Call 'crypt32::CryptBinaryToStringW(p r4, i 32, i 0x4000000c, w .r1, *i 65) i.r2'
        ${If} $2 != 0
        ${AndIf} $1 == "67ce46541dd8bb8e7043e66e1272e181f1581a7b2f3eceb4f4e69d3f6ce4ce4d"
          ; FileDispositionInfo marks only the verified file for removal on close.
          System::Call 'kernel32::SetFileInformationByHandle(p r0, i 4, *i 1, i 1) i.r2'
        ${EndIf}
      ${EndIf}
    ${EndIf}
  ${EndIf}
  System::Free $4
  System::Free $3
  close_file:
    System::Call 'kernel32::CloseHandle(p r0)'
  close_directory:
    System::Call 'kernel32::CloseHandle(p r9)'
FunctionEnd

!macro NSIS_HOOK_PREINSTALL
  !insertmacro MW_RequireClosed
  ${If} $INSTDIR != "$PROGRAMFILES64\MarkWriter"
    !insertmacro MW_Fail "MarkWriter and its machine-wide preview handler must be installed in Program Files\MarkWriter."
  ${EndIf}
  System::Call 'kernel32::GetFileAttributesW(w "$INSTDIR") i.R8'
  IntOp $R8 $R8 & 0x400
  ${If} $R8 != 0
    !insertmacro MW_Fail "The MarkWriter installation folder is a reparse point or cannot be inspected."
  ${EndIf}
  ReadRegStr $R8 HKLM "${MW_MACHINE_LOCATION}" "ProtectedInstall"
  ${If} $R8 == "$INSTDIR"
    !insertmacro MW_RequirePreviewUnlocked
  ${Else}
    ; Recreate an empty destination so it inherits the protected Program Files ACL.
    SetOutPath "$PROGRAMFILES64"
    ClearErrors
    RMDir "$INSTDIR"
    ${If} ${Errors}
      Call Retire233Orphan
      ClearErrors
      RMDir "$INSTDIR"
      ${If} ${Errors}
        !insertmacro MW_Fail "The Program Files\MarkWriter folder contains files. Move the existing installation aside before retrying."
      ${EndIf}
    ${EndIf}
    ClearErrors
    SetOutPath "$INSTDIR"
    ${If} ${Errors}
      !insertmacro MW_Fail "The protected installation folder could not be created."
    ${EndIf}
  ${EndIf}
!macroend

!macro MW_RegisterExtension ext
  ReadRegStr $R8 HKLM "${MW_CLASSES}\${ext}" ""
  ${If} $R8 == ""
    WriteRegStr HKLM "${MW_CLASSES}\${ext}" "" "${MW_PROGID}"
  ${EndIf}
  WriteRegStr HKLM "${MW_CAPABILITIES}\FileAssociations" "${ext}" "${MW_PROGID}"
  WriteRegStr HKLM "${MW_CLASSES}\${ext}\OpenWithProgids" "${MW_PROGID}" ""
  WriteRegStr HKLM "${MW_CLASSES}\${MW_APPLICATION}\SupportedTypes" "${ext}" ""
  ReadRegStr $R8 HKLM "${MW_CLASSES}\SystemFileAssociations\${ext}\shellex\${MW_PREVIEW_IID}" ""
  ${If} $R8 == ""
    WriteRegStr HKLM "${MW_CLASSES}\SystemFileAssociations\${ext}\shellex\${MW_PREVIEW_IID}" "" "${MW_PREVIEW}"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr HKLM "${MW_MACHINE_LOCATION}" "ProtectedInstall" "$INSTDIR"
  WriteRegStr HKLM "${MW_CLASSES}\${MW_PROGID}" "" "Markdown document"
  WriteRegStr HKLM "${MW_CLASSES}\${MW_PROGID}\DefaultIcon" "" "${MW_ICON}"
  WriteRegStr HKLM "${MW_CLASSES}\${MW_PROGID}\shell\open\command" "" "${MW_COMMAND}"
  WriteRegStr HKLM "${MW_CLASSES}\${MW_PROGID}\shellex\${MW_PREVIEW_IID}" "" "${MW_PREVIEW}"
  WriteRegStr HKLM "${MW_CLASSES}\${MW_APPLICATION}" "FriendlyAppName" "MarkWriter"
  WriteRegStr HKLM "${MW_CLASSES}\${MW_APPLICATION}\DefaultIcon" "" "${MW_ICON}"
  WriteRegStr HKLM "${MW_CLASSES}\${MW_APPLICATION}\shell\open\command" "" "${MW_COMMAND}"
  WriteRegStr HKLM "${MW_CLASS}" "" "${MW_PREVIEW_LABEL}"
  WriteRegStr HKLM "${MW_CLASS}" "AppID" "${MW_PREVHOST}"
  WriteRegStr HKLM "${MW_CLASS}\InprocServer32" "" "$INSTDIR\MarkWriterPreview.dll"
  WriteRegStr HKLM "${MW_CLASS}\InprocServer32" "ThreadingModel" "Apartment"
  WriteRegStr HKLM "${MW_PREVIEW_LIST}" "${MW_PREVIEW}" "${MW_PREVIEW_LABEL}"
  WriteRegStr HKLM "${MW_CAPABILITIES}" "ApplicationName" "MarkWriter"
  WriteRegStr HKLM "${MW_CAPABILITIES}" "ApplicationDescription" "Markdown editor with offline diagrams"
  WriteRegStr HKLM "${MW_REGISTERED_APPS}" "MarkWriter" "${MW_CAPABILITIES}"
  !insertmacro MW_RegisterExtension ".md"
  !insertmacro MW_RegisterExtension ".markdown"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ClearErrors
  ExecWait '$\"$INSTDIR\markwriter.exe$\" --installer-cleanup' $R8
  ${If} ${Errors}
    StrCpy $R8 -1
  ${EndIf}
  ${If} $R8 == 2
    DetailPrint "Legacy cleanup did not finish in the interactive Windows account (result $R8)."
    MessageBox MB_ICONEXCLAMATION|MB_OK "MarkWriter was installed. Legacy cleanup could not finish. Start MarkWriter in the original Windows account to retry." /SD IDOK
  ${ElseIf} $R8 != 0
    ; Without a result from the ordinary user, defer to the existing startup
    ; check. A clean install has no legacy state to migrate.
    DetailPrint "Legacy cleanup check deferred until MarkWriter starts (result $R8)."
  ${EndIf}
!macroend

!macro MW_RemoveValue key name expected
  ClearErrors
  ReadRegStr $R8 HKLM "${key}" "${name}"
  ${IfNot} ${Errors}
  ${AndIf} $R8 == "${expected}"
    DeleteRegValue HKLM "${key}" "${name}"
    DeleteRegKey /ifempty HKLM "${key}"
  ${EndIf}
!macroend

!macro MW_RemoveExtension ext
  !insertmacro MW_RemoveValue "${MW_CLASSES}\${ext}" "" "${MW_PROGID}"
  !insertmacro MW_RemoveValue "${MW_CAPABILITIES}\FileAssociations" "${ext}" "${MW_PROGID}"
  !insertmacro MW_RemoveValue "${MW_CLASSES}\${ext}\OpenWithProgids" "${MW_PROGID}" ""
  !insertmacro MW_RemoveValue "${MW_CLASSES}\${MW_APPLICATION}\SupportedTypes" "${ext}" ""
  !insertmacro MW_RemoveValue "${MW_CLASSES}\SystemFileAssociations\${ext}\shellex\${MW_PREVIEW_IID}" "" "${MW_PREVIEW}"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro MW_RequireClosed
  !insertmacro MW_RequirePreviewUnlocked
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Older setup programs can run this uninstaller in place with _?=. They
  ; wait for it to exit, then replace the remaining locked image themselves.
  ${IfNot} ${FileExists} "$INSTDIR\uninstall.exe"
    !insertmacro MW_RemoveValue "${MW_MACHINE_LOCATION}" "ProtectedInstall" "$INSTDIR"
  ${EndIf}
  !insertmacro MW_RemoveExtension ".md"
  !insertmacro MW_RemoveExtension ".markdown"
  !insertmacro MW_RemoveValue "${MW_REGISTERED_APPS}" "MarkWriter" "${MW_CAPABILITIES}"
  !insertmacro MW_RemoveValue "${MW_CAPABILITIES}" "ApplicationName" "MarkWriter"
  !insertmacro MW_RemoveValue "${MW_CAPABILITIES}" "ApplicationDescription" "Markdown editor with offline diagrams"
  !insertmacro MW_RemoveValue "${MW_CLASSES}\${MW_PROGID}\shellex\${MW_PREVIEW_IID}" "" "${MW_PREVIEW}"
  !insertmacro MW_RemoveValue "${MW_CLASSES}\${MW_PROGID}\shell\open\command" "" "${MW_COMMAND}"
  !insertmacro MW_RemoveValue "${MW_CLASSES}\${MW_PROGID}\DefaultIcon" "" "${MW_ICON}"
  !insertmacro MW_RemoveValue "${MW_CLASSES}\${MW_PROGID}" "" "Markdown document"
  !insertmacro MW_RemoveValue "${MW_CLASSES}\${MW_APPLICATION}\shell\open\command" "" "${MW_COMMAND}"
  !insertmacro MW_RemoveValue "${MW_CLASSES}\${MW_APPLICATION}\DefaultIcon" "" "${MW_ICON}"
  !insertmacro MW_RemoveValue "${MW_CLASSES}\${MW_APPLICATION}" "FriendlyAppName" "MarkWriter"
  ReadRegStr $R8 HKLM "${MW_CLASS}\InprocServer32" ""
  ${If} $R8 == "$INSTDIR\MarkWriterPreview.dll"
    !insertmacro MW_RemoveValue "${MW_CLASS}\InprocServer32" "ThreadingModel" "Apartment"
    !insertmacro MW_RemoveValue "${MW_CLASS}\InprocServer32" "" "$INSTDIR\MarkWriterPreview.dll"
    !insertmacro MW_RemoveValue "${MW_CLASS}" "AppID" "${MW_PREVHOST}"
    !insertmacro MW_RemoveValue "${MW_CLASS}" "" "${MW_PREVIEW_LABEL}"
    !insertmacro MW_RemoveValue "${MW_PREVIEW_LIST}" "${MW_PREVIEW}" "${MW_PREVIEW_LABEL}"
  ${EndIf}
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
