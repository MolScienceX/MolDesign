#include <windows.h>
#include <ole2.h>
#include <initguid.h>
#include "../OleGuids.h"
#include "../OleObject.h"
#include "../StorageModel.h"

#include <atlbase.h>
#include <chrono>
#include <iostream>
#include <stdexcept>
#include <string>

volatile LONG g_objectCount = 0;
DWORD g_mainThreadId = 0;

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
    STDMETHODIMP SaveObject() override { return E_NOTIMPL; }
    STDMETHODIMP GetMoniker(DWORD, DWORD, IMoniker**) override { return E_NOTIMPL; }
    STDMETHODIMP GetContainer(IOleContainer**) override { return E_NOTIMPL; }
    STDMETHODIMP ShowObject() override { return S_OK; }
    STDMETHODIMP OnShowWindow(BOOL show) override {
        shown = show != FALSE;
        return S_OK;
    }
    STDMETHODIMP RequestNewObjectLayout() override { return E_NOTIMPL; }

    bool shown = false;
};

void Require(bool condition, const char* message) {
    if (!condition) throw std::runtime_error(message);
}
}

int main() {
    HRESULT hr = OleInitialize(nullptr);
    if (FAILED(hr)) {
        std::cerr << "OleInitialize failed: " << std::hex << hr << '\n';
        return 1;
    }

    try {
        CComPtr<IOleObject> object;
        hr = CoCreateInstance(
            CLSID_MolDesignDocument,
            nullptr,
            CLSCTX_LOCAL_SERVER,
            IID_IOleObject,
            reinterpret_cast<void**>(&object)
        );
        Require(SUCCEEDED(hr), "CoCreateInstance failed");
        CComPtr<IPersistStorage> persist;
        CComPtr<IDataObject> dataObject;
        Require(SUCCEEDED(object->QueryInterface(IID_IPersistStorage, reinterpret_cast<void**>(&persist))), "IPersistStorage missing");
        Require(SUCCEEDED(object->QueryInterface(IID_IDataObject, reinterpret_cast<void**>(&dataObject))), "IDataObject missing");
        CComPtr<IOleCache> cache;
        Require(SUCCEEDED(object->QueryInterface(IID_IOleCache, reinterpret_cast<void**>(&cache))), "IOleCache missing");
        CComPtr<IOleInPlaceObject> inPlaceObject;
        Require(SUCCEEDED(object->QueryInterface(IID_IOleInPlaceObject, reinterpret_cast<void**>(&inPlaceObject))), "IOleInPlaceObject missing");

        CLSID clsid = {};
        Require(SUCCEEDED(persist->GetClassID(&clsid)), "GetClassID failed");
        Require(clsid == CLSID_MolDesignDocument, "Unexpected CLSID");

        CComPtr<ILockBytes> lockBytes;
        CComPtr<IStorage> storage;
        Require(SUCCEEDED(CreateILockBytesOnHGlobal(nullptr, TRUE, &lockBytes)), "CreateILockBytesOnHGlobal failed");
        Require(SUCCEEDED(StgCreateDocfileOnILockBytes(
            lockBytes,
            STGM_CREATE | STGM_READWRITE | STGM_SHARE_EXCLUSIVE,
            0,
            &storage
        )), "StgCreateDocfileOnILockBytes failed");
        hr = persist->InitNew(storage);
        Require(SUCCEEDED(hr), "InitNew failed");
        std::string ket;
        Require(SUCCEEDED(ReadKet(storage, ket)), "KET readback failed");
        Require(ket.find("\"root\"") != std::string::npos, "Unexpected KET payload");

        CTestClientSite clientSite;
        Require(SUCCEEDED(object->SetClientSite(&clientSite)), "SetClientSite failed");
        FORMATETC ketFormat = {};
        ketFormat.cfFormat = static_cast<CLIPFORMAT>(RegisterClipboardFormatW(L"KET"));
        ketFormat.dwAspect = DVASPECT_CONTENT;
        ketFormat.lindex = -1;
        ketFormat.tymed = TYMED_HGLOBAL;
        Require(SUCCEEDED(dataObject->QueryGetData(&ketFormat)), "KET clipboard format missing");

        auto started = std::chrono::steady_clock::now();
        hr = object->DoVerb(OLEIVERB_OPEN, nullptr, &clientSite, 0, nullptr, nullptr);
        auto elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::steady_clock::now() - started
        ).count();
        Require(SUCCEEDED(hr), "DoVerb failed");
        Require(elapsed < 1000, "DoVerb blocked for at least one second");
        Require(clientSite.shown, "OnShowWindow(TRUE) was not called");
        Require(SUCCEEDED(object->Close(OLECLOSE_NOSAVE)), "Close failed");
        Require(!clientSite.shown, "OnShowWindow(FALSE) was not called");

        CComPtr<IOleObject> oleCreated;
        hr = OleCreate(
            CLSID_MolDesignDocument,
            IID_IOleObject,
            OLERENDER_NONE,
            nullptr,
            &clientSite,
            storage,
            reinterpret_cast<void**>(&oleCreated)
        );
        Require(SUCCEEDED(hr), "OleCreate failed");

        std::cout << "PASS: custom CLSID, required interfaces, KET storage, non-blocking DoVerb ("
            << elapsed << " ms)\n";
    } catch (const std::exception& error) {
        std::cerr << "FAIL: " << error.what() << " (HRESULT " << std::hex << hr << ")\n";
        OleUninitialize();
        return 1;
    }

    OleUninitialize();
    return 0;
}
