#pragma once

#include "OleObject.h"

constexpr UINT kOleCommitMessage = WM_APP + 1;
constexpr UINT kOleDeactivateMessage = WM_APP + 2;

struct OleCommitTask {
    COleObject* object;
    std::string ket;
    std::vector<BYTE> emf;
    HRESULT result = E_PENDING;
    HANDLE completed = nullptr;
};

HRESULT DeactivateOleOnMainThread(COleObject* object);

HRESULT CommitOleOnMainThread(
    COleObject* object,
    const std::string& ket,
    const std::vector<BYTE>& emf
);
