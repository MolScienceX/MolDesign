#include "StorageModel.h"
#include "OleGuids.h"

#include <atlbase.h>
#include <cstring>

namespace {
constexpr unsigned long long kMaxKetBytes = 16ULL * 1024ULL * 1024ULL;
constexpr wchar_t kContentsStream[] = L"CONTENTS";
}

HRESULT ReadKet(IStorage* storage, std::string& ket) {
    if (!storage) return E_POINTER;
    CComPtr<IStream> stream;
    HRESULT hr = storage->OpenStream(
        kContentsStream,
        nullptr,
        STGM_READ | STGM_SHARE_EXCLUSIVE,
        0,
        &stream
    );
    if (FAILED(hr)) return hr;

    STATSTG stat = {};
    hr = stream->Stat(&stat, STATFLAG_NONAME);
    if (FAILED(hr)) return hr;
    if (stat.cbSize.QuadPart == 0 || stat.cbSize.QuadPart > kMaxKetBytes) {
        return E_INVALIDARG;
    }

    ket.assign(static_cast<size_t>(stat.cbSize.QuadPart), '\0');
    ULONG read = 0;
    hr = stream->Read(ket.data(), static_cast<ULONG>(ket.size()), &read);
    if (FAILED(hr)) return hr;
    if (read != ket.size()) return E_UNEXPECTED;
    return S_OK;
}

HRESULT WriteKet(IStorage* storage, const std::string& ket) {
    if (!storage) return E_POINTER;
    if (ket.empty() || ket.size() > kMaxKetBytes) return E_INVALIDARG;

    CComPtr<IStream> stream;
    HRESULT hr = storage->CreateStream(
        kContentsStream,
        STGM_CREATE | STGM_WRITE | STGM_SHARE_EXCLUSIVE,
        0,
        0,
        &stream
    );
    if (FAILED(hr)) return hr;

    ULONG written = 0;
    hr = stream->Write(ket.data(), static_cast<ULONG>(ket.size()), &written);
    if (FAILED(hr)) return hr;
    return written == ket.size() ? S_OK : E_UNEXPECTED;
}

HRESULT ReadEmf(IStorage* storage, std::vector<BYTE>& emf) {
    if (!storage) return E_POINTER;
    CComPtr<IStream> stream;
    HRESULT hr = storage->OpenStream(
        L"MolDesign.Preview.emf",
        nullptr,
        STGM_READ | STGM_SHARE_EXCLUSIVE,
        0,
        &stream
    );
    if (FAILED(hr)) return hr;
    STATSTG stat = {};
    hr = stream->Stat(&stat, STATFLAG_NONAME);
    if (FAILED(hr)) return hr;
    if (stat.cbSize.QuadPart == 0 || stat.cbSize.QuadPart > 64ULL * 1024ULL * 1024ULL) {
        return E_INVALIDARG;
    }
    emf.resize(static_cast<size_t>(stat.cbSize.QuadPart));
    ULONG read = 0;
    hr = stream->Read(emf.data(), static_cast<ULONG>(emf.size()), &read);
    if (FAILED(hr)) return hr;
    return read == emf.size() ? S_OK : E_UNEXPECTED;
}

HRESULT WriteEmf(IStorage* storage, const std::vector<BYTE>& emf) {
    if (!storage) return E_POINTER;
    if (emf.size() > 64ULL * 1024ULL * 1024ULL) return E_INVALIDARG;
    if (emf.empty()) {
        HRESULT result = storage->DestroyElement(L"MolDesign.Preview.emf");
        return result == STG_E_FILENOTFOUND ? S_OK : result;
    }
    CComPtr<IStream> stream;
    HRESULT hr = storage->CreateStream(
        L"MolDesign.Preview.emf",
        STGM_CREATE | STGM_WRITE | STGM_SHARE_EXCLUSIVE,
        0,
        0,
        &stream
    );
    if (FAILED(hr)) return hr;
    ULONG written = 0;
    hr = stream->Write(emf.data(), static_cast<ULONG>(emf.size()), &written);
    if (FAILED(hr)) return hr;
    return written == emf.size() ? S_OK : E_UNEXPECTED;
}

HRESULT ReadExtent(IStorage* storage, SIZEL& extent) {
    if (!storage) return E_POINTER;
    CComPtr<IStream> stream;
    HRESULT hr = storage->OpenStream(L"MolDesign.Extent", nullptr, STGM_READ | STGM_SHARE_EXCLUSIVE, 0, &stream);
    if (FAILED(hr)) return hr;
    STATSTG stat = {};
    hr = stream->Stat(&stat, STATFLAG_NONAME);
    if (FAILED(hr)) return hr;
    if (stat.cbSize.QuadPart != sizeof(SIZEL)) return E_INVALIDARG;
    ULONG read = 0;
    hr = stream->Read(&extent, sizeof(SIZEL), &read);
    if (FAILED(hr)) return hr;
    if (read != sizeof(SIZEL) || extent.cx <= 0 || extent.cy <= 0) return E_INVALIDARG;
    return S_OK;
}

HRESULT WriteExtent(IStorage* storage, const SIZEL& extent) {
    if (!storage) return E_POINTER;
    if (extent.cx <= 0 || extent.cy <= 0) return E_INVALIDARG;
    CComPtr<IStream> stream;
    HRESULT hr = storage->CreateStream(L"MolDesign.Extent", STGM_CREATE | STGM_WRITE | STGM_SHARE_EXCLUSIVE, 0, 0, &stream);
    if (FAILED(hr)) return hr;
    ULONG written = 0;
    hr = stream->Write(&extent, sizeof(SIZEL), &written);
    if (FAILED(hr)) return hr;
    return written == sizeof(SIZEL) ? S_OK : E_UNEXPECTED;
}

HRESULT WriteStorageContents(IStorage* storage, const std::string& ket, const std::vector<BYTE>& emf, const SIZEL* extent) {
    if (!storage) return E_POINTER;
    std::string previousKet;
    std::vector<BYTE> previousEmf;
    SIZEL previousExtent = {};
    HRESULT readKetResult = ReadKet(storage, previousKet);
    HRESULT readEmfResult = ReadEmf(storage, previousEmf);
    HRESULT readExtentResult = ReadExtent(storage, previousExtent);
    if (FAILED(readKetResult) && readKetResult != STG_E_FILENOTFOUND) return readKetResult;
    if (FAILED(readEmfResult) && readEmfResult != STG_E_FILENOTFOUND) return readEmfResult;
    if (FAILED(readExtentResult) && readExtentResult != STG_E_FILENOTFOUND) return readExtentResult;
    const bool hadKet = SUCCEEDED(readKetResult);
    const bool hadEmf = SUCCEEDED(readEmfResult);
    const bool hadExtent = SUCCEEDED(readExtentResult);

    auto restore = [&]() {
        HRESULT ketResult = hadKet
            ? WriteKet(storage, previousKet)
            : storage->DestroyElement(kContentsStream);
        if (ketResult == STG_E_FILENOTFOUND) ketResult = S_OK;
        HRESULT emfResult = hadEmf
            ? WriteEmf(storage, previousEmf)
            : storage->DestroyElement(L"MolDesign.Preview.emf");
        if (emfResult == STG_E_FILENOTFOUND) emfResult = S_OK;
        HRESULT extentResult = hadExtent
            ? WriteExtent(storage, previousExtent)
            : storage->DestroyElement(L"MolDesign.Extent");
        if (extentResult == STG_E_FILENOTFOUND) extentResult = S_OK;
        if (FAILED(ketResult)) return ketResult;
        return FAILED(emfResult) ? emfResult : extentResult;
    };

    HRESULT hr = WriteKet(storage, ket);
    if (SUCCEEDED(hr)) hr = WriteClassStg(storage, CLSID_MolDesignDocument);
    if (SUCCEEDED(hr)) hr = WriteEmf(storage, emf);
    if (SUCCEEDED(hr) && extent) hr = WriteExtent(storage, *extent);
    if (FAILED(hr)) {
        HRESULT restoreResult = restore();
        return FAILED(restoreResult) ? restoreResult : hr;
    }
    return S_OK;
}
