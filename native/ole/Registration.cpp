#include "Registration.h"
#include "OleGuids.h"

#include <windows.h>
#include <string>

namespace {
HRESULT SetRegistryValue(const std::wstring& keyPath, const wchar_t* valueName, const std::wstring& value) {
    HKEY key = nullptr;
    LONG result = RegCreateKeyExW(
        HKEY_CURRENT_USER,
        keyPath.c_str(),
        0,
        nullptr,
        0,
        KEY_SET_VALUE,
        nullptr,
        &key,
        nullptr
    );
    if (result != ERROR_SUCCESS) return HRESULT_FROM_WIN32(result);
    result = RegSetValueExW(
        key,
        valueName,
        0,
        REG_SZ,
        reinterpret_cast<const BYTE*>(value.c_str()),
        static_cast<DWORD>((value.size() + 1) * sizeof(wchar_t))
    );
    RegCloseKey(key);
    return result == ERROR_SUCCESS ? S_OK : HRESULT_FROM_WIN32(result);
}

HRESULT DeleteRegistryTree(const std::wstring& keyPath) {
    LONG result = RegDeleteTreeW(HKEY_CURRENT_USER, keyPath.c_str());
    return result == ERROR_SUCCESS || result == ERROR_FILE_NOT_FOUND
        ? S_OK
        : HRESULT_FROM_WIN32(result);
}
}

HRESULT RegisterMolDesignServer() {
    wchar_t modulePath[MAX_PATH] = {};
    DWORD length = GetModuleFileNameW(nullptr, modulePath, MAX_PATH);
    if (length == 0 || length == MAX_PATH) return HRESULT_FROM_WIN32(GetLastError());
    std::wstring quotedPath = L"\"" + std::wstring(modulePath) + L"\"";
    std::wstring clsidRoot = L"Software\\Classes\\CLSID\\" + std::wstring(kMolDesignClsidText);
    std::wstring progIdRoot = L"Software\\Classes\\" + std::wstring(kMolDesignProgId);

    HRESULT hr = SetRegistryValue(clsidRoot, nullptr, kMolDesignUserType);
    if (SUCCEEDED(hr)) hr = SetRegistryValue(clsidRoot + L"\\ProgID", nullptr, kMolDesignProgId);
    if (SUCCEEDED(hr)) hr = SetRegistryValue(clsidRoot + L"\\LocalServer32", nullptr, quotedPath);
    if (SUCCEEDED(hr)) hr = SetRegistryValue(clsidRoot + L"\\InprocHandler32", nullptr, L"ole32.dll");
    if (SUCCEEDED(hr)) hr = SetRegistryValue(clsidRoot + L"\\Insertable", nullptr, L"");
    if (SUCCEEDED(hr)) hr = SetRegistryValue(clsidRoot + L"\\DefaultIcon", nullptr, quotedPath + L",0");
    if (SUCCEEDED(hr)) hr = SetRegistryValue(clsidRoot + L"\\AuxUserType\\2", nullptr, kMolDesignUserType);
    if (SUCCEEDED(hr)) hr = SetRegistryValue(clsidRoot + L"\\Verb\\0", nullptr, L"编辑(&E)");
    if (SUCCEEDED(hr)) hr = SetRegistryValue(progIdRoot, nullptr, kMolDesignUserType);
    if (SUCCEEDED(hr)) hr = SetRegistryValue(progIdRoot + L"\\CLSID", nullptr, kMolDesignClsidText);
    return hr;
}

HRESULT UnregisterMolDesignServer() {
    std::wstring clsidRoot = L"Software\\Classes\\CLSID\\" + std::wstring(kMolDesignClsidText);
    std::wstring progIdRoot = L"Software\\Classes\\" + std::wstring(kMolDesignProgId);
    HRESULT first = DeleteRegistryTree(clsidRoot);
    HRESULT second = DeleteRegistryTree(progIdRoot);
    return FAILED(first) ? first : second;
}
