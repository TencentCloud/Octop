; The desktop shortcut is chosen on the finish page, so installSection must
; not create it first (createDesktopShortcut: false). Silent installs still
; write the .lnk here.
;
; electron-builder compiles the uninstaller as a second makensis pass
; (-DBUILD_UNINSTALLER, warnings are errors). That pass includes this file
; but does not expand the installer macros, so these Vars must not be
; allocated there or makensis exits with warning 6001.
; An upgrade waits this long for Octop.exe to leave, and the shell waits the
; same length for Python to exit 0 before it hands off. Probes are once a
; second, so the wait is at least this many seconds.
!define OCTOP_UPDATE_GRACE_SECONDS 300
; tar/compileall run off the UI thread. Give up if either is still going.
!define OCTOP_EXTRACT_TIMEOUT_SECONDS 1800

!ifndef BUILD_UNINSTALLER
Var OctopDesktopLabel
Var OctopStepResult
!include WinMessages.nsh
!endif

; common.nsh sets ShowInstDetails nevershow, which removes the details button.
; hide keeps the log collapsed until the user expands it on the progress page.
; The function is defined here, after LogicLib is loaded. The uninstaller
; keeps ShowUninstDetails nevershow and does not get this function.
!macro customHeader
  !ifndef BUILD_UNINSTALLER
    ShowInstDetails hide

    Function octopAppFilesCopied
      !insertmacro octopDetailsOn
      IntCmp $LANGUAGE 2052 octop_files_zh octop_files_en octop_files_en
octop_files_zh:
      DetailPrint "应用程序文件已写入。"
      Goto octop_files_done
octop_files_en:
      DetailPrint "Application files copied."
octop_files_done:
    FunctionEnd

    ; Compiled from customHeader, after LogicLib is loaded. `$$` in the
    ; PowerShell below is one macro expansion, so the script still sees `$`.
  Function octopStripLine
    Exch $0
    Push $1
octop_strip_loop:
    StrCpy $1 $0 1 -1
    StrCmp $1 "$\r" octop_strip_cut
    StrCmp $1 "$\n" octop_strip_cut octop_strip_done
octop_strip_cut:
    StrLen $1 $0
    IntCmp $1 0 octop_strip_done
    StrCpy $0 $0 -1
    Goto octop_strip_loop
octop_strip_done:
    Pop $1
    Exch $0
  FunctionEnd

  Function octopFindPowerShell
    StrCpy $0 "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
    IfFileExists "$0" octop_ps_ok
    StrCpy $0 "$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe"
    IfFileExists "$0" octop_ps_ok
    StrCpy $0 ""
octop_ps_ok:
  FunctionEnd

  ; Stack: percent 0-100. File copy is finished by the time this runs, so the
  ; bar can be owned outright. NSIS will not move it again until the next File.
  Function octopSetOwnedPercent
    Exch $0
    Push $1
    IfSilent octop_bar_skip octop_bar_paint
octop_bar_paint:
    FindWindow $1 "#32770" "" $HWNDPARENT
    GetDlgItem $1 $1 1004
    IntCmp $1 0 octop_bar_skip octop_bar_set octop_bar_set
octop_bar_set:
    SendMessage $1 ${PBM_SETRANGE32} 0 100
    SendMessage $1 ${PBM_SETPOS} $0 0
octop_bar_skip:
    Pop $1
    Pop $0
  FunctionEnd

  Function octopPrintExtractPercent
    Exch $0
    IntCmp $LANGUAGE 2052 octop_px_zh octop_px_en octop_px_en
octop_px_zh:
    DetailPrint "正在展开 Python 运行时… $0%"
    Goto octop_px_done
octop_px_en:
    DetailPrint "Extracting the Python runtime… $0%"
octop_px_done:
    Pop $0
  FunctionEnd

  Function octopPrintCompilePercent
    Exch $0
    IntCmp $LANGUAGE 2052 octop_pc_zh octop_pc_en octop_pc_en
octop_pc_zh:
    DetailPrint "正在编译 Python 字节码… $0%"
    Goto octop_pc_done
octop_pc_en:
    DetailPrint "Compiling Python bytecode… $0%"
octop_pc_done:
    Pop $0
  FunctionEnd

  ; Stack: seconds already waited (1..OCTOP_UPDATE_GRACE_SECONDS).
  ; Moves the instfiles bar along the range NSIS already chose, and keeps the
  ; status line on the latest count. The first call also leaves one log line.
  Function octopShowGraceProgress
    Exch $0
    Push $1
    Push $2
    Push $3
    Push $4
    IntCmp $0 1 octop_grace_intro octop_grace_tick octop_grace_tick
octop_grace_intro:
    !insertmacro octopDetailsOn
    IntCmp $LANGUAGE 2052 octop_grace_zh octop_grace_en octop_grace_en
octop_grace_zh:
    DetailPrint "正在等待 ${PRODUCT_NAME} 退出…"
    Goto octop_grace_intro_done
octop_grace_en:
    DetailPrint "Waiting for ${PRODUCT_NAME} to quit…"
octop_grace_intro_done:
    IfSilent octop_grace_tick octop_grace_textonly
octop_grace_textonly:
    SetDetailsPrint textonly
octop_grace_tick:
    IntCmp $LANGUAGE 2052 octop_grace_tick_zh octop_grace_tick_en octop_grace_tick_en
octop_grace_tick_zh:
    DetailPrint "正在等待 ${PRODUCT_NAME} 退出…（$0/${OCTOP_UPDATE_GRACE_SECONDS}）"
    Goto octop_grace_bar
octop_grace_tick_en:
    DetailPrint "Waiting for ${PRODUCT_NAME} to quit… ($0/${OCTOP_UPDATE_GRACE_SECONDS})"
octop_grace_bar:
    IfSilent octop_grace_done octop_grace_paint
octop_grace_paint:
    FindWindow $2 "#32770" "" $HWNDPARENT
    GetDlgItem $2 $2 1004
    IntCmp $2 0 octop_grace_done octop_grace_range octop_grace_range
octop_grace_range:
    System::Call 'user32::SendMessage(p r2, i ${PBM_GETRANGE}, i 0, p 0) i .r3'
    IntCmp $3 0 octop_grace_done octop_grace_pos octop_grace_pos
octop_grace_pos:
    IntOp $4 $0 * 100
    IntOp $4 $4 / ${OCTOP_UPDATE_GRACE_SECONDS}
    IntOp $4 $4 * $3
    IntOp $4 $4 / 100
    SendMessage $2 ${PBM_SETPOS} $4 0
octop_grace_done:
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd

  ; UTF-16 LE with BOM, which Windows PowerShell -File accepts.
  Function octopOpenPs1
    Exch $0
    FileOpen $0 $0 w
    FileWriteByte $0 255
    FileWriteByte $0 254
    Exch $0
  FunctionEnd

  Function octopWriteRuntimeScripts
    Push $1
    Push "$PLUGINSDIR\octop-extract.ps1"
    Call octopOpenPs1
    Pop $1
    FileWrite $1 "$$ErrorActionPreference='Stop'$\r$\n"
    FileWrite $1 "try {$\r$\n"
    FileWrite $1 "  $$p=Start-Process -FilePath $$env:OCTOP_TAR -ArgumentList '-xf',$$env:OCTOP_ZIP,'-C',$$env:OCTOP_DEST,'--strip-components=1' -WindowStyle Hidden -PassThru$\r$\n"
    FileWrite $1 "  Set-Content -LiteralPath $$env:OCTOP_TAR_PID -Value $$p.Id -Encoding ascii$\r$\n"
    FileWrite $1 "  Wait-Process -Id $$p.Id$\r$\n"
    FileWrite $1 "  $$code=$$p.ExitCode$\r$\n"
    FileWrite $1 "  if ($$null -eq $$code) { $$code=1 }$\r$\n"
    FileWrite $1 "} catch { $$code=1 }$\r$\n"
    FileWrite $1 "Set-Content -LiteralPath $$env:OCTOP_TAR_EXIT -Value $$code -Encoding ascii$\r$\n"
    FileClose $1

    Push "$PLUGINSDIR\octop-progress.ps1"
    Call octopOpenPs1
    Pop $1
    FileWrite $1 "$$ErrorActionPreference='Stop'$\r$\n"
    FileWrite $1 "$$pct=0$\r$\n"
    FileWrite $1 "$$state='run'$\r$\n"
    FileWrite $1 "$$code=''$\r$\n"
    FileWrite $1 "try {$\r$\n"
    FileWrite $1 "  if (Test-Path -LiteralPath $$env:OCTOP_TAR_EXIT) {$\r$\n"
    FileWrite $1 "    $$state='don'$\r$\n"
    FileWrite $1 "    $$code=((Get-Content -LiteralPath $$env:OCTOP_TAR_EXIT -Raw).Trim())$\r$\n"
    FileWrite $1 "  }$\r$\n"
    FileWrite $1 "  $$total=0L$\r$\n"
    FileWrite $1 "  $$base=0L$\r$\n"
    FileWrite $1 "  [void][int64]::TryParse([string]$$env:OCTOP_UNCOMPRESSED,[ref]$$total)$\r$\n"
    FileWrite $1 "  [void][int64]::TryParse([string]$$env:OCTOP_FREE0,[ref]$$base)$\r$\n"
    FileWrite $1 "  if ($$total -gt 0 -and $$base -gt 0) {$\r$\n"
    FileWrite $1 "    $$free=[int64](Get-PSDrive -Name $$env:OCTOP_VOL).Free$\r$\n"
    FileWrite $1 "    $$used=$$base-$$free$\r$\n"
    FileWrite $1 "    if ($$used -lt 0) { $$used=0 }$\r$\n"
    FileWrite $1 "    $$pct=[int](($$used*90)/$$total)$\r$\n"
    FileWrite $1 "    if ($$pct -gt 90) { $$pct=90 }$\r$\n"
    FileWrite $1 "  } else {$\r$\n"
    FileWrite $1 "    $$elapsed=0$\r$\n"
    FileWrite $1 "    [void][int]::TryParse([string]$$env:OCTOP_ELAPSED,[ref]$$elapsed)$\r$\n"
    FileWrite $1 "    $$pct=[Math]::Min(89,[int]($$elapsed/2))$\r$\n"
    FileWrite $1 "  }$\r$\n"
    FileWrite $1 "} catch {$\r$\n"
    FileWrite $1 "  $$elapsed=0$\r$\n"
    FileWrite $1 "  [void][int]::TryParse([string]$$env:OCTOP_ELAPSED,[ref]$$elapsed)$\r$\n"
    FileWrite $1 "  $$pct=[Math]::Min(89,[int]($$elapsed/2))$\r$\n"
    FileWrite $1 "}$\r$\n"
    FileWrite $1 "Write-Output ('{0} {1:d3} {2}' -f $$state,$$pct,$$code)$\r$\n"
    FileClose $1

    Push "$PLUGINSDIR\octop-compile.ps1"
    Call octopOpenPs1
    Pop $1
    FileWrite $1 "$$ErrorActionPreference='Stop'$\r$\n"
    FileWrite $1 "try {$\r$\n"
    FileWrite $1 "  $$p=Start-Process -FilePath $$env:OCTOP_PY -ArgumentList '-m','compileall','-q','-j0',$$env:OCTOP_PACKAGES -WindowStyle Hidden -PassThru$\r$\n"
    FileWrite $1 "  Set-Content -LiteralPath $$env:OCTOP_PYC_PID -Value $$p.Id -Encoding ascii$\r$\n"
    FileWrite $1 "  Wait-Process -Id $$p.Id$\r$\n"
    FileWrite $1 "  $$code=$$p.ExitCode$\r$\n"
    FileWrite $1 "  if ($$null -eq $$code) { $$code=1 }$\r$\n"
    FileWrite $1 "} catch { $$code=1 }$\r$\n"
    FileWrite $1 "Set-Content -LiteralPath $$env:OCTOP_PYC_EXIT -Value $$code -Encoding ascii$\r$\n"
    FileClose $1
    Pop $1
  FunctionEnd

  ; Caller sets OCTOP_TAR, OCTOP_ZIP, OCTOP_DEST, OCTOP_VOL. Result in
  ; $OctopStepResult: "0" extracted, "1" failed. Registers are preserved.
  ; tar is started aside so this thread can move the progress bar; NSIS file
  ; copy has already filled it, and a blocking tar would leave it stuck.
  Function octopRunExtract
    Push $0
    Push $1
    Push $2
    Push $3
    Push $4
    Push $5
    Push $6
    Push $7
    StrCpy $OctopStepResult "1"
    Call octopFindPowerShell
    StrCmp $0 "" octop_ex_return
    System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_PS", t "$0")'
    System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_EXTRACT_PS1", t "$PLUGINSDIR\octop-extract.ps1")'
    System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_TAR_EXIT", t "$PLUGINSDIR\octop-tar.exit")'
    System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_TAR_PID", t "$PLUGINSDIR\octop-tar.pid")'
    System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_PYC_EXIT", t "$PLUGINSDIR\octop-pyc.exit")'
    System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_PYC_PID", t "$PLUGINSDIR\octop-pyc.pid")'
    Call octopWriteRuntimeScripts
    Delete "$PLUGINSDIR\octop-tar.exit"
    Delete "$PLUGINSDIR\octop-tar.pid"
    nsExec::ExecToStack `"$0" -NoProfile -NonInteractive -Command "Add-Type -AssemblyName System.IO.Compression.FileSystem; $$z=[IO.Compression.ZipFile]::OpenRead($$env:OCTOP_ZIP); $$s=[int64]0; foreach($$e in $$z.Entries){ $$s += $$e.Length }; $$z.Dispose(); Write-Output $$s"`
    Pop $1
    Pop $2
    Push $2
    Call octopStripLine
    Pop $2
    StrCpy $3 $2 1
    StrCpy $4 "0"
octop_ex_digit:
    StrCmp $3 $4 octop_ex_size_ok
    StrCmp $4 "9" octop_ex_size_bad
    IntOp $4 $4 + 1
    Goto octop_ex_digit
octop_ex_size_bad:
    StrCpy $2 "0"
octop_ex_size_ok:
    System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_UNCOMPRESSED", t "$2")'
    nsExec::ExecToStack `"$0" -NoProfile -NonInteractive -Command "Write-Output ([string](Get-PSDrive -Name $$env:OCTOP_VOL).Free)"`
    Pop $1
    Pop $2
    Push $2
    Call octopStripLine
    Pop $2
    StrCpy $3 $2 1
    StrCpy $4 "0"
octop_ex_free_digit:
    StrCmp $3 $4 octop_ex_free_ok
    StrCmp $4 "9" octop_ex_free_bad
    IntOp $4 $4 + 1
    Goto octop_ex_free_digit
octop_ex_free_bad:
    StrCpy $2 "0"
octop_ex_free_ok:
    System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_FREE0", t "$2")'
    IfSilent octop_ex_start octop_ex_textonly
octop_ex_textonly:
    SetDetailsPrint textonly
octop_ex_start:
    Push "0"
    Call octopSetOwnedPercent
    Push "0"
    Call octopPrintExtractPercent
    nsExec::Exec `"$0" -NoProfile -NonInteractive -Command "Start-Process -FilePath $$env:OCTOP_PS -ArgumentList '-NoProfile','-NonInteractive','-File',$$env:OCTOP_EXTRACT_PS1 -WindowStyle Hidden"`
    Pop $1
    StrCpy $5 "0"
    StrCpy $7 ""
octop_ex_loop:
    IntCmp $5 ${OCTOP_EXTRACT_TIMEOUT_SECONDS} octop_ex_timeout
    System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_ELAPSED", t "$5")'
    nsExec::ExecToStack `"$0" -NoProfile -NonInteractive -File "$PLUGINSDIR\octop-progress.ps1"`
    Pop $1
    Pop $2
    Push $2
    Call octopStripLine
    Pop $2
    StrCpy $3 $2 3
    StrCpy $4 $2 3 4
    StrCmp $4 "" octop_ex_fallback
    ClearErrors
    IntOp $4 $4 + 0
    IfErrors octop_ex_fallback octop_ex_have_pct
octop_ex_fallback:
    IntOp $4 $5 / 2
    IntCmp $4 89 octop_ex_have_pct octop_ex_have_pct octop_ex_fallback_cap
octop_ex_fallback_cap:
    StrCpy $4 "89"
octop_ex_have_pct:
    Push $4
    Call octopSetOwnedPercent
    StrCmp $4 $7 octop_ex_same
    StrCpy $7 $4
    Push $4
    Call octopPrintExtractPercent
octop_ex_same:
    StrCmp $3 "don" octop_ex_finished
    IntOp $5 $5 + 1
    Sleep 1000
    Goto octop_ex_loop
octop_ex_finished:
    StrCpy $6 $2 "" 8
    Push $6
    Call octopStripLine
    Pop $6
    StrCmp $6 "0" octop_ex_ok octop_ex_return
octop_ex_ok:
    StrCpy $OctopStepResult "0"
    Push "90"
    Call octopSetOwnedPercent
    Goto octop_ex_return
octop_ex_timeout:
    nsExec::Exec `"$0" -NoProfile -NonInteractive -Command "if (Test-Path -LiteralPath $$env:OCTOP_TAR_PID) { Stop-Process -Id ([int](Get-Content -LiteralPath $$env:OCTOP_TAR_PID -Raw).Trim()) -Force -ErrorAction SilentlyContinue }"`
    Pop $1
octop_ex_return:
    !insertmacro octopDetailsOn
    Pop $7
    Pop $6
    Pop $5
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd

  ; Caller sets OCTOP_PY and OCTOP_PACKAGES. Extract already set the exit/pid
  ; paths. $OctopStepResult is the compileall exit code ("1" on timeout).
  Function octopRunCompile
    Push $0
    Push $1
    Push $2
    Push $3
    Push $4
    Push $5
    StrCpy $OctopStepResult "1"
    Call octopFindPowerShell
    StrCmp $0 "" octop_pyc_return
    Delete "$PLUGINSDIR\octop-pyc.exit"
    Delete "$PLUGINSDIR\octop-pyc.pid"
    IfSilent octop_pyc_start octop_pyc_textonly
octop_pyc_textonly:
    SetDetailsPrint textonly
octop_pyc_start:
    System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_COMPILE_PS1", t "$PLUGINSDIR\octop-compile.ps1")'
    nsExec::Exec `"$0" -NoProfile -NonInteractive -Command "Start-Process -FilePath $$env:OCTOP_PS -ArgumentList '-NoProfile','-NonInteractive','-File',$$env:OCTOP_COMPILE_PS1 -WindowStyle Hidden"`
    Pop $1
    StrCpy $5 "0"
    StrCpy $3 ""
octop_pyc_loop:
    IntCmp $5 ${OCTOP_EXTRACT_TIMEOUT_SECONDS} octop_pyc_timeout
    IntOp $4 $5 + 30
    IntOp $2 $5 * 9
    IntOp $2 $2 / $4
    IntOp $2 $2 + 90
    Push $2
    Call octopSetOwnedPercent
    StrCmp $2 $3 octop_pyc_same
    StrCpy $3 $2
    Push $2
    Call octopPrintCompilePercent
octop_pyc_same:
    IfFileExists "$PLUGINSDIR\octop-pyc.exit" octop_pyc_read
    IntOp $5 $5 + 1
    Sleep 1000
    Goto octop_pyc_loop
octop_pyc_read:
    nsExec::ExecToStack `"$0" -NoProfile -NonInteractive -Command "(Get-Content -LiteralPath $$env:OCTOP_PYC_EXIT -Raw).Trim()"`
    Pop $1
    Pop $2
    Push $2
    Call octopStripLine
    Pop $2
    StrCmp $2 "" octop_pyc_return
    StrCpy $OctopStepResult $2
    Goto octop_pyc_return
octop_pyc_timeout:
    nsExec::Exec `"$0" -NoProfile -NonInteractive -Command "if (Test-Path -LiteralPath $$env:OCTOP_PYC_PID) { Stop-Process -Id ([int](Get-Content -LiteralPath $$env:OCTOP_PYC_PID -Raw).Trim()) -Force -ErrorAction SilentlyContinue }"`
    Pop $1
octop_pyc_return:
    !insertmacro octopDetailsOn
    Pop $5
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  FunctionEnd
  !endif
!macroend

!macro octopDetailsOn
  ${IfNot} ${Silent}
    ; installSection sets this to none, which drops DetailPrint entirely.
    ; textonly only updates the status line above the progress bar, so the
    ; details list stays empty. both fills that list and the status line.
    ; CopyFiles /SILENT and a quiet tar keep the runtime's files out of it.
    SetDetailsPrint both
  ${EndIf}
!macroend

; Do not define customFiles_<arch>. electron-builder emits that macro when
; resources contain a precompressed file (resources/portable/*.zip) and uses
; it to pack the zip. A second definition aborts makensis with
; "macro named customFiles_x64 already exists". customInstall prints the
; copied-files line after that macro has run.

!macro octopWriteDesktopLink
  CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
  ClearErrors
  WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
  System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
!macroend

; Finish page: keep "run" and add the desktop-shortcut checkbox.
; Fresh installs start checked. Updates start unchecked so a removed
; shortcut is not put back unless the user asks.
!macro customFinishPage
  !define MUI_PAGE_CUSTOMFUNCTION_PRE octopFinishPre
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW octopFinishShow
  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_FUNCTION StartApp
  !define MUI_FINISHPAGE_SHOWREADME
  !define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
  !define MUI_FINISHPAGE_SHOWREADME_TEXT "$OctopDesktopLabel"
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION octopCreateDesktopShortcut
  !insertmacro MUI_PAGE_FINISH

  Function octopFinishPre
    IntCmp $LANGUAGE 2052 octop_fin_zh octop_fin_en octop_fin_en
octop_fin_zh:
    StrCpy $OctopDesktopLabel "创建桌面快捷方式"
    Goto octop_fin_pre_end
octop_fin_en:
    StrCpy $OctopDesktopLabel "Create a desktop shortcut"
octop_fin_pre_end:
  FunctionEnd

  Function octopFinishShow
    ${IfNot} ${isUpdated}
      ${NSD_Check} $mui.FinishPage.ShowReadme
    ${EndIf}
  FunctionEnd

  Function StartApp
    ${If} ${isUpdated}
      StrCpy $1 "--updated"
    ${Else}
      StrCpy $1 ""
    ${EndIf}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
  FunctionEnd

  Function octopCreateDesktopShortcut
    !insertmacro octopWriteDesktopLink
  FunctionEnd
!macroend

; Same rule as DeepSeek Harness customCheckAppRunning: match this install's
; executable, not another Octop.exe. An update waits OCTOP_UPDATE_GRACE_SECONDS
; for the shell to leave the tray and shows that wait on the progress page.
; Otherwise stop and ask the user to quit. Never taskkill.
!macro customCheckAppRunning
  Push $0
  Push $1
  Push $2
  StrCpy $0 "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"
  ${IfNot} ${FileExists} "$0"
    StrCpy $0 "$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe"
  ${EndIf}
  System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_INSTALL_EXE", t "$INSTDIR\${APP_EXECUTABLE_FILENAME}")'
  StrCpy $1 0
octop_run_probe:
  nsExec::Exec `"$0" -NoProfile -NonInteractive -Command "try { $$e = [IO.Path]::GetFullPath([Environment]::GetEnvironmentVariable('OCTOP_INSTALL_EXE')); $$hit = $$false; Get-CimInstance Win32_Process | ForEach-Object { if ($$_.ExecutablePath) { try { if ([string]::Equals([IO.Path]::GetFullPath($$_.ExecutablePath), $$e, 'OrdinalIgnoreCase')) { $$hit = $$true } } catch {} } }; if ($$hit) { exit 0 } else { exit 1 } } catch { exit 2 }"`
  Pop $2
  IntCmp $2 0 octop_run_alive
  IntCmp $2 1 octop_run_free octop_run_bad octop_run_bad
octop_run_alive:
  ${If} ${isUpdated}
    IntCmp $1 ${OCTOP_UPDATE_GRACE_SECONDS} octop_run_busy octop_run_wait octop_run_busy
octop_run_wait:
    IntOp $1 $1 + 1
    !ifndef BUILD_UNINSTALLER
      Push $1
      Call octopShowGraceProgress
    !endif
    Sleep 1000
    Goto octop_run_probe
  ${EndIf}
octop_run_busy:
  IntCmp $LANGUAGE 2052 octop_run_zh octop_run_en octop_run_en
octop_run_zh:
  MessageBox MB_OK|MB_ICONINFORMATION "${PRODUCT_NAME} 正在运行，请先在系统托盘中退出应用后重试。" /SD IDOK
  Goto octop_run_quit
octop_run_en:
  MessageBox MB_OK|MB_ICONINFORMATION "${PRODUCT_NAME} is running. Quit it from the system tray and try again." /SD IDOK
octop_run_quit:
  SetErrorLevel 2
  Quit
octop_run_bad:
  IntCmp $LANGUAGE 2052 octop_run_bad_zh octop_run_bad_en octop_run_bad_en
octop_run_bad_zh:
  MessageBox MB_OK|MB_ICONEXCLAMATION "无法确认 ${PRODUCT_NAME} 是否仍在运行，请退出应用后重试。" /SD IDOK
  Goto octop_run_quit
octop_run_bad_en:
  MessageBox MB_OK|MB_ICONEXCLAMATION "Could not check whether ${PRODUCT_NAME} is still running. Quit it and try again." /SD IDOK
  Goto octop_run_quit
octop_run_free:
  !insertmacro octopDetailsOn
  IntCmp $LANGUAGE 2052 octop_run_log_zh octop_run_log_en octop_run_log_en
octop_run_log_zh:
  DetailPrint "正在安装应用程序文件…"
  Goto octop_run_log_done
octop_run_log_en:
  DetailPrint "Installing application files…"
octop_run_log_done:
  Pop $2
  Pop $1
  Pop $0
!macroend

; Expand the green portable zip on the instfiles page. tar and compileall run
; off this thread so the progress bar can move; a blocking nsExec leaves it stuck.
; The zip stays in $INSTDIR\resources\portable (installer-owned). The tree is
; written to $INSTDIR\resources\sidecar so uninstall can delete it. tar.exe
; (Windows 10+) writes the ~40k files; packing each one as an NSIS payload is slower.
;
; A 32-bit installer on 64-bit Windows is redirected out of System32, so try
; Sysnative first. A 64-bit installer has no Sysnative and uses System32.

!macro customInstall
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5
  !insertmacro octopDetailsOn
  Call octopAppFilesCopied
  IntCmp $LANGUAGE 2052 octop_rt_log_zh octop_rt_log_en octop_rt_log_en
octop_rt_log_zh:
  DetailPrint "正在展开 Python 运行时…"
  Goto octop_rt_log_done
octop_rt_log_en:
  DetailPrint "Extracting the Python runtime…"
octop_rt_log_done:
  StrCpy $0 "$INSTDIR\resources\portable"
  IfFileExists "$0\portable-version.json" octop_rt_find octop_rt_fail
octop_rt_find:
  ClearErrors
  FindFirst $1 $2 "$0\Octop-portable-*.zip"
  IfErrors octop_rt_fail
  StrCpy $3 "$INSTDIR\resources\sidecar"
  RMDir /r "$3"
  CreateDirectory "$3"
  StrCpy $4 "$WINDIR\Sysnative\tar.exe"
  IfFileExists "$4" octop_rt_extract 0
  StrCpy $4 "$WINDIR\System32\tar.exe"
  IfFileExists "$4" octop_rt_extract octop_rt_close_fail
octop_rt_extract:
  IntCmp $LANGUAGE 2052 octop_rt_tar_zh octop_rt_tar_en octop_rt_tar_en
octop_rt_tar_zh:
  DetailPrint "正在将 $2 写入 resources\sidecar…"
  Goto octop_rt_tar_run
octop_rt_tar_en:
  DetailPrint "Writing $2 to resources\sidecar…"
octop_rt_tar_run:
  FindClose $1
  StrCpy $5 $3 1
  System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_TAR", t "$4")'
  System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_ZIP", t "$0\$2")'
  System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_DEST", t "$3")'
  System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_VOL", t "$5")'
  Call octopRunExtract
  StrCmp $OctopStepResult "0" octop_rt_check octop_rt_fail_closed
octop_rt_check:
  IfFileExists "$3\launch.py" 0 octop_rt_fail_closed
  IfFileExists "$3\runtime\python.exe" octop_rt_ok octop_rt_fail_closed
octop_rt_close_fail:
  FindClose $1
  Goto octop_rt_fail_closed
octop_rt_ok:
  ; Same directory the desktop shell passes as PYTHONPYCACHEPREFIX. Compile
  ; here so the first launch does not write bytecode. A failure only skips
  ; the warmup; the extracted tree is already usable.
  ReadEnvStr $5 OCTOP_HOME
  StrCmp $5 "" 0 octop_pyc_home
  StrCpy $5 "$PROFILE\.octop"
octop_pyc_home:
  CreateDirectory "$5\pyc"
  System::Call 'Kernel32::SetEnvironmentVariable(t "PYTHONPYCACHEPREFIX", t "$5\pyc")'
  StrCpy $4 "$3\runtime\python.exe"
  IntCmp $LANGUAGE 2052 octop_pyc_zh octop_pyc_en octop_pyc_en
octop_pyc_zh:
  DetailPrint "正在编译 Python 字节码到 $5\pyc…"
  Goto octop_pyc_run
octop_pyc_en:
  DetailPrint "Compiling Python bytecode into $5\pyc…"
octop_pyc_run:
  System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_PY", t "$4")'
  System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_PACKAGES", t "$3\packages")'
  Call octopRunCompile
  StrCpy $4 $OctopStepResult
  System::Call 'Kernel32::SetEnvironmentVariable(t "PYTHONPYCACHEPREFIX", p 0)'
  StrCmp $4 "0" octop_pyc_ready octop_pyc_warn
octop_pyc_warn:
  IntCmp $LANGUAGE 2052 octop_pyc_warn_zh octop_pyc_warn_en octop_pyc_warn_en
octop_pyc_warn_zh:
  DetailPrint "字节码编译未完成（$4）。首次启动会再编译。"
  Goto octop_pyc_ready
octop_pyc_warn_en:
  DetailPrint "Bytecode compile did not finish ($4). The first launch will compile it."
octop_pyc_ready:
  Push "100"
  Call octopSetOwnedPercent
  IntCmp $LANGUAGE 2052 octop_rt_ok_zh octop_rt_ok_en octop_rt_ok_en
octop_rt_ok_zh:
  DetailPrint "Python 运行时已就绪。"
  Goto octop_rt_ok_done
octop_rt_ok_en:
  DetailPrint "Python runtime is ready."
octop_rt_ok_done:
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
  ${If} ${Silent}
  ${AndIfNot} ${isNoDesktopShortcut}
  ${AndIf} $keepShortcuts == "false"
    !insertmacro octopWriteDesktopLink
  ${EndIf}
  Goto octop_rt_end
octop_rt_fail:
octop_rt_fail_closed:
  MessageBox MB_ICONSTOP "未能展开 Python 运行时（resources\sidecar）。$\r$\n安装已中止。"
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
  Abort
octop_rt_end:
!macroend

!macro customUnInstall
  IfFileExists "$newDesktopLink" 0 octop_un_old_link
    WinShell::UninstShortcut "$newDesktopLink"
    Delete "$newDesktopLink"
octop_un_old_link:
  IfFileExists "$oldDesktopLink" 0 octop_un_sidecar
    WinShell::UninstShortcut "$oldDesktopLink"
    Delete "$oldDesktopLink"
octop_un_sidecar:
  RMDir /r "$INSTDIR\resources\sidecar"
  ; pyc is a cache inside the user-data directory. Drop only that directory;
  ; the next install runs compileall again. Database, workspace, and config stay.
  Push $0
  ReadEnvStr $0 OCTOP_HOME
  StrCmp $0 "" 0 octop_un_pyc_dir
  StrCpy $0 "$PROFILE\.octop"
octop_un_pyc_dir:
  StrCmp $0 "" octop_un_pyc_done
  IntCmp $LANGUAGE 2052 octop_un_pyc_zh octop_un_pyc_en octop_un_pyc_en
octop_un_pyc_zh:
  DetailPrint "正在删除字节码缓存 $0\pyc…"
  Goto octop_un_pyc_rm
octop_un_pyc_en:
  DetailPrint "Removing bytecode cache $0\pyc…"
octop_un_pyc_rm:
  RMDir /r "$0\pyc"
octop_un_pyc_done:
  Pop $0
!macroend
