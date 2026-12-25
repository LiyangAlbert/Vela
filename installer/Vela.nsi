Unicode true
!if /FileExists "${NSISDIR}\Stubs\lzma_solid-amd64-unicode"
  Target amd64-unicode
!endif
RequestExecutionLevel user
ManifestDPIAware true
ManifestSupportedOS All
SetCompressor /SOLID lzma
SetCompressorDictSize 16
CRCCheck force
!include "MUI2.nsh"
!include "x64.nsh"
!include "WinVer.nsh"

!define PRODUCT_VERSION "0.5.10"
!define APPKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Vela.ResearchWorkspace"
!define SCHEME "Software\Classes\vela"
!define OPENCOMMAND '"$INSTDIR\Vela.exe" --open'
!define OWNER "Vela.ResearchWorkspace"
!define APPDIR "$LOCALAPPDATA\Programs\Vela"
!ifndef OUTPUT
  !define OUTPUT "..\..\out\Vela-Setup-${PRODUCT_VERSION}-x64.exe"
!endif

Name "Vela"
OutFile "${OUTPUT}"
InstallDir "${APPDIR}"
BrandingText "Vela   /   ${PRODUCT_VERSION}"
VIProductVersion "${PRODUCT_VERSION}.0"
VIAddVersionKey /LANG=1033 "ProductName" "Vela"
VIAddVersionKey /LANG=1033 "CompanyName" "Vela"
VIAddVersionKey /LANG=1033 "FileDescription" "Vela for Windows · Setup"
VIAddVersionKey /LANG=1033 "ProductVersion" "${PRODUCT_VERSION}"
VIAddVersionKey /LANG=1033 "FileVersion" "${PRODUCT_VERSION}.0"
VIAddVersionKey /LANG=1033 "LegalCopyright" "© 2026 Vela contributors"
VIAddVersionKey /LANG=1033 "OriginalFilename" "Vela-Setup-${PRODUCT_VERSION}-x64.exe"
!define MUI_ICON "..\assets\vela.ico"
!define MUI_UNICON "..\assets\vela.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "panel.bmp"
!define MUI_WELCOMEPAGE_TITLE "$(Welcome)"
!define MUI_WELCOMEPAGE_TEXT "$(Intro)"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\Vela.exe"
!define MUI_FINISHPAGE_RUN_PARAMETERS "--open"
!define MUI_FINISHPAGE_RUN_TEXT "$(Launch)"
!define MUI_FINISHPAGE_SHOWREADME
!define MUI_FINISHPAGE_SHOWREADME_TEXT "$(Desktop)"
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION MakeDesktopShortcut
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!define MUI_FINISHPAGE_TITLE "$(Ready)"
!define MUI_FINISHPAGE_TEXT "$(ReadyBody)"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"

LangString Welcome ${LANG_ENGLISH} "Welcome to Vela"
LangString Welcome ${LANG_SIMPCHINESE} "欢迎使用 Vela"
LangString Intro ${LANG_ENGLISH} "Review code, start runs and follow results on your own server.$\r$\n$\r$\nVela will be installed for you in$\r$\n$INSTDIR$\r$\n$\r$\nSave your work first. Updates keep your settings and host fingerprints."
LangString Intro ${LANG_SIMPCHINESE} "从代码审阅到启动实验，在同一个工作台查看服务器上的运行结果。$\r$\n$\r$\n安装仅面向当前用户，位置为$\r$\n$INSTDIR$\r$\n$\r$\n更新前请保存工作。服务器配置和主机指纹将保留。"
LangString Launch ${LANG_ENGLISH} "Open Vela"
LangString Launch ${LANG_SIMPCHINESE} "打开 Vela"
LangString Desktop ${LANG_ENGLISH} "Create a desktop shortcut"
LangString Desktop ${LANG_SIMPCHINESE} "创建桌面快捷方式"
LangString Ready ${LANG_ENGLISH} "Vela is ready"
LangString Ready ${LANG_SIMPCHINESE} "Vela 已安装"
LangString ReadyBody ${LANG_ENGLISH} "Open Vela from the Start menu or the Vela website. Verify the server fingerprint before your first SSH sign-in."
LangString ReadyBody ${LANG_SIMPCHINESE} "从开始菜单或网页入口打开 Vela。首次连接时，请对照可信来源核验服务器的主机指纹。"
LangString Platform ${LANG_ENGLISH} "Vela requires 64-bit Windows 10 or later."
LangString Platform ${LANG_SIMPCHINESE} "Vela 需要 64 位 Windows 10 或更高版本。"
LangString SetupFailure ${LANG_ENGLISH} "Setup could not write the application files. Close Vela and try again."
LangString SetupFailure ${LANG_SIMPCHINESE} "无法写入应用文件。请退出 Vela 后重试。"
LangString Busy ${LANG_ENGLISH} "The previous version is still open. Save your work and choose Settings > Exit Vela, then Retry. If you closed a 0.1.0 window, wait up to four minutes. Cancel keeps your existing app."
LangString Busy ${LANG_SIMPCHINESE} "旧版本仍在运行。请保存工作，在工作台设置中选择“退出 Vela”，再点击“重试”。如果只关闭了 0.1.0 的窗口，可能需要等待约四分钟。取消将保留当前版本。"
LangString un.Busy ${LANG_ENGLISH} "Save your work and choose Settings > Exit Vela, then Retry."
LangString un.Busy ${LANG_SIMPCHINESE} "请保存工作，在工作台设置中选择“退出 Vela”，再点击“重试”。"
LangString URLConflict ${LANG_ENGLISH} "Another app owns the vela link. That setting has been preserved. Use the Start menu to open Vela."
LangString URLConflict ${LANG_SIMPCHINESE} "另一款程序正在使用 vela 链接。已有设置已保留，请通过开始菜单启动 Vela。"
LangString Concurrent ${LANG_ENGLISH} "Another Vela installer is running. Close it before continuing."
LangString Concurrent ${LANG_SIMPCHINESE} "另一个 Vela 安装程序正在运行，请等待其结束。"
LangString un.Concurrent ${LANG_ENGLISH} "Close the other Vela installer and try again."
LangString un.Concurrent ${LANG_SIMPCHINESE} "请先关闭其他 Vela 安装窗口，再重试。"

!macro lock_setup PREFIX
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\Vela.ResearchWorkspace.Setup") p.r0 ?e'
  Pop $1
  ${If} $0 == 0
  ${OrIf} $1 == 183
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(${PREFIX}Concurrent)" /SD IDOK
    SetErrorLevel 1618
    Abort
  ${EndIf}
!macroend

Function .onInit
  SetShellVarContext current
  SetRegView 64
  ${IfNot} ${AtLeastWin10}
  ${OrIfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "$(Platform)" /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
  StrCpy $INSTDIR "${APPDIR}"
  !insertmacro lock_setup ""
FunctionEnd

Function un.onInit
  SetShellVarContext current
  SetRegView 64
  ${If} $INSTDIR != "${APPDIR}"
    SetErrorLevel 2
    Abort
  ${EndIf}
  !insertmacro lock_setup "un."
FunctionEnd

; Only a previously registered, updated installation understands the shutdown
; request. In particular, passing it to 0.1.0 would start another copy.
!macro shutdown_check PREFIX
Function ${PREFIX}WaitForVela
  again:
  IfFileExists "$INSTDIR\Vela.exe" 0 finished
  ReadRegStr $0 HKCU "${APPKEY}" "InstallLocation"
  ReadRegDWORD $1 HKCU "${APPKEY}" "SupportsUpdateShutdown"
  ReadRegStr $2 HKCU "${APPKEY}" "DisplayVersion"
  ${If} $0 == "$INSTDIR"
  ${AndIf} $1 == 1
  ${AndIf} $2 != "0.1.0"
  ${AndIf} $2 != ""
    IfSilent testLock
    ClearErrors
    ExecWait '"$INSTDIR\Vela.exe" --shutdown-for-update' $3
    IfErrors blocked
    StrCmp $3 0 testLock
    StrCmp $3 3 cancel blocked
  ${EndIf}
  testLock:
  ; Open for write without truncating. A running old release or open file
  ; lock keeps the installed image intact until the user closes it.
  System::Call 'kernel32::CreateFileW(w "$INSTDIR\Vela.exe", i 0x40000000, i 7, p 0, i 3, i 0, p 0) p.r0'
  IntPtrCmpU $0 -1 blocked
  System::Call 'kernel32::CloseHandle(p r0)'
  Goto finished
  blocked:
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(${PREFIX}Busy)" /SD IDCANCEL IDRETRY again
  cancel:
  SetErrorLevel 32
  Abort
  finished:
  ClearErrors
FunctionEnd
!macroend
!insertmacro shutdown_check ""
!insertmacro shutdown_check "un."

Function MakeDesktopShortcut
  SetOutPath "$INSTDIR"
  IfFileExists "$DESKTOP\Vela.lnk" done
  ClearErrors
  CreateShortCut "$DESKTOP\Vela.lnk" "$INSTDIR\Vela.exe"
  IfErrors done
  WriteRegDWORD HKCU "${APPKEY}" "DesktopShortcut" 1
  done:
FunctionEnd

Function RegisterVelaLink
  ; Do not displace another application's handler on install or repair.
  ReadRegStr $0 HKCU "${SCHEME}" "VelaOwner"
  ReadRegStr $1 HKCU "${SCHEME}\shell\open\command" ""
  ${If} $0 == "${OWNER}"
    ${If} $1 != ""
    ${AndIf} $1 != '${OPENCOMMAND}'
      Goto conflict
    ${EndIf}
  ${Else}
    ClearErrors
    EnumRegValue $2 HKCU "${SCHEME}" 0
    IfErrors +2
      Goto conflict
    ClearErrors
    EnumRegKey $2 HKCU "${SCHEME}" 0
    StrCmp $2 "" +2
      Goto conflict
    ClearErrors
    ReadRegStr $2 HKLM "${SCHEME}\shell\open\command" ""
    IfErrors +2
      Goto conflict
  ${EndIf}
  ClearErrors
  WriteRegStr HKCU "${SCHEME}" "VelaOwner" "${OWNER}"
  WriteRegStr HKCU "${SCHEME}" "" "URL:Vela"
  WriteRegStr HKCU "${SCHEME}" "URL Protocol" ""
  WriteRegStr HKCU "${SCHEME}\DefaultIcon" "" '"$INSTDIR\Vela.exe",0'
  ; This command is constant. The incoming URI is never interpolated.
  WriteRegStr HKCU "${SCHEME}\shell\open\command" "" '${OPENCOMMAND}'
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  Return
  conflict:
  MessageBox MB_OK|MB_ICONINFORMATION "$(URLConflict)" /SD IDOK
  ClearErrors
FunctionEnd

; Preserve values and subkeys installed by someone else, even below our scheme.
!macro erase_empty KEY
  ClearErrors
  EnumRegValue $2 HKCU "${KEY}" 0
  IfErrors 0 +2
  DeleteRegKey /ifempty HKCU "${KEY}"
!macroend
Function un.RemoveVelaLink
  ReadRegStr $0 HKCU "${SCHEME}" "VelaOwner"
  ReadRegStr $1 HKCU "${SCHEME}\shell\open\command" ""
  ${If} $0 == "${OWNER}"
    DeleteRegValue HKCU "${SCHEME}" "VelaOwner"
    ${If} $1 == '${OPENCOMMAND}'
      DeleteRegValue HKCU "${SCHEME}\shell\open\command" ""
      !insertmacro erase_empty "${SCHEME}\shell\open\command"
      !insertmacro erase_empty "${SCHEME}\shell\open"
      !insertmacro erase_empty "${SCHEME}\shell"
      ReadRegStr $0 HKCU "${SCHEME}\DefaultIcon" ""
      ${If} $0 == '"$INSTDIR\Vela.exe",0'
        DeleteRegValue HKCU "${SCHEME}\DefaultIcon" ""
        !insertmacro erase_empty "${SCHEME}\DefaultIcon"
      ${EndIf}
      ReadRegStr $0 HKCU "${SCHEME}" ""
      ${If} $0 == "URL:Vela"
        DeleteRegValue HKCU "${SCHEME}" ""
        ReadRegStr $0 HKCU "${SCHEME}" "URL Protocol"
        ${If} $0 == ""
          DeleteRegValue HKCU "${SCHEME}" "URL Protocol"
        ${EndIf}
      ${EndIf}
      !insertmacro erase_empty "${SCHEME}"
      System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
    ${EndIf}
  ${EndIf}
FunctionEnd

; Copy to a private temporary name in the target directory before replacing each
; file. MoveFileExW on the same volume never writes a partial new executable.
!macro publish_file NAME
  ClearErrors
  GetTempFileName $9 "$INSTDIR"
  IfErrors fail
  System::Call 'kernel32::CopyFileW(w "$PLUGINSDIR\payload\${NAME}", w r9, i 0) i.r0'
  StrCmp $0 0 clean_fail
  System::Call 'kernel32::MoveFileExW(w r9, w "$INSTDIR\${NAME}", i 9) i.r0'
  StrCmp $0 0 clean_fail
!macroend

Section "Vela"
  SetShellVarContext current
  SetRegView 64
  SetOverwrite on
  InitPluginsDir
  ClearErrors
  SetOutPath "$PLUGINSDIR\payload"
  File "..\dist\Vela.exe"
  File "..\dist\NOTICE.txt"
  WriteUninstaller "$PLUGINSDIR\payload\Uninstall.exe"
  IfErrors fail
  SetOutPath "$INSTDIR"
  IfErrors fail
  Call WaitForVela
  !insertmacro publish_file "Vela.exe"
  !insertmacro publish_file "NOTICE.txt"
  !insertmacro publish_file "Uninstall.exe"
  ClearErrors
  CreateShortCut "$SMPROGRAMS\Vela.lnk" "$INSTDIR\Vela.exe"
  WriteRegStr HKCU "${APPKEY}" "DisplayName" "Vela"
  WriteRegStr HKCU "${APPKEY}" "DisplayVersion" "${PRODUCT_VERSION}"
  WriteRegStr HKCU "${APPKEY}" "Publisher" "Vela"
  WriteRegStr HKCU "${APPKEY}" "DisplayIcon" '"$INSTDIR\Vela.exe",0'
  WriteRegStr HKCU "${APPKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${APPKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${APPKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${APPKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${APPKEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${APPKEY}" "SupportsUpdateShutdown" 1
  SectionGetSize 0 $0
  WriteRegDWORD HKCU "${APPKEY}" "EstimatedSize" $0
  IfErrors fail
  Call RegisterVelaLink
  IfErrors fail
  Goto done
  clean_fail:
    Delete "$9"
  fail:
    MessageBox MB_OK|MB_ICONSTOP "$(SetupFailure)" /SD IDOK
    SetErrorLevel 3
    Abort
  done:
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  SetRegView 64
  Call un.WaitForVela
  retry:
  ClearErrors
  Delete "$INSTDIR\Vela.exe"
  IfErrors 0 done
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(un.Busy)" /SD IDCANCEL IDRETRY retry
    SetErrorLevel 32
    Abort
  done:
  Call un.RemoveVelaLink
  ReadRegDWORD $0 HKCU "${APPKEY}" "DesktopShortcut"
  StrCmp $0 1 0 +2
    Delete "$DESKTOP\Vela.lnk"
  Delete "$SMPROGRAMS\Vela.lnk"
  Delete "$INSTDIR\NOTICE.txt"
  Delete "$INSTDIR\Uninstall.exe"
  DeleteRegKey HKCU "${APPKEY}"
  RMDir "$INSTDIR"
SectionEnd
