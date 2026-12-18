#include <windows.h>
#include <ole2.h>
#include <initguid.h>
#include "../OleGuids.h"
#include "../StorageModel.h"

#include <atlbase.h>
#include <iostream>

namespace {
class CTestClientSite final : public IOleClientSite {
public:
    STDMETHODIMP QueryInterface(REFIID iid, void** object) override {
        if (!object) return E_POINTER;
        *object = nullptr;
        if (iid == IID_IUnknown || iid == IID_IOleClientSite) {
            *object = static_cast<IOleClientSite*>(this);
            AddRef();
            return S_OK;
        }
        return E_NOINTERFACE;
    }
    STDMETHODIMP_(ULONG) AddRef() override { return 2; }
    STDMETHODIMP_(ULONG) Release() override { return 1; }
    STDMETHODIMP SaveObject() override { return S_OK; }
    STDMETHODIMP GetMoniker(DWORD, DWORD, IMoniker**) override { return E_NOTIMPL; }
    STDMETHODIMP GetContainer(IOleContainer**) override { return E_NOTIMPL; }
    STDMETHODIMP ShowObject() override { return S_OK; }
    STDMETHODIMP OnShowWindow(BOOL) override { return S_OK; }
    STDMETHODIMP RequestNewObjectLayout() override { return E_NOTIMPL; }
};
}

int main() {
    HRESULT hr = OleInitialize(nullptr);
    if (FAILED(hr)) return 1;
    CComPtr<IDataObject> data;
    hr = OleGetClipboard(&data);
    std::cout << "OleGetClipboard: " << std::hex << hr << '\n';
    if (FAILED(hr)) {
        OleUninitialize();
        return 1;
    }

    FORMATETC format = {};
    format.cfFormat = static_cast<CLIPFORMAT>(RegisterClipboardFormatW(L"Embed Source"));
    format.dwAspect = DVASPECT_CONTENT;
    format.lindex = -1;
    format.tymed = TYMED_ISTORAGE;
    STGMEDIUM medium = {};
    hr = data->GetData(&format, &medium);
    std::cout << "GetData(Embed Source): " << std::hex << hr << '\n';
    if (SUCCEEDED(hr)) {
        std::string ket;
        hr = ReadKet(medium.pstg, ket);
        std::cout << "ReadKet: " << std::hex << hr << " bytes=" << std::dec << ket.size() << '\n';
        ReleaseStgMedium(&medium);
    }

    CComPtr<ILockBytes> lockBytes;
    CComPtr<IStorage> storage;
    CreateILockBytesOnHGlobal(nullptr, TRUE, &lockBytes);
    StgCreateDocfileOnILockBytes(lockBytes, STGM_CREATE | STGM_READWRITE | STGM_SHARE_EXCLUSIVE, 0, &storage);
    CTestClientSite clientSite;
    CComPtr<IOleObject> object;
    hr = OleCreateFromData(
        data,
        IID_IOleObject,
        OLERENDER_NONE,
        nullptr,
        &clientSite,
        storage,
        reinterpret_cast<void**>(&object)
    );
    std::cout << "OleCreateFromData: " << std::hex << hr << '\n';
    OleUninitialize();
    return SUCCEEDED(hr) ? 0 : 1;
}
