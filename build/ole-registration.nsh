; Before a language is selected the title and prompt must be readable in both languages.
!define MUI_LANGDLL_WINDOWTITLE "安装语言 / Installer Language"
!define MUI_LANGDLL_INFO "请选择安装语言。$\r$\nPlease select a language."

!define MOLDESIGN_OLE_CLSID "{58B895E3-F149-4590-BF7D-71D01BE9DE31}"
!define MOLDESIGN_OLE_PROGID "MolDesign.Document.1"
!define MOLDESIGN_OLE_NAME "MolDesign 分子对象"

; 安装语言标记读取。customInit 在旧目录被卸载前调用；图形安装另在目录页之后、
; 进入安装页之前按最终 $INSTDIR 再读一次，避免目录改选/跨范围串读。
; 卸载器单独编译时不会插入这些宏，整体包在 !ifndef 里避免未使用告警。
!ifndef BUILD_UNINSTALLER
Var /GLOBAL moldesignInstallerLanguage
Var /GLOBAL moldesignInstallLanguage

; “所有用户”会由 UAC 再启动一次安装器。只在外层询问，包括直接以管理员身份启动。
; 用 UAC 的进程间调用读取本次选择，避免在取消安装前写入任何持久偏好。
!macro preInit
  ${IfNot} ${Silent}
    ${If} ${UAC_IsInnerInstance}
      Push $0
      !insertmacro UAC_AsUser_GetGlobal $0 $LANGUAGE
      ${If} $0 == ${LANG_SIMPCHINESE}
      ${OrIf} $0 == ${LANG_ENGLISH}
        StrCpy $LANGUAGE $0
      ${EndIf}
      Pop $0
    ${Else}
      !insertmacro MUI_LANGDLL_DISPLAY
    ${EndIf}
  ${EndIf}
!macroend

Function MoldesignReadInstallerLanguage
  StrCpy $moldesignInstallerLanguage ""
  IfFileExists "$INSTDIR\resources\installer-language.txt" 0 moldesign_language_done
  ClearErrors
  FileOpen $0 "$INSTDIR\resources\installer-language.txt" r
  IfErrors moldesign_language_done
  FileRead $0 $moldesignInstallerLanguage
  FileClose $0
  StrCmp $moldesignInstallerLanguage "zh-CN" moldesign_language_done
  StrCmp $moldesignInstallerLanguage "en" moldesign_language_done
  StrCpy $moldesignInstallerLanguage ""
  moldesign_language_done:
FunctionEnd

!macro customInit
  Call MoldesignReadInstallerLanguage
!macroend

!macro customPageAfterChangeDir
  ; 保留 electron-builder 已设置的安装页前置函数（instFilesPre），再追加最终目录读取。
  !ifdef MUI_PAGE_CUSTOMFUNCTION_PRE
    !define MOLDESIGN_PREVIOUS_PRE "${MUI_PAGE_CUSTOMFUNCTION_PRE}"
    !undef MUI_PAGE_CUSTOMFUNCTION_PRE
  !endif
  !define MUI_PAGE_CUSTOMFUNCTION_PRE MoldesignCaptureFinalInstallLanguage
  Function MoldesignCaptureFinalInstallLanguage
    !ifdef MOLDESIGN_PREVIOUS_PRE
      Call ${MOLDESIGN_PREVIOUS_PRE}
      !undef MOLDESIGN_PREVIOUS_PRE
    !endif
    Call MoldesignReadInstallerLanguage
  FunctionEnd
!macroend

!macro customInstall
  SetRegView 64
  WriteRegStr HKCU "Software\Classes\CLSID\${MOLDESIGN_OLE_CLSID}" "" "${MOLDESIGN_OLE_NAME}"
  WriteRegStr HKCU "Software\Classes\CLSID\${MOLDESIGN_OLE_CLSID}\ProgID" "" "${MOLDESIGN_OLE_PROGID}"
  WriteRegStr HKCU "Software\Classes\CLSID\${MOLDESIGN_OLE_CLSID}\LocalServer32" "" '"$INSTDIR\resources\ole\x64\MolDesign.Ole.exe"'
  WriteRegStr HKCU "Software\Classes\CLSID\${MOLDESIGN_OLE_CLSID}\InprocHandler32" "" "ole32.dll"
  WriteRegStr HKCU "Software\Classes\CLSID\${MOLDESIGN_OLE_CLSID}\Insertable" "" ""
  WriteRegStr HKCU "Software\Classes\CLSID\${MOLDESIGN_OLE_CLSID}\AuxUserType\2" "" "${MOLDESIGN_OLE_NAME}"
  WriteRegStr HKCU "Software\Classes\CLSID\${MOLDESIGN_OLE_CLSID}\Verb\0" "" "编辑(&E)"
  WriteRegStr HKCU "Software\Classes\${MOLDESIGN_OLE_PROGID}" "" "${MOLDESIGN_OLE_NAME}"
  WriteRegStr HKCU "Software\Classes\${MOLDESIGN_OLE_PROGID}\CLSID" "" "${MOLDESIGN_OLE_CLSID}"

  SetRegView 32
  WriteRegStr HKCU "Software\Classes\CLSID\${MOLDESIGN_OLE_CLSID}" "" "${MOLDESIGN_OLE_NAME}"
  WriteRegStr HKCU "Software\Classes\CLSID\${MOLDESIGN_OLE_CLSID}\ProgID" "" "${MOLDESIGN_OLE_PROGID}"
  WriteRegStr HKCU "Software\Classes\CLSID\${MOLDESIGN_OLE_CLSID}\LocalServer32" "" '"$INSTDIR\resources\ole\Win32\MolDesign.Ole.exe"'
  WriteRegStr HKCU "Software\Classes\CLSID\${MOLDESIGN_OLE_CLSID}\InprocHandler32" "" "ole32.dll"
  WriteRegStr HKCU "Software\Classes\CLSID\${MOLDESIGN_OLE_CLSID}\Insertable" "" ""
  WriteRegStr HKCU "Software\Classes\CLSID\${MOLDESIGN_OLE_CLSID}\AuxUserType\2" "" "${MOLDESIGN_OLE_NAME}"
  WriteRegStr HKCU "Software\Classes\CLSID\${MOLDESIGN_OLE_CLSID}\Verb\0" "" "编辑(&E)"
  WriteRegStr HKCU "Software\Classes\${MOLDESIGN_OLE_PROGID}" "" "${MOLDESIGN_OLE_NAME}"
  WriteRegStr HKCU "Software\Classes\${MOLDESIGN_OLE_PROGID}\CLSID" "" "${MOLDESIGN_OLE_CLSID}"
  SetRegView lastused

  ; 本次安装语言：
  ; - 静默/自动更新（Silent 或 updated 参数）沿用 customInit 从旧目录读到的值；
  ; - 图形安装（含手动双击新版）优先保留最终目录里有效的旧标记，只有真正全新安装
  ;   才采用安装页选择。这样图形升级不会因对话框默认值静默改写既有安装语言。
  StrCpy $moldesignInstallLanguage $moldesignInstallerLanguage
  ${IfNot} ${Silent}
  ${IfNot} ${isUpdated}
    ${If} $moldesignInstallerLanguage != "zh-CN"
    ${AndIf} $moldesignInstallerLanguage != "en"
      StrCpy $moldesignInstallLanguage ""
      ${If} $LANGUAGE == ${LANG_SIMPCHINESE}
        StrCpy $moldesignInstallLanguage "zh-CN"
      ${ElseIf} $LANGUAGE == ${LANG_ENGLISH}
        StrCpy $moldesignInstallLanguage "en"
      ${EndIf}
    ${EndIf}
  ${EndIf}
  ${EndIf}
  ${If} $moldesignInstallLanguage == "zh-CN"
  ${OrIf} $moldesignInstallLanguage == "en"
    CreateDirectory "$INSTDIR\resources"
    ClearErrors
    FileOpen $0 "$INSTDIR\resources\installer-language.txt" w
    ${IfNot} ${Errors}
      FileWrite $0 $moldesignInstallLanguage
      FileClose $0
    ${EndIf}
  ${EndIf}
!macroend

!endif

!macro customUnInstall
  SetRegView 64
  DeleteRegKey HKCU "Software\Classes\CLSID\${MOLDESIGN_OLE_CLSID}"
  DeleteRegKey HKCU "Software\Classes\${MOLDESIGN_OLE_PROGID}"
  SetRegView 32
  DeleteRegKey HKCU "Software\Classes\CLSID\${MOLDESIGN_OLE_CLSID}"
  DeleteRegKey HKCU "Software\Classes\${MOLDESIGN_OLE_PROGID}"
  SetRegView lastused
!macroend
