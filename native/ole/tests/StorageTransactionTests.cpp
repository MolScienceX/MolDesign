#include <windows.h>
#include <ole2.h>
#include <initguid.h>
#include "../OleGuids.h"
#include "../JsonRequest.h"
#include "../StorageModel.h"

#include <atlbase.h>
#include <cwchar>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

namespace {
void Require(bool condition, const char* message) {
    if (!condition) throw std::runtime_error(message);
}

class CFailingStorage final : public IStorage {
public:
    explicit CFailingStorage(IStorage* inner) : inner_(inner) {}

    STDMETHODIMP QueryInterface(REFIID iid, void** object) override {
        if (!object) return E_POINTER;
        *object = nullptr;
        if (iid == IID_IUnknown || iid == IID_IStorage) {
            *object = static_cast<IStorage*>(this);
            return S_OK;
        }
        return E_NOINTERFACE;
    }
    STDMETHODIMP_(ULONG) AddRef() override { return 1; }
    STDMETHODIMP_(ULONG) Release() override { return 1; }

    STDMETHODIMP CreateStream(const wchar_t* name, DWORD mode, DWORD reserved1, DWORD reserved2, IStream** stream) override {
        if (failPreview_ && std::wcscmp(name, L"MolDesign.Preview.emf") == 0) {
            failPreview_ = false;
            return STG_E_MEDIUMFULL;
        }
        return inner_->CreateStream(name, mode, reserved1, reserved2, stream);
    }
    STDMETHODIMP OpenStream(const wchar_t* name, void* reserved1, DWORD mode, DWORD reserved2, IStream** stream) override {
        return inner_->OpenStream(name, reserved1, mode, reserved2, stream);
    }
    STDMETHODIMP CreateStorage(const wchar_t* name, DWORD mode, DWORD reserved1, DWORD reserved2, IStorage** storage) override {
        return inner_->CreateStorage(name, mode, reserved1, reserved2, storage);
    }
    STDMETHODIMP OpenStorage(const wchar_t* name, IStorage* priority, DWORD mode, SNB exclude, DWORD reserved, IStorage** storage) override {
        return inner_->OpenStorage(name, priority, mode, exclude, reserved, storage);
    }
    STDMETHODIMP CopyTo(DWORD count, const IID* iids, SNB exclude, IStorage* destination) override {
        return inner_->CopyTo(count, iids, exclude, destination);
    }
    STDMETHODIMP MoveElementTo(const wchar_t* name, IStorage* destination, const wchar_t* newName, DWORD flags) override {
        return inner_->MoveElementTo(name, destination, newName, flags);
    }
    STDMETHODIMP Commit(DWORD flags) override { return inner_->Commit(flags); }
    STDMETHODIMP Revert() override { return inner_->Revert(); }
    STDMETHODIMP EnumElements(DWORD reserved1, void* reserved2, DWORD reserved3, IEnumSTATSTG** enumerator) override {
        return inner_->EnumElements(reserved1, reserved2, reserved3, enumerator);
    }
    STDMETHODIMP DestroyElement(const wchar_t* name) override { return inner_->DestroyElement(name); }
    STDMETHODIMP RenameElement(const wchar_t* oldName, const wchar_t* newName) override {
        return inner_->RenameElement(oldName, newName);
    }
    STDMETHODIMP SetElementTimes(const wchar_t* name, const FILETIME* created, const FILETIME* accessed, const FILETIME* modified) override {
        return inner_->SetElementTimes(name, created, accessed, modified);
    }
    STDMETHODIMP SetClass(REFCLSID clsid) override { return inner_->SetClass(clsid); }
    STDMETHODIMP SetStateBits(DWORD state, DWORD mask) override { return inner_->SetStateBits(state, mask); }
    STDMETHODIMP Stat(STATSTG* stat, DWORD flags) override { return inner_->Stat(stat, flags); }

    bool failPreview_ = true;
private:
    CComPtr<IStorage> inner_;
};

CComPtr<IStorage> CreateMemoryStorage() {
    CComPtr<ILockBytes> lockBytes;
    CComPtr<IStorage> storage;
    Require(SUCCEEDED(CreateILockBytesOnHGlobal(nullptr, TRUE, &lockBytes)), "CreateILockBytesOnHGlobal failed");
    Require(SUCCEEDED(StgCreateDocfileOnILockBytes(
        lockBytes,
        STGM_CREATE | STGM_READWRITE | STGM_SHARE_EXCLUSIVE,
        0,
        &storage
    )), "StgCreateDocfileOnILockBytes failed");
    return storage;
}
}

int main() {
    HRESULT hr = OleInitialize(nullptr);
    if (FAILED(hr)) return 1;
    try {
        const std::vector<BYTE> oldEmf = { 1, 2, 3, 4 };
        const std::vector<BYTE> newEmf = { 9, 8, 7, 6 };
        const SIZEL oldExtent = { 1200, 800 };
        const SIZEL newExtent = { 2400, 1600 };
        CComPtr<IStorage> storage = CreateMemoryStorage();
        Require(SUCCEEDED(WriteStorageContents(storage, "old-ket", oldEmf, &oldExtent)), "Initial storage write failed");
        CFailingStorage failingStorage(storage);
        Require(WriteStorageContents(&failingStorage, "new-ket", newEmf, &newExtent) == STG_E_MEDIUMFULL, "Failure injection did not fire");

        std::string ket;
        std::vector<BYTE> emf;
        SIZEL extent = {};
        Require(SUCCEEDED(ReadKet(storage, ket)) && ket == "old-ket", "KET rollback failed");
        Require(SUCCEEDED(ReadEmf(storage, emf)) && emf == oldEmf, "EMF rollback failed");
        Require(SUCCEEDED(ReadExtent(storage, extent)) && extent.cx == oldExtent.cx && extent.cy == oldExtent.cy, "Extent rollback failed");
        Require(SUCCEEDED(WriteStorageContents(storage, "without-preview", {}, &oldExtent)), "Empty preview write failed");
        Require(ReadEmf(storage, emf) == STG_E_FILENOTFOUND, "Empty preview did not remove stale EMF");
        Require(SUCCEEDED(ReadExtent(storage, extent)) && extent.cx == oldExtent.cx && extent.cy == oldExtent.cy, "Extent persistence failed");

        const std::string json = "{\"nested\":{\"Ket\":\"wrong\"},\"note\":\"\\\"Svg\\\":\\\"bad\\\"\",\"Ket\":\"correct\",\"Svg\":\"<svg/>\",\"items\":[1,{\"ok\":true}]}";
        std::string value;
        Require(SUCCEEDED(GetJsonString(json, "Ket", value)) && value == "correct", "Top-level JSON key parsing failed");
        Require(SUCCEEDED(GetJsonString(json, "Svg", value)) && value == "<svg/>", "JSON string parsing failed");

        std::cout << "PASS: storage rollback, stale preview removal, top-level JSON parsing\n";
    } catch (const std::exception& error) {
        std::cerr << "FAIL: " << error.what() << '\n';
        OleUninitialize();
        return 1;
    }
    OleUninitialize();
    return 0;
}
