#include "Rendering.h"
#include "JsonRequest.h"

#include <windows.h>
#include <objbase.h>
#include <cstring>
#include <fstream>
#include <cmath>
#include <cstdlib>

namespace {
std::wstring ModuleDirectory() {
    wchar_t path[MAX_PATH] = {};
    DWORD length = GetModuleFileNameW(nullptr, path, MAX_PATH);
    if (length == 0 || length == MAX_PATH) return {};
    std::wstring value(path, length);
    size_t separator = value.find_last_of(L"\\/");
    return separator == std::wstring::npos ? value : value.substr(0, separator);
}

std::wstring GuidPath(const wchar_t* extension) {
    wchar_t temp[MAX_PATH] = {};
    if (GetTempPathW(MAX_PATH, temp) == 0) return {};
    GUID guid = {};
    if (FAILED(CoCreateGuid(&guid))) return {};
    wchar_t text[64] = {};
    StringFromGUID2(guid, text, 64);
    return std::wstring(temp) + L"MolDesign-" + text + extension;
}

HRESULT WriteRequest(const std::wstring& path, const std::string& content) {
    std::ofstream output(path, std::ios::binary | std::ios::trunc);
    if (!output) return E_FAIL;
    output.write(content.data(), static_cast<std::streamsize>(content.size()));
    return output ? S_OK : E_UNEXPECTED;
}

HRESULT RunHelper(const std::wstring& helper, const std::wstring& request) {
    std::wstring command = L"\"" + helper + L"\" render-emf \"" + request + L"\"";
    std::vector<wchar_t> mutableCommand(command.begin(), command.end());
    mutableCommand.push_back(L'\0');
    STARTUPINFOW startup = { sizeof(startup) };
    PROCESS_INFORMATION process = {};
    if (!CreateProcessW(
        helper.c_str(),
        mutableCommand.data(),
        nullptr,
        nullptr,
        FALSE,
        CREATE_NO_WINDOW,
        nullptr,
        nullptr,
        &startup,
        &process
    )) {
        return HRESULT_FROM_WIN32(GetLastError());
    }
    DWORD wait = WaitForSingleObject(process.hProcess, 120000);
    if (wait == WAIT_TIMEOUT) {
        TerminateProcess(process.hProcess, 1);
    }
    DWORD exitCode = 1;
    GetExitCodeProcess(process.hProcess, &exitCode);
    CloseHandle(process.hThread);
    CloseHandle(process.hProcess);
    return wait == WAIT_OBJECT_0 && exitCode == 0 ? S_OK : E_FAIL;
}

void DeleteIfPresent(const std::wstring& path) {
    if (!path.empty()) DeleteFileW(path.c_str());
}
}

bool GetEmfExtent(const std::vector<BYTE>& emf, SIZEL& extent) {
    if (emf.size() < 88) return false;
    auto readLong = [&emf](size_t offset) {
        LONG value = 0;
        std::memcpy(&value, emf.data() + offset, sizeof(value));
        return value;
    };
    if (readLong(0) != 1 || readLong(40) != 0x464d4520) return false;

    const LONG frameWidth = readLong(32) - readLong(24);
    const LONG frameHeight = readLong(36) - readLong(28);
    if (frameWidth > 0 && frameHeight > 0) {
        extent.cx = frameWidth;
        extent.cy = frameHeight;
        return true;
    }

    const LONG boundsWidth = readLong(16) - readLong(8) + 1;
    const LONG boundsHeight = readLong(20) - readLong(12) + 1;
    const LONG deviceWidth = readLong(72);
    const LONG deviceHeight = readLong(76);
    if (boundsWidth <= 0 || boundsHeight <= 0 || deviceWidth <= 0 || deviceHeight <= 0) {
        return false;
    }
    // HIMETRIC = device pixels × millimeters × 100 / device pixel dimensions.
    extent.cx = static_cast<LONG>((static_cast<long long>(boundsWidth) * readLong(80) * 100) / deviceWidth);
    extent.cy = static_cast<LONG>((static_cast<long long>(boundsHeight) * readLong(84) * 100) / deviceHeight);
    return extent.cx > 0 && extent.cy > 0;
}

bool GetSvgExtent(const std::string& svg, SIZEL& extent) {
    const size_t rootStart = svg.find("<svg");
    const size_t rootEnd = rootStart == std::string::npos ? std::string::npos : svg.find('>', rootStart);
    if (rootEnd == std::string::npos) return false;
    const std::string root = svg.substr(rootStart, rootEnd - rootStart);
    double dimensions[2] = {};
    const char* names[] = { "width", "height" };
    for (size_t index = 0; index < 2; ++index) {
        const size_t attribute = root.find(names[index]);
        if (attribute == std::string::npos) return false;
        const size_t equals = root.find('=', attribute + std::strlen(names[index]));
        if (equals == std::string::npos) return false;
        const size_t quotePosition = root.find_first_of("\"'", equals + 1);
        if (quotePosition == std::string::npos) return false;
        const char quote = root[quotePosition];
        const char* start = root.c_str() + quotePosition + 1;
        char* end = nullptr;
        dimensions[index] = std::strtod(start, &end);
        if (end == start || !end || *end != quote || !std::isfinite(dimensions[index]) || dimensions[index] <= 0) return false;
    }
    extent.cx = static_cast<LONG>(std::round(dimensions[0] * 2540 / 96));
    extent.cy = static_cast<LONG>(std::round(dimensions[1] * 2540 / 96));
    return extent.cx > 0 && extent.cy > 0;
}

HRESULT RenderSvgToEmf(const std::string& svg, std::vector<BYTE>& emf) {
    std::wstring helper = ModuleDirectory() + L"\\..\\..\\office\\MolDesign.Office.exe";
    wchar_t canonical[MAX_PATH] = {};
    if (GetFullPathNameW(helper.c_str(), MAX_PATH, canonical, nullptr) == 0) {
        return HRESULT_FROM_WIN32(GetLastError());
    }
    if (GetFileAttributesW(canonical) == INVALID_FILE_ATTRIBUTES) {
        return HRESULT_FROM_WIN32(ERROR_FILE_NOT_FOUND);
    }

    std::wstring requestPath = GuidPath(L".json");
    std::wstring emfPath = GuidPath(L".emf");
    if (requestPath.empty() || emfPath.empty()) return E_FAIL;
    std::string request = "{\"Svg\":\"" + JsonEscape(svg) +
        "\",\"OutputPath\":\"" + JsonEscape(WideToUtf8(emfPath)) + "\"}";
    HRESULT hr = WriteRequest(requestPath, request);
    if (SUCCEEDED(hr)) hr = RunHelper(canonical, requestPath);
    if (SUCCEEDED(hr)) {
        std::ifstream input(emfPath, std::ios::binary | std::ios::ate);
        if (!input) {
            hr = E_FAIL;
        } else {
            std::streamoff size = input.tellg();
            if (size <= 0 || size > 64 * 1024 * 1024) {
                hr = E_INVALIDARG;
            } else {
                emf.resize(static_cast<size_t>(size));
                input.seekg(0);
                input.read(reinterpret_cast<char*>(emf.data()), size);
                if (!input) hr = E_UNEXPECTED;
            }
        }
    }
    DeleteIfPresent(requestPath);
    DeleteIfPresent(emfPath);
    return hr;
}
