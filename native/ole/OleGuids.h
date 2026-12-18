#pragma once

#include <guiddef.h>

DEFINE_GUID(
    CLSID_MolDesignDocument,
    0x58b895e3,
    0xf149,
    0x4590,
    0xbf,
    0x7d,
    0x71,
    0xd0,
    0x1b,
    0xe9,
    0xde,
    0x31
);

constexpr wchar_t kMolDesignProgId[] = L"MolDesign.Document.1";
constexpr wchar_t kMolDesignClsidText[] = L"{58B895E3-F149-4590-BF7D-71D01BE9DE31}";
constexpr wchar_t kMolDesignUserType[] = L"MolDesign 分子对象";
