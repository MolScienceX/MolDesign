#include "OleObject.h"
#include "Session.h"
#include "JsonRequest.h"
#include "Rendering.h"

#include <aclapi.h>
#include <objbase.h>
#include <shellapi.h>
#include <algorithm>
#include <vector>
#include <fstream>

namespace {
void LogSession(const wchar_t* step, HRESULT result = S_OK) {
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

HRESULT CreateCurrentUserPipe(const std::wstring& name, HANDLE& pipe) {
    HANDLE token = nullptr;
    if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) {
        return HRESULT_FROM_WIN32(GetLastError());
    }
    BYTE tokenUserBuffer[256] = {};
    DWORD tokenUserSize = 0;
    BOOL succeeded = GetTokenInformation(token, TokenUser, tokenUserBuffer, sizeof(tokenUserBuffer), &tokenUserSize);
    CloseHandle(token);
    if (!succeeded) return HRESULT_FROM_WIN32(GetLastError());
    TOKEN_USER* tokenUser = reinterpret_cast<TOKEN_USER*>(tokenUserBuffer);
    PSID sid = tokenUser->User.Sid;

    ACL* acl = static_cast<ACL*>(LocalAlloc(LPTR, sizeof(ACL) + sizeof(ACCESS_ALLOWED_ACE) + GetLengthSid(sid)));
    if (!acl) return E_OUTOFMEMORY;
    SECURITY_DESCRIPTOR descriptor = {};
    SECURITY_ATTRIBUTES attributes = { sizeof(attributes), &descriptor, FALSE };
    DWORD error = ERROR_SUCCESS;
    if (!InitializeAcl(acl, sizeof(ACL) + sizeof(ACCESS_ALLOWED_ACE) + GetLengthSid(sid), ACL_REVISION)) {
        error = GetLastError();
    } else if (!AddAccessAllowedAce(acl, ACL_REVISION, GENERIC_ALL, sid)) {
        error = GetLastError();
    } else if (!InitializeSecurityDescriptor(&descriptor, SECURITY_DESCRIPTOR_REVISION)) {
        error = GetLastError();
    } else if (!SetSecurityDescriptorDacl(&descriptor, TRUE, acl, FALSE)) {
        error = GetLastError();
    }
    if (error == ERROR_SUCCESS) {
        pipe = CreateNamedPipeW(
            name.c_str(),
            PIPE_ACCESS_DUPLEX,
            PIPE_TYPE_MESSAGE | PIPE_READMODE_MESSAGE | PIPE_WAIT,
            1,
            64 * 1024,
            64 * 1024,
            5000,
            &attributes
        );
        if (pipe == INVALID_HANDLE_VALUE) error = GetLastError();
    }
    LocalFree(acl);
    return error == ERROR_SUCCESS ? S_OK : HRESULT_FROM_WIN32(error);
}

HRESULT ReadMessage(HANDLE pipe, std::string& message) {
    message.clear();
    std::vector<char> buffer(4096);
    while (message.size() < 64 * 1024 * 1024) {
        DWORD read = 0;
        BOOL success = ReadFile(pipe, buffer.data(), static_cast<DWORD>(buffer.size()), &read, nullptr);
        if (!success && GetLastError() != ERROR_MORE_DATA) {
            return HRESULT_FROM_WIN32(GetLastError());
        }
        if (read == 0) return HRESULT_FROM_WIN32(ERROR_BROKEN_PIPE);
        message.append(buffer.data(), read);
        if (message.find('\n') != std::string::npos) return S_OK;
    }
    return E_INVALIDARG;
}

HRESULT WriteMessage(HANDLE pipe, const std::string& message) {
    std::string framed = message + "\n";
    size_t offset = 0;
    while (offset < framed.size()) {
        DWORD written = 0;
        DWORD remaining = static_cast<DWORD>(framed.size() - offset);
        if (!WriteFile(pipe, framed.data() + offset, remaining, &written, nullptr)) {
            return HRESULT_FROM_WIN32(GetLastError());
        }
        if (written == 0) return E_UNEXPECTED;
        offset += written;
    }
    return S_OK;
}

std::wstring ModuleDirectory() {
    wchar_t path[MAX_PATH] = {};
    DWORD length = GetModuleFileNameW(nullptr, path, MAX_PATH);
    if (length == 0 || length == MAX_PATH) return {};
    std::wstring value(path, length);
    size_t separator = value.find_last_of(L"\\/");
    return separator == std::wstring::npos ? value : value.substr(0, separator);
}

std::wstring ExistingPath(const std::wstring& candidate) {
    wchar_t canonical[MAX_PATH] = {};
    if (GetFullPathNameW(candidate.c_str(), MAX_PATH, canonical, nullptr) == 0) return {};
    return GetFileAttributesW(canonical) == INVALID_FILE_ATTRIBUTES ? std::wstring() : std::wstring(canonical);
}

HRESULT LaunchElectron(const std::wstring& sessionId) {
    wchar_t disabled[8] = {};
    if (GetEnvironmentVariableW(L"MOLDESIGN_OLE_NO_UI", disabled, 8) > 0 && disabled[0] == L'1') {
        return S_OK;
    }

    std::wstring directory = ModuleDirectory();
    std::wstring executable = ExistingPath(directory + L"\\..\\..\\..\\MolDesign.exe");
    std::wstring arguments = L"--ole-session=" + sessionId;
    if (executable.empty()) {
        executable = ExistingPath(directory + L"\\..\\..\\..\\node_modules\\electron\\dist\\electron.exe");
        arguments += L" .";
    }
    if (executable.empty()) {
        executable = ExistingPath(directory + L"\\..\\..\\..\\release\\win-unpacked\\MolDesign.exe");
    }
    if (executable.empty()) return HRESULT_FROM_WIN32(ERROR_FILE_NOT_FOUND);

    SHELLEXECUTEINFOW execute = { sizeof(execute) };
    execute.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NO_CONSOLE;
    execute.lpVerb = L"open";
    execute.lpFile = executable.c_str();
    execute.lpParameters = arguments.c_str();
    std::wstring workingDirectory = directory + L"\\..\\..\\..";
    execute.lpDirectory = workingDirectory.c_str();
    execute.nShow = SW_SHOW;
    if (!ShellExecuteExW(&execute)) return HRESULT_FROM_WIN32(GetLastError());
    if (execute.hProcess) CloseHandle(execute.hProcess);
    return S_OK;
}

struct SessionContext {
    COleObject* object;
    std::shared_ptr<OleSessionState> state;
};

void CloseSessionPipe(const std::shared_ptr<OleSessionState>& state) {
    CComCritSecLock<CComAutoCriticalSection> lock(state->mutex);
    if (state->pipe != INVALID_HANDLE_VALUE) {
        DisconnectNamedPipe(state->pipe);
        CloseHandle(state->pipe);
        state->pipe = INVALID_HANDLE_VALUE;
    }
}

DWORD WINAPI SessionThread(LPVOID parameter) {
    std::unique_ptr<SessionContext> context(static_cast<SessionContext*>(parameter));
    COleObject* object = context->object;
    const auto state = context->state;
    HRESULT comResult = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    if (SUCCEEDED(comResult)) {
        if (!state->stopRequested.load()) {
            LogSession(L"session-launch-electron", LaunchElectron(state->id));
        }
        HANDLE pipe = state->pipe;
        while (!state->stopRequested.load()) {
            BOOL connected = ConnectNamedPipe(pipe, nullptr);
            if (!connected && GetLastError() != ERROR_PIPE_CONNECTED) break;
            bool connectedToClient = true;
            while (!state->stopRequested.load() && connectedToClient) {
                std::string message;
                if (FAILED(ReadMessage(pipe, message))) {
                    LogSession(L"session-read-disconnect");
                    connectedToClient = false;
                    continue;
                }
                LogSession(L"session-message-bytes", static_cast<HRESULT>(message.size()));
                std::string type;
                if (FAILED(GetJsonString(message, "type", type))) {
                    WriteMessage(pipe, "{\"ok\":false,\"error\":\"invalid request\"}");
                    continue;
                }
                if (type == "read") {
                    LogSession(L"session-read-request");
                    std::string response = "{\"ket\":\"" + JsonEscape(object->GetKet()) + "\"}";
                    if (FAILED(WriteMessage(pipe, response))) connectedToClient = false;
                } else if (type == "commit") {
                    LogSession(L"session-commit-request");
                    std::string ket;
                    std::string svg;
                    std::vector<BYTE> emf;
                    HRESULT hr = GetJsonString(message, "Ket", ket);
                    if (SUCCEEDED(hr)) hr = GetJsonString(message, "Svg", svg);
                    if (SUCCEEDED(hr)) hr = RenderSvgToEmf(svg, emf);
                    LogSession(L"session-render-complete", hr);
                    if (SUCCEEDED(hr)) hr = CommitOleOnMainThread(object, ket, emf);
                    LogSession(L"session-commit-complete", hr);
                    std::string response = SUCCEEDED(hr)
                        ? "{\"ok\":true}"
                        : hr == OLE_E_NOTRUNNING
                            ? "{\"ok\":false,\"error\":\"container closed\"}"
                            : hr == kOleCommitPresentationFailed
                                ? "{\"ok\":false,\"error\":\"presentation update failed after save\"}"
                                : "{\"ok\":false,\"error\":\"commit failed\"}";
                    if (FAILED(WriteMessage(pipe, response))) connectedToClient = false;
                } else if (type == "close") {
                    LogSession(L"session-close-request");
                    state->stopRequested.store(true);
                    HRESULT hr = DeactivateOleOnMainThread(object);
                    WriteMessage(pipe, SUCCEEDED(hr)
                        ? "{\"ok\":true}"
                        : "{\"ok\":false,\"error\":\"deactivate failed\"}");
                } else {
                    WriteMessage(pipe, "{\"ok\":false,\"error\":\"unknown request\"}");
                }
            }

            CloseSessionPipe(state);
            if (state->stopRequested.load()) break;
            HANDLE nextPipe = INVALID_HANDLE_VALUE;
            if (FAILED(CreateCurrentUserPipe(L"\\\\.\\pipe\\moldesign-ole-" + state->id, nextPipe))) break;
            {
                CComCritSecLock<CComAutoCriticalSection> lock(state->mutex);
                if (state->stopRequested.load()) {
                    CloseHandle(nextPipe);
                    break;
                }
                state->pipe = nextPipe;
            }
            pipe = nextPipe;
        }
        CoUninitialize();
    }
    object->OleSessionEnded(state);
    object->Release();
    return 0;
}
}

HRESULT DeactivateOleOnMainThread(COleObject* object) {
    OleCommitTask task;
    task.object = object;
    task.completed = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    if (!task.completed) return HRESULT_FROM_WIN32(GetLastError());
    object->AddRef();
    if (!PostThreadMessageW(g_mainThreadId, kOleDeactivateMessage, 0, reinterpret_cast<LPARAM>(&task))) {
        DWORD error = GetLastError();
        object->Release();
        CloseHandle(task.completed);
        return HRESULT_FROM_WIN32(error);
    }
    DWORD wait = WaitForSingleObject(task.completed, 10000);
    CloseHandle(task.completed);
    return wait == WAIT_OBJECT_0 ? task.result : E_FAIL;
}

HRESULT CommitOleOnMainThread(
    COleObject* object,
    const std::string& ket,
    const std::vector<BYTE>& emf
) {
    OleCommitTask task;
    task.object = object;
    task.ket = ket;
    task.emf = emf;
    task.completed = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    if (!task.completed) return HRESULT_FROM_WIN32(GetLastError());
    if (!PostThreadMessageW(g_mainThreadId, kOleCommitMessage, 0, reinterpret_cast<LPARAM>(&task))) {
        CloseHandle(task.completed);
        return HRESULT_FROM_WIN32(GetLastError());
    }
    DWORD wait = WaitForSingleObject(task.completed, 120000);
    CloseHandle(task.completed);
    return wait == WAIT_OBJECT_0 ? task.result : E_FAIL;
}

void COleObject::CloseOleSessions() {
    std::vector<std::shared_ptr<OleSessionState>> sessions;
    {
        CComCritSecLock<CComAutoCriticalSection> lock(sessionsMutex_);
        sessions = sessions_;
    }
    for (const auto& state : sessions) {
        CComCritSecLock<CComAutoCriticalSection> lock(state->mutex);
        if (state->completed) continue;
        state->stopRequested.store(true);
        if (state->thread) CancelSynchronousIo(state->thread);
        if (state->pipe != INVALID_HANDLE_VALUE) CancelIoEx(state->pipe, nullptr);
    }
}

void COleObject::OleSessionEnded(const std::shared_ptr<OleSessionState>& state) {
    {
        CComCritSecLock<CComAutoCriticalSection> lock(sessionsMutex_);
        sessions_.erase(
            std::remove(sessions_.begin(), sessions_.end(), state),
            sessions_.end()
        );
    }
    CloseSessionPipe(state);
    {
        CComCritSecLock<CComAutoCriticalSection> lock(state->mutex);
        state->completed = true;
        if (state->thread) {
            CloseHandle(state->thread);
            state->thread = nullptr;
        }
    }
}

HRESULT COleObject::StartOleSession() {
    std::shared_ptr<OleSessionState> existing;
    {
        CComCritSecLock<CComAutoCriticalSection> lock(sessionsMutex_);
        for (const auto& state : sessions_) {
            if (!state->stopRequested.load()) {
                existing = state;
                break;
            }
        }
    }
    if (existing) {
        return LaunchElectron(existing->id);
    }

    GUID guid = {};
    HRESULT hr = CoCreateGuid(&guid);
    if (FAILED(hr)) return hr;
    wchar_t sessionText[64] = {};
    StringFromGUID2(guid, sessionText, 64);
    auto state = std::make_shared<OleSessionState>();
    state->id = sessionText;
    hr = CreateCurrentUserPipe(L"\\\\.\\pipe\\moldesign-ole-" + state->id, state->pipe);
    LogSession(L"session-create-pipe", hr);
    if (FAILED(hr)) return hr;

    auto context = std::make_unique<SessionContext>();
    context->object = this;
    context->state = state;
    AddRef();
    state->thread = CreateThread(
        nullptr,
        0,
        SessionThread,
        context.get(),
        CREATE_SUSPENDED,
        nullptr
    );
    if (!state->thread) {
        DWORD error = GetLastError();
        CloseHandle(state->pipe);
        state->pipe = INVALID_HANDLE_VALUE;
        Release();
        return HRESULT_FROM_WIN32(error);
    }
    {
        CComCritSecLock<CComAutoCriticalSection> lock(sessionsMutex_);
        sessions_.push_back(state);
    }
    context.release();
    if (ResumeThread(state->thread) == static_cast<DWORD>(-1)) {
        DWORD error = GetLastError();
        OleSessionEnded(state);
        Release();
        return HRESULT_FROM_WIN32(error);
    }
    return S_OK;
}
