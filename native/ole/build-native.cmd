@echo off
setlocal
if "%~4"=="" exit /b 2
if /I "%~3"=="x64" (set "OLE_ARCH=x64") else (set "OLE_ARCH=x86")
call "%~1\Common7\Tools\VsDevCmd.bat" -arch=%OLE_ARCH% -host_arch=x64 || exit /b 1
pushd "%~2" || exit /b 1
set "OLE_OUT=%~2\out\%~3\%~4"
if not exist "%OLE_OUT%" mkdir "%OLE_OUT%"

cl.exe /nologo /std:c++17 /EHsc /O2 /MT /utf-8 /DUNICODE /D_UNICODE /DWIN32_LEAN_AND_MEAN /DNOMINMAX /D_WIN32_WINNT=0x0A00 /I"%~2" /Fo%OLE_OUT%\ OleServer.cpp OleObject.cpp Registration.cpp StorageModel.cpp JsonRequest.cpp Rendering.cpp Session.cpp /link /OUT:"%OLE_OUT%\MolDesign.Ole.exe" /MAP:"%OLE_OUT%\MolDesign.Ole.map" /SUBSYSTEM:WINDOWS ole32.lib oleaut32.lib uuid.lib advapi32.lib user32.lib gdi32.lib shell32.lib crypt32.lib
if errorlevel 1 (popd & exit /b 1)

cl.exe /nologo /std:c++17 /EHsc /O2 /MT /utf-8 /DUNICODE /D_UNICODE /DWIN32_LEAN_AND_MEAN /DNOMINMAX /D_WIN32_WINNT=0x0A00 /I"%~2" /Fo%OLE_OUT%\ tests\OleSmokeTests.cpp OleObject.cpp Registration.cpp StorageModel.cpp JsonRequest.cpp Rendering.cpp Session.cpp /link /OUT:"%OLE_OUT%\MolDesign.OleSmokeTests.exe" /SUBSYSTEM:CONSOLE ole32.lib oleaut32.lib uuid.lib advapi32.lib user32.lib gdi32.lib shell32.lib crypt32.lib
if errorlevel 1 (popd & exit /b 1)

cl.exe /nologo /std:c++17 /EHsc /O2 /MT /utf-8 /DUNICODE /D_UNICODE /DWIN32_LEAN_AND_MEAN /DNOMINMAX /D_WIN32_WINNT=0x0A00 /I"%~2" /Fo%OLE_OUT%\ tests\StorageInspect.cpp StorageModel.cpp /link /OUT:"%OLE_OUT%\MolDesign.OleStorageInspect.exe" /SUBSYSTEM:CONSOLE ole32.lib oleaut32.lib uuid.lib
if errorlevel 1 (popd & exit /b 1)

cl.exe /nologo /std:c++17 /EHsc /O2 /MT /utf-8 /DUNICODE /D_UNICODE /DWIN32_LEAN_AND_MEAN /DNOMINMAX /D_WIN32_WINNT=0x0A00 /I"%~2" /Fo%OLE_OUT%\ tests\ClipboardRoundtrip.cpp StorageModel.cpp /link /OUT:"%OLE_OUT%\MolDesign.OleClipboardRoundtrip.exe" /SUBSYSTEM:CONSOLE ole32.lib oleaut32.lib uuid.lib
if errorlevel 1 (popd & exit /b 1)

cl.exe /nologo /std:c++17 /EHsc /O2 /MT /utf-8 /DUNICODE /D_UNICODE /DWIN32_LEAN_AND_MEAN /DNOMINMAX /D_WIN32_WINNT=0x0A00 /I"%~2" /Fo%OLE_OUT%\ tests\StorageTransactionTests.cpp StorageModel.cpp JsonRequest.cpp /link /OUT:"%OLE_OUT%\MolDesign.OleStorageTransactionTests.exe" /SUBSYSTEM:CONSOLE ole32.lib oleaut32.lib uuid.lib
if errorlevel 1 (popd & exit /b 1)

cl.exe /nologo /std:c++17 /EHsc /O2 /MT /utf-8 /DUNICODE /D_UNICODE /DWIN32_LEAN_AND_MEAN /DNOMINMAX /D_WIN32_WINNT=0x0A00 /I"%~2" /Fo%OLE_OUT%\ tests\ObjectLifecycleTests.cpp OleObject.cpp Registration.cpp StorageModel.cpp JsonRequest.cpp Rendering.cpp Session.cpp /link /OUT:"%OLE_OUT%\MolDesign.OleObjectLifecycleTests.exe" /MAP:"%OLE_OUT%\MolDesign.OleObjectLifecycleTests.map" /SUBSYSTEM:CONSOLE ole32.lib oleaut32.lib uuid.lib advapi32.lib user32.lib gdi32.lib shell32.lib crypt32.lib
if errorlevel 1 (popd & exit /b 1)

popd
exit /b 0
