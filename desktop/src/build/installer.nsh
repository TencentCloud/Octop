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
!define OCTOP_EXTRACT_TIMEOUT_SECONDS 600
; Fail fast if the hidden worker has not spawned tar/python within this window.
!define OCTOP_EXTRACT_START_TIMEOUT_SECONDS 30
; Allow a brief window after tar exits for the wrapper to flush its exit marker.
!define OCTOP_EXTRACT_FINISH_GRACE_SECONDS 15
; Abort after this many consecutive invalid progress probe calls.
!define OCTOP_PROBE_ERROR_LIMIT 3

!ifndef BUILD_UNINSTALLER
Var OctopDesktopLabel
Var OctopStepResult
Var OctopFailReason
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

  Function octopPrintExtractStarting
    IntCmp $LANGUAGE 2052 octop_pxs_zh octop_pxs_en octop_pxs_en
octop_pxs_zh:
    DetailPrint "正在启动 Python 运行时解压…"
    Goto octop_pxs_done
octop_pxs_en:
    DetailPrint "Starting Python runtime extraction…"
octop_pxs_done:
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

  ; Stack: 3-digit string (e.g. "008", "090") -> decimal "0".."90", or "-1".
  ; Accumulates digits directly so leading zeros are never treated as octal
  ; and non-numeric strings never silently turn into 0.
  Function octopParsePct
    Exch $0
    Push $1
    Push $2
    Push $3
    Push $4
    StrLen $1 $0
    IntCmp $1 3 octop_pp_len_ok octop_pp_bad octop_pp_bad
octop_pp_len_ok:
    StrCpy $1 0
    StrCpy $2 0
octop_pp_loop:
    IntCmp $1 3 octop_pp_done octop_pp_char octop_pp_done
octop_pp_char:
    StrCpy $3 $0 1 $1
    StrCpy $4 0
octop_pp_digit:
    StrCmp $3 "$4" octop_pp_digit_ok
    StrCmp $4 "9" octop_pp_bad
    IntOp $4 $4 + 1
    Goto octop_pp_digit
octop_pp_digit_ok:
    IntOp $2 $2 * 10
    IntOp $2 $2 + $4
    IntOp $1 $1 + 1
    Goto octop_pp_loop
octop_pp_done:
    IntCmp $2 90 octop_pp_ok octop_pp_ok octop_pp_cap
octop_pp_cap:
    StrCpy $2 "90"
octop_pp_ok:
    StrCpy $0 "$2"
    Goto octop_pp_ret
octop_pp_bad:
    StrCpy $0 "-1"
octop_pp_ret:
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Exch $0
  FunctionEnd

  ; Stack: candidate string -> unsigned decimal digits, or "0".
  Function octopSanitizeUint
    Exch $0
    Push $1
    Push $2
    Push $3
    StrLen $1 $0
    IntCmp $1 0 octop_su_zero octop_su_zero octop_su_check
octop_su_check:
    StrCpy $2 0
octop_su_loop:
    IntCmp $2 $1 octop_su_done octop_su_char octop_su_done
octop_su_char:
    StrCpy $3 $0 1 $2
    Push $4
    StrCpy $4 0
octop_su_digit:
    StrCmp $3 "$4" octop_su_digit_ok
    StrCmp $4 "9" octop_su_digit_bad
    IntOp $4 $4 + 1
    Goto octop_su_digit
octop_su_digit_bad:
    Pop $4
    Goto octop_su_zero
octop_su_digit_ok:
    Pop $4
    IntOp $2 $2 + 1
    Goto octop_su_loop
octop_su_zero:
    StrCpy $0 "0"
octop_su_done:
    Pop $3
    Pop $2
    Pop $1
    Exch $0
  FunctionEnd

  ; Stack: pid-file-path, powershell-exe. Stops the process if still alive.
  Function octopStopByPidFile
    Exch $0
    Exch
    Exch $1
    Push $2
    IfFileExists "$1" 0 octop_stop_done
    System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_STOP_PID", t "$1")'
    nsExec::Exec `"$0" -NoProfile -NonInteractive -Command "$$f=$$env:OCTOP_STOP_PID; if (-not [string]::IsNullOrWhiteSpace($$f) -and (Test-Path -LiteralPath $$f)) { $$r=[IO.File]::ReadAllText($$f).Trim(); $$id=0; if ([int]::TryParse($$r,[ref]$$id) -and $$id -gt 0) { Stop-Process -Id $$id -Force -ErrorAction SilentlyContinue } }"`
    Pop $2
octop_stop_done:
    Pop $2
    Pop $1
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

  ; Pure 7-bit ASCII scripts: FileWrite writes single-byte ANSI even in Unicode
  ; NSIS, so writing a UTF-16 LE BOM would corrupt the script for PowerShell.
  Function octopOpenPs1
    Exch $0
    ClearErrors
    FileOpen $0 $0 w
    Exch $0
  FunctionEnd

  ; Writes the three pure-ASCII PowerShell helpers to $PLUGINSDIR.
  ; Stack: -> "0" on success, "1" on write error.
  Function octopWriteRuntimeScripts
    Push $1
    Push $2
    StrCpy $2 "1"
    StrCpy $1 ""
    Push "$PLUGINSDIR\octop-extract.ps1"
    Call octopOpenPs1
    Pop $1
    IfErrors octop_ws_err
    FileWrite $1 "param([string]$$Tar=$$env:OCTOP_TAR,[string]$$Zip=$$env:OCTOP_ZIP,[string]$$Dest=$$env:OCTOP_DEST,[string]$$PidFile=$$env:OCTOP_TAR_PID,[string]$$ExitFile=$$env:OCTOP_TAR_EXIT,[string]$$ErrFile=$$env:OCTOP_TAR_ERR)$\r$\n"
    FileWrite $1 "$$ErrorActionPreference='Stop'$\r$\n"
    FileWrite $1 "$$code=1$\r$\n"
    FileWrite $1 "$$errMsg=''$\r$\n"
    FileWrite $1 "function Quote-Arg([string]$$s){ $$q=[string][char]34; $$q + ($$s -replace ('(\\*)'+$$q),('$$1$$1\'+$$q) -replace '(\\+)$$','$$1$$1') + $$q }$\r$\n"
    FileWrite $1 "try {$\r$\n"
    FileWrite $1 "  if ([string]::IsNullOrWhiteSpace($$ExitFile)) { throw 'missing exit path' }$\r$\n"
    FileWrite $1 "  if ([string]::IsNullOrWhiteSpace($$PidFile)) { throw 'missing pid path' }$\r$\n"
    FileWrite $1 "  if (-not [string]::IsNullOrWhiteSpace($$Tar) -and -not (Test-Path -LiteralPath $$Tar)) { $$alt=$$Tar -replace '(?i)\\Sysnative\\','\System32\'; if (Test-Path -LiteralPath $$alt) { $$Tar=$$alt } else { $$alt=$$Tar -replace '(?i)\\System32\\','\Sysnative\'; if (Test-Path -LiteralPath $$alt) { $$Tar=$$alt } } }$\r$\n"
    FileWrite $1 "  if ([string]::IsNullOrWhiteSpace($$Tar) -or -not (Test-Path -LiteralPath $$Tar)) { throw 'tar not found' }$\r$\n"
    FileWrite $1 "  if ([string]::IsNullOrWhiteSpace($$Zip) -or -not (Test-Path -LiteralPath $$Zip)) { throw 'zip not found' }$\r$\n"
    FileWrite $1 "  if ([string]::IsNullOrWhiteSpace($$Dest)) { throw 'missing dest path' }$\r$\n"
    FileWrite $1 "  $$psi=New-Object System.Diagnostics.ProcessStartInfo$\r$\n"
    FileWrite $1 "  $$psi.FileName=$$Tar$\r$\n"
    FileWrite $1 "  $$psi.Arguments='-xf ' + (Quote-Arg $$Zip) + ' -C ' + (Quote-Arg $$Dest) + ' --strip-components=1'$\r$\n"
    FileWrite $1 "  $$psi.UseShellExecute=$$false$\r$\n"
    FileWrite $1 "  $$psi.CreateNoWindow=$$true$\r$\n"
    FileWrite $1 "  $$psi.RedirectStandardError=$$true$\r$\n"
    FileWrite $1 "  $$p=[System.Diagnostics.Process]::Start($$psi)$\r$\n"
    FileWrite $1 "  [IO.File]::WriteAllText($$PidFile,[string]$$p.Id,[Text.Encoding]::ASCII)$\r$\n"
    FileWrite $1 "  $$stderr=$$p.StandardError.ReadToEnd()$\r$\n"
    FileWrite $1 "  $$p.WaitForExit()$\r$\n"
    FileWrite $1 "  $$code=$$p.ExitCode$\r$\n"
    FileWrite $1 "  if ($$null -eq $$code) { $$code=1 }$\r$\n"
    FileWrite $1 "  if ($$code -ne 0 -and -not [string]::IsNullOrWhiteSpace($$stderr)) { $$errMsg=$$stderr.Trim() }$\r$\n"
    FileWrite $1 "} catch {$\r$\n"
    FileWrite $1 "  $$code=1$\r$\n"
    FileWrite $1 "  if ($$_.Exception -and -not [string]::IsNullOrWhiteSpace($$_.Exception.Message)) { $$errMsg=$$_.Exception.Message } else { $$errMsg='extract failed' }$\r$\n"
    FileWrite $1 "} finally {$\r$\n"
    FileWrite $1 "  if (-not [string]::IsNullOrWhiteSpace($$ErrFile) -and -not [string]::IsNullOrWhiteSpace($$errMsg)) { try { [IO.File]::WriteAllText($$ErrFile,$$errMsg,[Text.Encoding]::Default) } catch {} }$\r$\n"
    FileWrite $1 "  if (-not [string]::IsNullOrWhiteSpace($$ExitFile)) { try { [IO.File]::WriteAllText($$ExitFile,[string]$$code,[Text.Encoding]::ASCII) } catch {} }$\r$\n"
    FileWrite $1 "}$\r$\n"
    FileClose $1
    StrCpy $1 ""
    IfErrors octop_ws_err

    Push "$PLUGINSDIR\octop-progress.ps1"
    Call octopOpenPs1
    Pop $1
    IfErrors octop_ws_err
    FileWrite $1 "param([string]$$ExitFile=$$env:OCTOP_TAR_EXIT,[string]$$TarPidFile=$$env:OCTOP_TAR_PID,[string]$$WrapPidFile=$$env:OCTOP_EXTRACT_PID,[string]$$Vol=$$env:OCTOP_VOL,[string]$$Uncompressed=$$env:OCTOP_UNCOMPRESSED,[string]$$Free0=$$env:OCTOP_FREE0,[string]$$Elapsed=$$env:OCTOP_ELAPSED,[int]$$StartTimeout=30)$\r$\n"
    FileWrite $1 "$$ErrorActionPreference='Stop'$\r$\n"
    FileWrite $1 "$$pct=0$\r$\n"
    FileWrite $1 "$$state='run'$\r$\n"
    FileWrite $1 "$$code=''$\r$\n"
    FileWrite $1 "function Read-Trim([string]$$p){ if ([string]::IsNullOrWhiteSpace($$p) -or -not (Test-Path -LiteralPath $$p)) { return '' }; return ([IO.File]::ReadAllText($$p).Trim()) }$\r$\n"
    FileWrite $1 "function Test-PidAlive([string]$$p){ $$r=Read-Trim $$p; if ([string]::IsNullOrWhiteSpace($$r)) { return @{exists=$$false;alive=$$false} }; $$id=0; if (-not [int]::TryParse($$r,[ref]$$id) -or $$id -le 0) { return @{exists=$$true;alive=$$false} }; $$pr=Get-Process -Id $$id -ErrorAction SilentlyContinue; if ($$null -eq $$pr) { return @{exists=$$true;alive=$$false} }; try { if ($$pr.HasExited) { return @{exists=$$true;alive=$$false} } } catch {}; return @{exists=$$true;alive=$$true} }$\r$\n"
    FileWrite $1 "function Get-Pct { $$el=0; [void][int]::TryParse([string]$$Elapsed,[ref]$$el); if ($$el -lt 0) { $$el=0 }; $$timePct=[Math]::Min(89,[int]($$el/2)); $$tot=0L; $$b=0L; [void][int64]::TryParse([string]$$Uncompressed,[ref]$$tot); [void][int64]::TryParse([string]$$Free0,[ref]$$b); if ($$tot -gt 0 -and $$b -gt 0 -and -not [string]::IsNullOrWhiteSpace($$Vol)) { try { $$f=[int64](Get-PSDrive -Name $$Vol).Free; $$u=$$b-$$f; if ($$u -lt 0) { $$u=0 }; $$d=[int](($$u*90)/$$tot); if ($$d -gt 90) { $$d=90 }; if ($$d -gt 0) { return $$d } } catch {} }; return $$timePct }$\r$\n"
    FileWrite $1 "try {$\r$\n"
    FileWrite $1 "  if ([string]::IsNullOrWhiteSpace($$ExitFile)) { $$state='err'; $$pct=0; $$code='missing_exit_path' } else {$\r$\n"
    FileWrite $1 "    $$ex=Read-Trim $$ExitFile$\r$\n"
    FileWrite $1 "    if (-not [string]::IsNullOrWhiteSpace($$ex)) {$\r$\n"
    FileWrite $1 "      $$state='don'; $$code=$$ex; if ($$code -eq '0') { $$pct=90 } else { $$pct=(Get-Pct) }$\r$\n"
    FileWrite $1 "    } else {$\r$\n"
    FileWrite $1 "      $$tar=Test-PidAlive $$TarPidFile$\r$\n"
    FileWrite $1 "      $$wrap=Test-PidAlive $$WrapPidFile$\r$\n"
    FileWrite $1 "      $$ex=Read-Trim $$ExitFile$\r$\n"
    FileWrite $1 "      if (-not [string]::IsNullOrWhiteSpace($$ex)) { $$state='don'; $$code=$$ex; if ($$code -eq '0') { $$pct=90 } else { $$pct=(Get-Pct) } }$\r$\n"
    FileWrite $1 "      elseif ($$tar.exists -and $$tar.alive) { $$state='run'; $$pct=(Get-Pct) }$\r$\n"
    FileWrite $1 "      elseif ($$tar.exists) { if ($$wrap.alive) { $$state='fin'; $$pct=(Get-Pct) } else { $$state='err'; $$pct=0; $$code='process_exited' } }$\r$\n"
    FileWrite $1 "      elseif (-not $$wrap.exists) { $$state='err'; $$pct=0; $$code='missing_pid' }$\r$\n"
    FileWrite $1 "      elseif (-not $$wrap.alive) { $$state='err'; $$pct=0; $$code='worker_exited' }$\r$\n"
    FileWrite $1 "      else { $$el=0; [void][int]::TryParse([string]$$Elapsed,[ref]$$el); if ($$el -ge $$StartTimeout) { $$state='err'; $$pct=0; $$code='start_timeout' } else { $$state='ini'; $$pct=0 } }$\r$\n"
    FileWrite $1 "    }$\r$\n"
    FileWrite $1 "  }$\r$\n"
    FileWrite $1 "} catch {$\r$\n"
    FileWrite $1 "  $$state='err'; $$pct=0; $$code='probe_exception'$\r$\n"
    FileWrite $1 "}$\r$\n"
    FileWrite $1 "Write-Output ('{0} {1:d3} {2}' -f $$state,$$pct,$$code)$\r$\n"
    FileClose $1
    StrCpy $1 ""
    IfErrors octop_ws_err

    Push "$PLUGINSDIR\octop-compile.ps1"
    Call octopOpenPs1
    Pop $1
    IfErrors octop_ws_err
    FileWrite $1 "param([string]$$Py=$$env:OCTOP_PY,[string]$$Packages=$$env:OCTOP_PACKAGES,[string]$$PidFile=$$env:OCTOP_PYC_PID,[string]$$ExitFile=$$env:OCTOP_PYC_EXIT)$\r$\n"
    FileWrite $1 "$$ErrorActionPreference='Stop'$\r$\n"
    FileWrite $1 "$$code=1$\r$\n"
    FileWrite $1 "function Quote-Arg([string]$$s){ $$q=[string][char]34; $$q + ($$s -replace ('(\\*)'+$$q),('$$1$$1\'+$$q) -replace '(\\+)$$','$$1$$1') + $$q }$\r$\n"
    FileWrite $1 "try {$\r$\n"
    FileWrite $1 "  if ([string]::IsNullOrWhiteSpace($$ExitFile)) { throw 'missing exit path' }$\r$\n"
    FileWrite $1 "  if ([string]::IsNullOrWhiteSpace($$PidFile)) { throw 'missing pid path' }$\r$\n"
    FileWrite $1 "  if ([string]::IsNullOrWhiteSpace($$Py) -or -not (Test-Path -LiteralPath $$Py)) { throw 'python not found' }$\r$\n"
    FileWrite $1 "  if ([string]::IsNullOrWhiteSpace($$Packages) -or -not (Test-Path -LiteralPath $$Packages)) { throw 'packages not found' }$\r$\n"
    FileWrite $1 "  $$psi=New-Object System.Diagnostics.ProcessStartInfo$\r$\n"
    FileWrite $1 "  $$psi.FileName=$$Py$\r$\n"
    FileWrite $1 "  $$psi.Arguments='-m compileall -q -j0 ' + (Quote-Arg $$Packages)$\r$\n"
    FileWrite $1 "  $$psi.UseShellExecute=$$false$\r$\n"
    FileWrite $1 "  $$psi.CreateNoWindow=$$true$\r$\n"
    FileWrite $1 "  $$p=[System.Diagnostics.Process]::Start($$psi)$\r$\n"
    FileWrite $1 "  [IO.File]::WriteAllText($$PidFile,[string]$$p.Id,[Text.Encoding]::ASCII)$\r$\n"
    FileWrite $1 "  $$p.WaitForExit()$\r$\n"
    FileWrite $1 "  $$code=$$p.ExitCode$\r$\n"
    FileWrite $1 "  if ($$null -eq $$code) { $$code=1 }$\r$\n"
    FileWrite $1 "} catch { $$code=1 } finally {$\r$\n"
    FileWrite $1 "  if (-not [string]::IsNullOrWhiteSpace($$ExitFile)) { try { [IO.File]::WriteAllText($$ExitFile,[string]$$code,[Text.Encoding]::ASCII) } catch {} }$\r$\n"
    FileWrite $1 "}$\r$\n"
    FileClose $1
    StrCpy $1 ""
    IfErrors octop_ws_err
    StrCpy $2 "0"
    Goto octop_ws_done
octop_ws_err:
    StrCmp $1 "" octop_ws_done
    FileClose $1
octop_ws_done:
    StrCpy $1 $2
    Pop $2
    Exch $1
  FunctionEnd

  ; Caller sets OCTOP_TAR, OCTOP_ZIP, OCTOP_DEST, OCTOP_VOL. Result in
  ; $OctopStepResult: "0" extracted, "1" failed (details in $OctopFailReason).
  ; Registers are preserved. tar is started aside so this thread can move the
  ; progress bar; NSIS file copy has already filled it, and a blocking tar
  ; would leave it stuck.
  Function octopRunExtract
    Push $0
    Push $1
    Push $2
    Push $3
    Push $4
    Push $5
    Push $6
    Push $7
    Push $8
    Push $9
    Push $R0
    Push $R1
    Push $R2
    StrCpy $OctopStepResult "1"
    StrCpy $OctopFailReason ""
    Call octopFindPowerShell
    StrCmp $0 "" 0 octop_ex_has_ps
    StrCpy $OctopFailReason "PowerShell not found"
    Goto octop_ex_return
octop_ex_has_ps:
    ReadEnvStr $1 "OCTOP_TAR"
    StrCmp $1 "" 0 +3
    StrCpy $OctopFailReason "missing OCTOP_TAR"
    Goto octop_ex_return
    ReadEnvStr $1 "OCTOP_ZIP"
    StrCmp $1 "" 0 +3
    StrCpy $OctopFailReason "missing OCTOP_ZIP"
    Goto octop_ex_return
    ReadEnvStr $1 "OCTOP_DEST"
    StrCmp $1 "" 0 +3
    StrCpy $OctopFailReason "missing OCTOP_DEST"
    Goto octop_ex_return
    ReadEnvStr $R0 "OCTOP_VOL"
    ; 32-bit NSIS uses $0 (Sysnative) for nsExec, while child 64-bit PowerShell
    ; cannot see Sysnative and resolves System32 directly.
    System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_PS", t "$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe")'
    System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_EXTRACT_PS1", t "$PLUGINSDIR\octop-extract.ps1")'
    System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_EXTRACT_PID", t "$PLUGINSDIR\octop-extract.pid")'
    System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_TAR_EXIT", t "$PLUGINSDIR\octop-tar.exit")'
    System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_TAR_PID", t "$PLUGINSDIR\octop-tar.pid")'
    System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_TAR_ERR", t "$PLUGINSDIR\octop-tar.err")'
    System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_PYC_EXIT", t "$PLUGINSDIR\octop-pyc.exit")'
    System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_PYC_PID", t "$PLUGINSDIR\octop-pyc.pid")'
    System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_COMPILE_PS1", t "$PLUGINSDIR\octop-compile.ps1")'
    System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_COMPILE_PID", t "$PLUGINSDIR\octop-compile.pid")'
    Call octopWriteRuntimeScripts
    Pop $1
    StrCmp $1 "0" octop_ex_scripts_ok
    StrCpy $OctopFailReason "failed to write helper scripts"
    Goto octop_ex_return
octop_ex_scripts_ok:
    Delete "$PLUGINSDIR\octop-tar.exit"
    Delete "$PLUGINSDIR\octop-tar.pid"
    Delete "$PLUGINSDIR\octop-tar.err"
    Delete "$PLUGINSDIR\octop-extract.pid"
    nsExec::ExecToStack `"$0" -NoProfile -NonInteractive -Command "Add-Type -AssemblyName System.IO.Compression.FileSystem; $$z=[IO.Compression.ZipFile]::OpenRead($$env:OCTOP_ZIP); $$s=[int64]0; foreach($$e in $$z.Entries){ $$s += $$e.Length }; $$z.Dispose(); Write-Output $$s"`
    Pop $1
    Pop $2
    StrCmp $1 "0" 0 octop_ex_size_bad
    Push $2
    Call octopStripLine
    Call octopSanitizeUint
    Pop $R1
    Goto octop_ex_size_ok
octop_ex_size_bad:
    StrCpy $R1 "0"
octop_ex_size_ok:
    System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_UNCOMPRESSED", t "$R1")'
    StrCmp $R0 "" octop_ex_free_bad
    nsExec::ExecToStack `"$0" -NoProfile -NonInteractive -Command "Write-Output ([string](Get-PSDrive -Name $$env:OCTOP_VOL).Free)"`
    Pop $1
    Pop $2
    StrCmp $1 "0" 0 octop_ex_free_bad
    Push $2
    Call octopStripLine
    Call octopSanitizeUint
    Pop $R2
    Goto octop_ex_free_ok
octop_ex_free_bad:
    StrCpy $R2 "0"
octop_ex_free_ok:
    System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_FREE0", t "$R2")'
    IfSilent octop_ex_start octop_ex_textonly
octop_ex_textonly:
    SetDetailsPrint textonly
octop_ex_start:
    Push "0"
    Call octopSetOwnedPercent
    Call octopPrintExtractStarting
    nsExec::ExecToStack `"$0" -NoProfile -NonInteractive -Command "$$ErrorActionPreference='Stop'; function q([string]$$s){ $$q=[string][char]34; $$q+($$s -replace ('(\\*)'+$$q),('$$1$$1\'+$$q) -replace '(\\+)$$','$$1$$1')+$$q }; foreach($$k in 'OCTOP_PS','OCTOP_EXTRACT_PS1','OCTOP_EXTRACT_PID','OCTOP_TAR','OCTOP_ZIP','OCTOP_DEST','OCTOP_TAR_PID','OCTOP_TAR_EXIT','OCTOP_TAR_ERR'){ if([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($$k))){ throw ('missing '+$$k) } }; $$ps=Join-Path $$PSHOME 'powershell.exe'; if(-not (Test-Path -LiteralPath $$ps)){ $$ps=$$env:OCTOP_PS }; $$a=(@('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',$$env:OCTOP_EXTRACT_PS1,'-Tar',$$env:OCTOP_TAR,'-Zip',$$env:OCTOP_ZIP,'-Dest',$$env:OCTOP_DEST,'-PidFile',$$env:OCTOP_TAR_PID,'-ExitFile',$$env:OCTOP_TAR_EXIT,'-ErrFile',$$env:OCTOP_TAR_ERR)|ForEach-Object{q $$_})-join ' '; $$p=Start-Process -FilePath $$ps -ArgumentList $$a -WindowStyle Hidden -PassThru; [IO.File]::WriteAllText($$env:OCTOP_EXTRACT_PID,[string]$$p.Id,[Text.Encoding]::ASCII)"`
    Pop $1
    Pop $2
    StrCmp $1 "0" octop_ex_launch_ok
    Push $2
    Call octopStripLine
    Pop $2
    StrCmp $2 "" 0 +3
    StrCpy $OctopFailReason "extractor launch failed (exit $1)"
    Goto octop_ex_return
    StrCpy $OctopFailReason "extractor launch failed ($2)"
    Goto octop_ex_return
octop_ex_launch_ok:
    IfFileExists "$PLUGINSDIR\octop-extract.pid" octop_ex_launched
    StrCpy $OctopFailReason "extractor did not write pid file"
    Goto octop_ex_return
octop_ex_launched:
    StrCpy $5 "0"
    StrCpy $7 "-1"
    StrCpy $8 "0"
    StrCpy $9 "0"
octop_ex_loop:
    IntCmp $5 ${OCTOP_EXTRACT_TIMEOUT_SECONDS} octop_ex_timeout octop_ex_poll octop_ex_timeout
octop_ex_poll:
    System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_ELAPSED", t "$5")'
    nsExec::ExecToStack `"$0" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\octop-progress.ps1" -ExitFile "$PLUGINSDIR\octop-tar.exit" -TarPidFile "$PLUGINSDIR\octop-tar.pid" -WrapPidFile "$PLUGINSDIR\octop-extract.pid" -Vol "$R0" -Uncompressed "$R1" -Free0 "$R2" -Elapsed "$5" -StartTimeout ${OCTOP_EXTRACT_START_TIMEOUT_SECONDS}`
    Pop $1
    Pop $2
    StrCmp $1 "0" 0 octop_ex_probe_err
    Push $2
    Call octopStripLine
    Pop $2
    StrCpy $3 $2 1 3
    StrCmp $3 " " 0 octop_ex_probe_err
    StrCpy $3 $2 3
    StrCmp $3 "don" octop_ex_finished
    StrCmp $3 "err" octop_ex_remote_err
    StrCmp $3 "ini" octop_ex_ini
    StrCmp $3 "run" octop_ex_run
    StrCmp $3 "fin" octop_ex_fin
    Goto octop_ex_probe_err
octop_ex_ini:
    StrCpy $8 "0"
    StrCpy $9 "0"
    Goto octop_ex_sleep
octop_ex_fin:
    StrCpy $8 "0"
    IntOp $9 $9 + 1
    IntCmp $9 ${OCTOP_EXTRACT_FINISH_GRACE_SECONDS} octop_ex_sleep octop_ex_sleep octop_ex_fin_expired
octop_ex_fin_expired:
    StrCpy $OctopFailReason "extractor did not write exit marker"
    Goto octop_ex_kill_and_return
octop_ex_run:
    StrCpy $4 $2 3 4
    Push $4
    Call octopParsePct
    Pop $4
    IntCmp $4 0 octop_ex_run_ok octop_ex_probe_err octop_ex_run_ok
octop_ex_run_ok:
    StrCpy $8 "0"
    StrCpy $9 "0"
    Push $4
    Call octopSetOwnedPercent
    IntCmp $4 $7 octop_ex_sleep octop_ex_sleep octop_ex_show_pct
octop_ex_show_pct:
    StrCpy $7 $4
    Push $4
    Call octopPrintExtractPercent
    Goto octop_ex_sleep
octop_ex_probe_err:
    IntOp $8 $8 + 1
    IntCmp $8 ${OCTOP_PROBE_ERROR_LIMIT} octop_ex_probe_fail octop_ex_sleep octop_ex_probe_fail
octop_ex_probe_fail:
    StrCpy $OctopFailReason "progress probe failed"
    Goto octop_ex_kill_and_return
octop_ex_sleep:
    IntOp $5 $5 + 1
    Sleep 1000
    Goto octop_ex_loop
octop_ex_remote_err:
    StrCpy $6 $2 "" 8
    Push $6
    Call octopStripLine
    Pop $6
    StrCmp $6 "" 0 +2
    StrCpy $6 "unknown"
    StrCpy $OctopFailReason "extract failed ($6)"
    Goto octop_ex_kill_and_return
octop_ex_finished:
    StrCpy $6 $2 "" 8
    Push $6
    Call octopStripLine
    Pop $6
    StrCmp $6 "0" octop_ex_ok
    IfFileExists "$PLUGINSDIR\octop-tar.err" 0 octop_ex_err_code
    ClearErrors
    FileOpen $4 "$PLUGINSDIR\octop-tar.err" r
    IfErrors octop_ex_err_code
    FileRead $4 $OctopFailReason 160
    FileClose $4
    Push $OctopFailReason
    Call octopStripLine
    Pop $OctopFailReason
    StrCmp $OctopFailReason "" 0 octop_ex_return
octop_ex_err_code:
    StrCmp $6 "" 0 +2
    StrCpy $6 "1"
    StrCpy $OctopFailReason "tar exited with code $6"
    Goto octop_ex_return
octop_ex_ok:
    StrCpy $OctopStepResult "0"
    Push "90"
    Call octopSetOwnedPercent
    Push "90"
    Call octopPrintExtractPercent
    Goto octop_ex_return
octop_ex_timeout:
    StrCpy $OctopFailReason "extract timed out"
octop_ex_kill_and_return:
    Push "$PLUGINSDIR\octop-tar.pid"
    Push $0
    Call octopStopByPidFile
    Push "$PLUGINSDIR\octop-extract.pid"
    Push $0
    Call octopStopByPidFile
octop_ex_return:
    !insertmacro octopDetailsOn
    StrCmp $OctopStepResult "0" octop_ex_pop
    StrCmp $OctopFailReason "" octop_ex_pop
    DetailPrint "Python runtime extraction error: $OctopFailReason"
octop_ex_pop:
    Pop $R2
    Pop $R1
    Pop $R0
    Pop $9
    Pop $8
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
  ; paths. $OctopStepResult is the compileall exit code ("1" on timeout/error).
  Function octopRunCompile
    Push $0
    Push $1
    Push $2
    Push $3
    Push $4
    Push $5
    Push $6
    Push $7
    Push $8
    Push $9
    StrCpy $OctopStepResult "1"
    Call octopFindPowerShell
    StrCmp $0 "" octop_pyc_return
    ReadEnvStr $1 "OCTOP_PY"
    StrCmp $1 "" octop_pyc_return
    ReadEnvStr $1 "OCTOP_PACKAGES"
    StrCmp $1 "" octop_pyc_return
    Delete "$PLUGINSDIR\octop-pyc.exit"
    Delete "$PLUGINSDIR\octop-pyc.pid"
    Delete "$PLUGINSDIR\octop-compile.pid"
    IfSilent octop_pyc_start octop_pyc_textonly
octop_pyc_textonly:
    SetDetailsPrint textonly
octop_pyc_start:
    System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_COMPILE_PS1", t "$PLUGINSDIR\octop-compile.ps1")'
    System::Call 'Kernel32::SetEnvironmentVariable(t "OCTOP_COMPILE_PID", t "$PLUGINSDIR\octop-compile.pid")'
    nsExec::ExecToStack `"$0" -NoProfile -NonInteractive -Command "$$ErrorActionPreference='Stop'; function q([string]$$s){ $$q=[string][char]34; $$q+($$s -replace ('(\\*)'+$$q),('$$1$$1\'+$$q) -replace '(\\+)$$','$$1$$1')+$$q }; foreach($$k in 'OCTOP_PS','OCTOP_COMPILE_PS1','OCTOP_COMPILE_PID','OCTOP_PY','OCTOP_PACKAGES','OCTOP_PYC_PID','OCTOP_PYC_EXIT'){ if([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($$k))){ throw ('missing '+$$k) } }; $$ps=Join-Path $$PSHOME 'powershell.exe'; if(-not (Test-Path -LiteralPath $$ps)){ $$ps=$$env:OCTOP_PS }; $$a=(@('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',$$env:OCTOP_COMPILE_PS1,'-Py',$$env:OCTOP_PY,'-Packages',$$env:OCTOP_PACKAGES,'-PidFile',$$env:OCTOP_PYC_PID,'-ExitFile',$$env:OCTOP_PYC_EXIT)|ForEach-Object{q $$_})-join ' '; $$p=Start-Process -FilePath $$ps -ArgumentList $$a -WindowStyle Hidden -PassThru; [IO.File]::WriteAllText($$env:OCTOP_COMPILE_PID,[string]$$p.Id,[Text.Encoding]::ASCII)"`
    Pop $1
    Pop $2
    StrCmp $1 "0" 0 octop_pyc_return
    IfFileExists "$PLUGINSDIR\octop-compile.pid" 0 octop_pyc_return
    StrCpy $5 "0"
    StrCpy $3 ""
    StrCpy $8 "0"
    StrCpy $9 "0"
octop_pyc_loop:
    IntCmp $5 ${OCTOP_EXTRACT_TIMEOUT_SECONDS} octop_pyc_timeout octop_pyc_poll octop_pyc_timeout
octop_pyc_poll:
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
    nsExec::ExecToStack `"$0" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\octop-progress.ps1" -ExitFile "$PLUGINSDIR\octop-pyc.exit" -TarPidFile "$PLUGINSDIR\octop-pyc.pid" -WrapPidFile "$PLUGINSDIR\octop-compile.pid" -Vol "" -Uncompressed "0" -Free0 "0" -Elapsed "$5" -StartTimeout ${OCTOP_EXTRACT_START_TIMEOUT_SECONDS}`
    Pop $1
    Pop $2
    StrCmp $1 "0" 0 octop_pyc_probe_err
    Push $2
    Call octopStripLine
    Pop $2
    StrCpy $7 $2 1 3
    StrCmp $7 " " 0 octop_pyc_probe_err
    StrCpy $7 $2 3
    StrCmp $7 "don" octop_pyc_read
    StrCmp $7 "err" octop_pyc_kill_and_return
    StrCmp $7 "ini" octop_pyc_reset_fin
    StrCmp $7 "run" octop_pyc_reset_fin
    StrCmp $7 "fin" octop_pyc_fin
    Goto octop_pyc_probe_err
octop_pyc_reset_fin:
    StrCpy $8 "0"
    StrCpy $9 "0"
    Goto octop_pyc_sleep
octop_pyc_fin:
    StrCpy $8 "0"
    IntOp $9 $9 + 1
    IntCmp $9 ${OCTOP_EXTRACT_FINISH_GRACE_SECONDS} octop_pyc_sleep octop_pyc_sleep octop_pyc_kill_and_return
octop_pyc_probe_err:
    IntOp $8 $8 + 1
    IntCmp $8 ${OCTOP_PROBE_ERROR_LIMIT} octop_pyc_kill_and_return octop_pyc_sleep octop_pyc_kill_and_return
octop_pyc_sleep:
    IntOp $5 $5 + 1
    Sleep 1000
    Goto octop_pyc_loop
octop_pyc_read:
    StrCpy $6 $2 "" 8
    Push $6
    Call octopStripLine
    Pop $6
    StrCmp $6 "" octop_pyc_return
    StrCpy $OctopStepResult $6
    Goto octop_pyc_return
octop_pyc_timeout:
octop_pyc_kill_and_return:
    Push "$PLUGINSDIR\octop-pyc.pid"
    Push $0
    Call octopStopByPidFile
    Push "$PLUGINSDIR\octop-compile.pid"
    Push $0
    Call octopStopByPidFile
octop_pyc_return:
    !insertmacro octopDetailsOn
    Pop $9
    Pop $8
    Pop $7
    Pop $6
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
  StrCpy $OctopFailReason ""
  StrCpy $0 "$INSTDIR\resources\portable"
  IfFileExists "$0\portable-version.json" octop_rt_find
  StrCpy $OctopFailReason "portable-version.json missing"
  Goto octop_rt_fail
octop_rt_find:
  ClearErrors
  FindFirst $1 $2 "$0\Octop-portable-*.zip"
  IfErrors 0 +3
  StrCpy $OctopFailReason "Octop-portable-*.zip missing"
  Goto octop_rt_fail
  StrCpy $3 "$INSTDIR\resources\sidecar"
  RMDir /r "$3"
  CreateDirectory "$3"
  StrCpy $4 "$WINDIR\Sysnative\tar.exe"
  IfFileExists "$4" octop_rt_tar_native 0
  StrCpy $4 "$WINDIR\System32\tar.exe"
  IfFileExists "$4" octop_rt_extract octop_rt_close_fail
octop_rt_tar_native:
  ; Child 64-bit PowerShell does not see WOW64 Sysnative; pass System32\tar.exe.
  StrCpy $4 "$WINDIR\System32\tar.exe"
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
  IfFileExists "$3\launch.py" 0 octop_rt_incomplete
  IfFileExists "$3\runtime\python.exe" octop_rt_ok octop_rt_incomplete
octop_rt_incomplete:
  StrCpy $OctopFailReason "extracted runtime incomplete"
  Goto octop_rt_fail_closed
octop_rt_close_fail:
  FindClose $1
  StrCpy $OctopFailReason "tar.exe not found"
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
  IntCmp $LANGUAGE 2052 octop_rt_msg_zh octop_rt_msg_en octop_rt_msg_en
octop_rt_msg_zh:
  StrCmp $OctopFailReason "" 0 +3
  MessageBox MB_ICONSTOP "未能展开 Python 运行时（resources\sidecar）。$\r$\n安装已中止。" /SD IDOK
  Goto octop_rt_abort
  MessageBox MB_ICONSTOP "未能展开 Python 运行时（resources\sidecar）。$\r$\n原因：$OctopFailReason$\r$\n安装已中止。" /SD IDOK
  Goto octop_rt_abort
octop_rt_msg_en:
  StrCmp $OctopFailReason "" 0 +3
  MessageBox MB_ICONSTOP "Failed to extract Python runtime (resources\sidecar).$\r$\nInstallation aborted." /SD IDOK
  Goto octop_rt_abort
  MessageBox MB_ICONSTOP "Failed to extract Python runtime (resources\sidecar).$\r$\nReason: $OctopFailReason$\r$\nInstallation aborted." /SD IDOK
octop_rt_abort:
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
