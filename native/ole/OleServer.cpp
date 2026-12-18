#include <windows.h>
#include <shellapi.h>
#include <wincrypt.h>
#include <ole2.h>
#include <initguid.h>
#include "OleGuids.h"
#include "OleObject.h"
#include "Registration.h"
#include "Session.h"
#include "JsonRequest.h"
#include "Rendering.h"

#include <atlbase.h>
#include <atlcom.h>
#include <fstream>

namespace {
void LogServer(const wchar_t* step, HRESULT result = S_OK) {
#ifdef MOLDESIGN_OLE_DEBUG
    wchar_t path[MAX_PATH] = {};
    DWORD length = GetTempPathW(MAX_PATH, path);
    if (length == 0 || length >= MAX_PATH) return;
    std::wofstream log(std::wstring(path) + L"MolDesign.Ole.log", std::ios::app);
    log << step << L" 0x" << std::hex << static_cast<unsigned long>(result) << L"\n";
#else
    (void)step;
    (void)result;
#endif
}
}

volatile LONG g_objectCount = 0;
DWORD g_mainThreadId = 0;
CComModule g_module;

class CClassFactory final : public IClassFactory {
public:
    STDMETHODIMP QueryInterface(REFIID iid, void** object) override {
        if (!object) return E_POINTER;
        *object = nullptr;
        if (iid == IID_IUnknown || iid == IID_IClassFactory) {
            *object = static_cast<IClassFactory*>(this);
            AddRef();
            return S_OK;
        }
        return E_NOINTERFACE;
    }

    STDMETHODIMP_(ULONG) AddRef() override {
        return static_cast<ULONG>(InterlockedIncrement(&referenceCount_));
    }

    STDMETHODIMP_(ULONG) Release() override {
        ULONG count = static_cast<ULONG>(InterlockedDecrement(&referenceCount_));
        if (count == 0) delete this;
        return count;
    }

    STDMETHODIMP CreateInstance(IUnknown* outer, REFIID iid, void** object) override {
        if (!object) return E_POINTER;
        *object = nullptr;
        if (outer) return CLASS_E_NOAGGREGATION;
        LogServer(L"factory-create-instance");
        CComObject<COleObject>* instance = nullptr;
        HRESULT hr = CComObject<COleObject>::CreateInstance(&instance);
        LogServer(L"new-object", hr);
        if (FAILED(hr)) return hr;
        instance->AddRef();
        hr = instance->QueryInterface(iid, object);
        LogServer(L"query-object-interface", hr);
        instance->Release();
        return hr;
    }

    STDMETHODIMP LockServer(BOOL lock) override {
        if (lock) {
            InterlockedIncrement(&g_objectCount);
        } else if (InterlockedDecrement(&g_objectCount) == 0 && g_mainThreadId != 0) {
            PostThreadMessageW(g_mainThreadId, WM_QUIT, 0, 0);
        }
        return S_OK;
    }

private:
    LONG referenceCount_ = 1;
};

HRESULT SetClipboardBytes(uint32_t format, const std::vector<BYTE>& bytes) {
    HGLOBAL memory = GlobalAlloc(GMEM_MOVEABLE, bytes.size());
    if (!memory) return E_OUTOFMEMORY;
    void* destination = GlobalLock(memory);
    if (!destination) {
        GlobalFree(memory);
        return E_OUTOFMEMORY;
    }
    if (!bytes.empty()) memcpy(destination, bytes.data(), bytes.size());
    GlobalUnlock(memory);
    if (!SetClipboardData(format, memory)) {
        GlobalFree(memory);
        return HRESULT_FROM_WIN32(GetLastError());
    }
    return S_OK;
}

HRESULT SetClipboardTextFormat(const wchar_t* name, const std::string& value) {
    if (value.empty()) return S_OK;
    std::vector<BYTE> bytes(value.begin(), value.end());
    bytes.push_back(0);
    return SetClipboardBytes(RegisterClipboardFormatW(name), bytes);
}

HRESULT SetClipboardBase64Format(const wchar_t* name, const std::string& value) {
    if (value.empty()) return S_OK;
    DWORD size = 0;
    if (!CryptStringToBinaryA(value.c_str(), 0, CRYPT_STRING_BASE64, nullptr, &size, nullptr, nullptr)) {
        return E_INVALIDARG;
    }
    std::vector<BYTE> bytes(size);
    if (!CryptStringToBinaryA(value.c_str(), 0, CRYPT_STRING_BASE64, bytes.data(), &size, nullptr, nullptr)) {
        return E_INVALIDARG;
    }
    return SetClipboardBytes(RegisterClipboardFormatW(name), bytes);
}

HRESULT SetChemicalClipboard(const ClipboardRequest& request) {
    HRESULT hr = SetClipboardTextFormat(L"SMILES", request.smiles);
    if (SUCCEEDED(hr)) hr = SetClipboardTextFormat(L"MOL", request.mol);
    if (SUCCEEDED(hr)) hr = SetClipboardTextFormat(L"RXN", request.rxn);
    if (SUCCEEDED(hr)) hr = SetClipboardTextFormat(L"SDF", request.sdf);
    if (SUCCEEDED(hr)) hr = SetClipboardTextFormat(L"KET", request.ket);
    if (SUCCEEDED(hr)) hr = SetClipboardTextFormat(L"CDXML", request.cdxml);
    if (SUCCEEDED(hr)) hr = SetClipboardBase64Format(L"ChemDraw", request.cdxBase64);
    if (SUCCEEDED(hr)) hr = SetClipboardBase64Format(L"CDX", request.cdxBase64);
    return hr;
}

struct ClipboardPublication {
    HWND owner = nullptr;
    DWORD sequence = 0;

    bool Current() const {
        return owner && GetClipboardOwner() == owner && GetClipboardSequenceNumber() == sequence;
    }
};

HRESULT CompleteClipboard(COleObject* object, const ClipboardRequest& request, ClipboardPublication& published) {
    // A clipboard viewer can briefly hold the clipboard just after OleFlushClipboard.
    // Reopen once for both supplements, and never append to a newer copy.
    const DWORD sequence = GetClipboardSequenceNumber();
    for (int attempt = 0; !OpenClipboard(nullptr); ++attempt) {
        const DWORD error = GetLastError();
        if (attempt >= 8 || error != ERROR_ACCESS_DENIED) return HRESULT_FROM_WIN32(error);
        Sleep(15);
    }
    struct CloseOnExit { ~CloseOnExit() { CloseClipboard(); } } closeOnExit;
    HWND owner = GetClipboardOwner();
    if (GetClipboardSequenceNumber() != sequence ||
        (published.owner && owner != published.owner) ||
        (owner && GetWindowThreadProcessId(owner, nullptr) != GetCurrentThreadId())) {
        return HRESULT_FROM_WIN32(ERROR_CANCELLED);
    }
    HRESULT hr = object->SetEmfClipboard();
    LogServer(L"copy-emf-set", hr);
    if (SUCCEEDED(hr)) hr = SetChemicalClipboard(request);
    LogServer(L"copy-chemical-set", hr);
    if (SUCCEEDED(hr)) published = { owner, GetClipboardSequenceNumber() };
    return hr;
}

namespace {
bool IsPowerPoint(HWND foreground) {
    DWORD pid = 0;
    if (!foreground || !GetWindowThreadProcessId(foreground, &pid)) return false;
    HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!process) return false;
    wchar_t path[MAX_PATH] = {};
    DWORD size = MAX_PATH;
    const BOOL ok = QueryFullProcessImageNameW(process, 0, path, &size);
    CloseHandle(process);
    const wchar_t* name = ok ? wcsrchr(path, L'\\') : nullptr;
    return name && _wcsicmp(name + 1, L"POWERPNT.EXE") == 0;
}

// The out-of-context callback only wakes this STA. Do not render or call COM
// from a WinEvent callback (which can arrive during an OLE call).
void CALLBACK ForegroundChanged(HWINEVENTHOOK, DWORD, HWND, LONG, LONG, DWORD, DWORD) {
    PostThreadMessageW(g_mainThreadId, WM_NULL, 0, 0);
}

// PowerPoint imports an RTF embedded object as an empty text box, even if
// Embed Source is listed first. Writer needs the original RTF before pictures.
// Use the same already rendered object; never inspect another app's clipboard.
void FollowClipboard(HANDLE parent, COleObject* object, const ClipboardRequest& request,
                     ClipboardPublication published, ClipboardPresentation& alternate) {
    HWINEVENTHOOK hook = SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND,
        nullptr, ForegroundChanged, 0, 0, WINEVENT_OUTOFCONTEXT);
    HWND previous = nullptr;
    while (published.Current()) {
        const bool exiting = WaitForSingleObject(parent, 0) != WAIT_TIMEOUT;
        HWND foreground = exiting ? nullptr : GetForegroundWindow();
        if (exiting || (foreground && foreground != previous)) {
            const bool powerpoint = IsPowerPoint(foreground);
            const bool presenting = !alternate.rtf.empty();
            if (powerpoint != presenting) {
                // OleSetClipboard uses this STA's OLE window. Take the same lock
                // before the final sequence check so a newer copy always wins.
                if (!OpenClipboard(published.owner)) {
                    if (exiting || !published.Current()) break;
                    WaitForSingleObject(parent, 12);
                    continue;
                }
                if (!published.Current()) {
                    CloseClipboard();
                    break;
                }
                object->SwapClipboardPresentation(alternate);
                HRESULT hr = OleSetClipboard(static_cast<IDataObject*>(object));
                CloseClipboard();
                if (FAILED(hr) || FAILED(OleFlushClipboard()) ||
                    FAILED(CompleteClipboard(object, request, published))) break;
            }
            previous = foreground;
        }
        if (exiting) break;
        MsgWaitForMultipleObjects(1, &parent, FALSE, hook ? 500 : 50, QS_ALLINPUT);
        MSG msg;
        while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }
    if (hook) UnhookWinEvent(hook);
}
}

HRESULT RunCopyRequest(const std::wstring& requestPath, DWORD parentId) {
    ClipboardRequest request;
    HRESULT hr = ReadClipboardRequest(requestPath, request);
    if (FAILED(hr)) return hr;
    std::vector<BYTE> emf;
    LogServer(L"copy-render-start");
    hr = RenderSvgToEmf(request.svg, emf);
    LogServer(L"copy-render-complete", hr);
    if (FAILED(hr)) return hr;

    CComObject<COleObject>* object = nullptr;
    hr = CComObject<COleObject>::CreateInstance(&object);
    if (FAILED(hr)) return hr;
    object->AddRef();
    object->SetContent(request.oleKet.empty() ? request.ket : request.oleKet, emf);
    // Use the same physical frame as the preview and subsequent edit commits.
    SIZEL extent = {};
    if (!GetEmfExtent(emf, extent) && GetSvgExtent(request.svg, extent)) {
        object->SetExtent(DVASPECT_CONTENT, &extent);
    }
    // Keep native OLE, vector and chemical formats even if RTF conversion is unavailable.
    const HRESULT rtf = object->PrepareClipboardRtf();
    LogServer(L"copy-rtf", rtf);
    HANDLE parent = parentId && SUCCEEDED(rtf) ? OpenProcess(SYNCHRONIZE, FALSE, parentId) : nullptr;
    SIZEL logical = {};
    if (parent) {
        object->GetExtent(DVASPECT_CONTENT, &extent);
        GetSvgExtent(request.svg, logical);
    }
    auto alternate = ClipboardPresentation::ForPowerPoint(extent, logical);
    if (parent && IsPowerPoint(GetForegroundWindow())) object->SwapClipboardPresentation(alternate);
    CComPtr<IDataObject> dataObject;
    hr = object->QueryInterface(IID_IDataObject, reinterpret_cast<void**>(&dataObject));
    if (SUCCEEDED(hr)) hr = OleSetClipboard(dataObject);
    LogServer(L"copy-ole-set", hr);
    if (SUCCEEDED(hr)) hr = OleFlushClipboard();
    LogServer(L"copy-ole-flush", hr);
    ClipboardPublication published;
    if (SUCCEEDED(hr)) hr = CompleteClipboard(object, request, published);
    if (parent) {
        // The object now owns the preview and the embedded document.
        std::vector<BYTE>().swap(emf);
        std::string().swap(request.svg);
        std::string().swap(request.oleKet);
        // Acknowledge only a complete copy. Traditional /Copy callers wait for
        // process exit and never enter this branch.
        constexpr char ready[] = "MolDesign:clipboard-ready\n";
        DWORD written = 0;
        if (SUCCEEDED(hr) && published.Current() &&
            WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), ready, sizeof(ready) - 1, &written, nullptr) &&
            written == sizeof(ready) - 1) {
            FollowClipboard(parent, object, request, published, alternate);
        }
        CloseHandle(parent);
    }
    object->Release();
    return hr;
}

int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR commandLine, int) {
    g_mainThreadId = GetCurrentThreadId();
    std::wstring arguments = commandLine ? commandLine : L"";
    if (arguments.find(L"/RegServer") != std::wstring::npos) {
        return SUCCEEDED(RegisterMolDesignServer()) ? 0 : 1;
    }
    if (arguments.find(L"/UnregServer") != std::wstring::npos) {
        return SUCCEEDED(UnregisterMolDesignServer()) ? 0 : 1;
    }

    LogServer(L"process-start");
    HRESULT hr = OleInitialize(nullptr);
    LogServer(L"ole-initialize", hr);
    if (FAILED(hr)) return 1;

    int argumentCount = 0;
    LPWSTR* argumentList = CommandLineToArgvW(commandLine, &argumentCount);
    if (argumentList && argumentCount >= 2 && std::wstring(argumentList[0]) == L"/Copy") {
        const DWORD parentId = argumentCount == 4 && wcscmp(argumentList[2], L"/FollowPowerPoint") == 0
            ? wcstoul(argumentList[3], nullptr, 10) : 0;
        hr = RunCopyRequest(argumentList[1], parentId);
        LocalFree(argumentList);
        OleUninitialize();
        return static_cast<int>(hr);
    }
    if (argumentList) LocalFree(argumentList);

    CClassFactory* factory = new CClassFactory();
    DWORD registration = 0;
    hr = CoRegisterClassObject(
        CLSID_MolDesignDocument,
        factory,
        CLSCTX_LOCAL_SERVER,
        REGCLS_MULTIPLEUSE,
        &registration
    );
    LogServer(L"coregister-class-object", hr);
    factory->Release();
    if (FAILED(hr)) {
        OleUninitialize();
        return 1;
    }

    MSG message = {};
    while (GetMessageW(&message, nullptr, 0, 0) > 0) {
        if (message.message == kOleCommitMessage) {
            auto* task = reinterpret_cast<OleCommitTask*>(message.lParam);
            if (task) {
                task->result = task->object->CommitOleContent(task->ket, task->emf);
                SetEvent(task->completed);
            }
            continue;
        }
        if (message.message == kOleDeactivateMessage) {
            auto* task = reinterpret_cast<OleCommitTask*>(message.lParam);
            if (task) {
                task->result = task->object->Close(OLECLOSE_NOSAVE);
                SetEvent(task->completed);
                task->object->Release();
            }
            continue;
        }
        TranslateMessage(&message);
        DispatchMessageW(&message);
    }

    CoRevokeClassObject(registration);
    OleUninitialize();
    return 0;
}
