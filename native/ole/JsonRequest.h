#pragma once

#include <windows.h>
#include <string>

struct ClipboardRequest {
    std::string ket;
    std::string oleKet;
    std::string svg;
    std::string cdxBase64;
    std::string cdxml;
    std::string mol;
    std::string rxn;
    std::string smiles;
    std::string sdf;
};

HRESULT ReadClipboardRequest(const std::wstring& path, ClipboardRequest& request);
HRESULT GetJsonString(const std::string& json, const std::string& key, std::string& value);
std::string JsonEscape(const std::string& value);
std::string WideToUtf8(const std::wstring& value);
