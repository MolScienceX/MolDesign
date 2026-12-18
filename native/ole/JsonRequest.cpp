#include "JsonRequest.h"

#include <windows.h>
#include <cctype>
#include <fstream>
#include <vector>

namespace {
void AppendUtf8(unsigned long codePoint, std::string& output) {
    if (codePoint <= 0x7F) {
        output.push_back(static_cast<char>(codePoint));
    } else if (codePoint <= 0x7FF) {
        output.push_back(static_cast<char>(0xC0 | (codePoint >> 6)));
        output.push_back(static_cast<char>(0x80 | (codePoint & 0x3F)));
    } else if (codePoint <= 0xFFFF) {
        output.push_back(static_cast<char>(0xE0 | (codePoint >> 12)));
        output.push_back(static_cast<char>(0x80 | ((codePoint >> 6) & 0x3F)));
        output.push_back(static_cast<char>(0x80 | (codePoint & 0x3F)));
    } else {
        output.push_back(static_cast<char>(0xF0 | (codePoint >> 18)));
        output.push_back(static_cast<char>(0x80 | ((codePoint >> 12) & 0x3F)));
        output.push_back(static_cast<char>(0x80 | ((codePoint >> 6) & 0x3F)));
        output.push_back(static_cast<char>(0x80 | (codePoint & 0x3F)));
    }
}

bool HexDigit(wchar_t value, unsigned long& digit) {
    if (value >= L'0' && value <= L'9') digit = value - L'0';
    else if (value >= L'a' && value <= L'f') digit = value - L'a' + 10;
    else if (value >= L'A' && value <= L'F') digit = value - L'A' + 10;
    else return false;
    return true;
}

bool ReadHex4(const std::string& json, size_t& position, unsigned long& value) {
    value = 0;
    if (position + 4 > json.size()) return false;
    for (int index = 0; index < 4; ++index) {
        unsigned long digit = 0;
        if (!HexDigit(json[position++], digit)) return false;
        value = value * 16 + digit;
    }
    return true;
}

bool ReadString(const std::string& json, size_t& position, std::string& output) {
    if (position >= json.size() || json[position++] != '"') return false;
    output.clear();
    while (position < json.size()) {
        unsigned char value = static_cast<unsigned char>(json[position++]);
        if (value == '"') return true;
        if (value != '\\') {
            if (value < 0x20) return false;
            output.push_back(static_cast<char>(value));
            continue;
        }
        if (position >= json.size()) return false;
        wchar_t escape = json[position++];
        switch (escape) {
            case '"': output.push_back('"'); break;
            case '\\': output.push_back('\\'); break;
            case '/': output.push_back('/'); break;
            case 'b': output.push_back('\b'); break;
            case 'f': output.push_back('\f'); break;
            case 'n': output.push_back('\n'); break;
            case 'r': output.push_back('\r'); break;
            case 't': output.push_back('\t'); break;
            case 'u': {
                unsigned long codePoint = 0;
                if (!ReadHex4(json, position, codePoint)) return false;
                if (codePoint >= 0xD800 && codePoint <= 0xDBFF) {
                    if (position + 2 > json.size() || json[position] != '\\' || json[position + 1] != 'u') return false;
                    position += 2;
                    unsigned long low = 0;
                    if (!ReadHex4(json, position, low) || low < 0xDC00 || low > 0xDFFF) return false;
                    codePoint = 0x10000 + ((codePoint - 0xD800) << 10) + (low - 0xDC00);
                }
                if (codePoint >= 0xDC00 && codePoint <= 0xDFFF) return false;
                AppendUtf8(codePoint, output);
                break;
            }
            default: return false;
        }
    }
    return false;
}

void SkipWhitespace(const std::string& json, size_t& position) {
    while (position < json.size() && isspace(static_cast<unsigned char>(json[position]))) ++position;
}

HRESULT SkipValue(const std::string& json, size_t& position, unsigned depth = 0) {
    if (depth > 32) return E_INVALIDARG;
    SkipWhitespace(json, position);
    if (position >= json.size()) return E_INVALIDARG;
    if (json[position] == '"') {
        std::string ignored;
        return ReadString(json, position, ignored) ? S_OK : E_INVALIDARG;
    }
    if (json[position] == '{' || json[position] == '[') {
        const char opening = json[position++];
        const char closing = opening == '{' ? '}' : ']';
        SkipWhitespace(json, position);
        if (position < json.size() && json[position] == closing) {
            ++position;
            return S_OK;
        }
        while (position < json.size()) {
            if (opening == '{') {
                std::string ignoredKey;
                if (!ReadString(json, position, ignoredKey)) return E_INVALIDARG;
                SkipWhitespace(json, position);
                if (position >= json.size() || json[position++] != ':') return E_INVALIDARG;
            }
            HRESULT hr = SkipValue(json, position, depth + 1);
            if (FAILED(hr)) return hr;
            SkipWhitespace(json, position);
            if (position >= json.size()) return E_INVALIDARG;
            if (json[position] == closing) {
                ++position;
                return S_OK;
            }
            if (json[position++] != ',') return E_INVALIDARG;
            SkipWhitespace(json, position);
        }
        return E_INVALIDARG;
    }

    const size_t start = position;
    while (position < json.size()) {
        const char value = json[position];
        if (value == ',' || value == '}' || value == ']' ||
            isspace(static_cast<unsigned char>(value))) break;
        ++position;
    }
    return position > start ? S_OK : E_INVALIDARG;
}

HRESULT GetStringValue(const std::string& json, const std::string& key, std::string& value) {
    size_t position = 0;
    SkipWhitespace(json, position);
    if (position >= json.size() || json[position++] != '{') return E_INVALIDARG;
    while (position < json.size()) {
        SkipWhitespace(json, position);
        if (position < json.size() && json[position] == '}') return E_INVALIDARG;
        std::string currentKey;
        if (!ReadString(json, position, currentKey)) return E_INVALIDARG;
        SkipWhitespace(json, position);
        if (position >= json.size() || json[position++] != ':') return E_INVALIDARG;
        SkipWhitespace(json, position);
        if (currentKey == key) {
            return ReadString(json, position, value) ? S_OK : E_INVALIDARG;
        }
        HRESULT hr = SkipValue(json, position);
        if (FAILED(hr)) return hr;
        SkipWhitespace(json, position);
        if (position >= json.size()) return E_INVALIDARG;
        if (json[position] == '}') return E_INVALIDARG;
        if (json[position++] != ',') return E_INVALIDARG;
    }
    return E_INVALIDARG;
}
}

HRESULT GetJsonString(const std::string& json, const std::string& key, std::string& value) {
    return GetStringValue(json, key, value);
}

std::string JsonEscape(const std::string& value) {
    static constexpr char hex[] = "0123456789abcdef";
    std::string result;
    for (unsigned char character : value) {
        switch (character) {
            case '"': result += "\\\""; break;
            case '\\': result += "\\\\"; break;
            case '\b': result += "\\b"; break;
            case '\f': result += "\\f"; break;
            case '\n': result += "\\n"; break;
            case '\r': result += "\\r"; break;
            case '\t': result += "\\t"; break;
            default:
                if (character < 0x20) {
                    result += "\\u00";
                    result.push_back(hex[(character >> 4) & 0xF]);
                    result.push_back(hex[character & 0xF]);
                } else {
                    result.push_back(static_cast<char>(character));
                }
        }
    }
    return result;
}

std::string WideToUtf8(const std::wstring& value) {
    if (value.empty()) return {};
    int size = WideCharToMultiByte(CP_UTF8, 0, value.data(), static_cast<int>(value.size()), nullptr, 0, nullptr, nullptr);
    if (size <= 0) return {};
    std::string result(size, '\0');
    WideCharToMultiByte(CP_UTF8, 0, value.data(), static_cast<int>(value.size()), result.data(), size, nullptr, nullptr);
    return result;
}

HRESULT ReadClipboardRequest(const std::wstring& path, ClipboardRequest& request) {
    std::ifstream input(path, std::ios::binary | std::ios::ate);
    if (!input) return HRESULT_FROM_WIN32(ERROR_FILE_NOT_FOUND);
    std::streamoff size = input.tellg();
    if (size <= 0 || size > 64 * 1024 * 1024) return E_INVALIDARG;
    std::string json(static_cast<size_t>(size), '\0');
    input.seekg(0);
    input.read(json.data(), size);
    if (!input) return E_UNEXPECTED;
    HRESULT hr = GetStringValue(json, "Ket", request.ket);
    if (FAILED(hr)) return hr;
    hr = GetStringValue(json, "Svg", request.svg);
    if (FAILED(hr)) return hr;
    auto readOptional = [&](const char* key, std::string ClipboardRequest::*member) {
        GetStringValue(json, key, request.*member);
    };
    readOptional("OleKet", &ClipboardRequest::oleKet);
    readOptional("CdxBase64", &ClipboardRequest::cdxBase64);
    readOptional("Cdxml", &ClipboardRequest::cdxml);
    readOptional("Mol", &ClipboardRequest::mol);
    readOptional("Rxn", &ClipboardRequest::rxn);
    readOptional("Smiles", &ClipboardRequest::smiles);
    readOptional("Sdf", &ClipboardRequest::sdf);
    return request.ket.empty() || request.svg.empty() ? E_INVALIDARG : S_OK;
}
