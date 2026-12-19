#pragma once

#include "OleGuids.h"

#include <atlbase.h>
#include <atlcom.h>
#include <oleidl.h>
#include <atomic>
#include <memory>
#include <string>
#include <utility>
#include <vector>

class COleObject;

// The clipboard object keeps the same document and vector preview for both hosts.
// Only the transient /Copy publisher exchanges these fields between OLE flushes.
struct ClipboardPresentation {
    std::string rtf;
    SIZEL extent;

    // PowerPoint sizes the first edit from logical pixels. Match that size
    // on paste, with a single scale that GetWritebackExtent can preserve.
    static ClipboardPresentation ForPowerPoint(SIZEL natural, SIZEL logical) {
        if (natural.cx > 0 && natural.cy > 0 && logical.cx > 0 && logical.cy > 0) {
            if (natural.cx >= natural.cy) logical.cy = MulDiv(natural.cy, logical.cx, natural.cx);
            else logical.cx = MulDiv(natural.cx, logical.cy, natural.cy);
            if (logical.cx > 0 && logical.cy > 0) return { {}, logical };
        }
        return { {}, natural };
    }
};

struct OleSessionState {
    std::wstring id;
    HANDLE pipe = INVALID_HANDLE_VALUE;
    HANDLE thread = nullptr;
    std::atomic<bool> stopRequested{ false };
    bool completed = false;
    CComAutoCriticalSection mutex;
};

extern volatile LONG g_objectCount;
extern DWORD g_mainThreadId;
constexpr HRESULT kOleCommitPresentationFailed = MAKE_HRESULT(SEVERITY_ERROR, FACILITY_ITF, 0x201);

class COleObject :
    public CComObjectRootEx<CComMultiThreadModel>,
    public CComCoClass<COleObject, &CLSID_MolDesignDocument>,
    public IOleObject,
    public IDataObject,
    public IPersistStorage,
    public IOleInPlaceObject
{
public:
    COleObject();
    ~COleObject();

    HRESULT FinalConstruct();
    void FinalRelease();
    void SetContent(const std::string& ket, const std::vector<BYTE>& emf);
    HRESULT PrepareClipboardRtf();
    void SwapClipboardPresentation(ClipboardPresentation& alternate) {
        clipboardRtf_.swap(alternate.rtf);
        std::swap(extent_, alternate.extent);
    }
    HRESULT SetEmfClipboard();
    std::string GetKet() const;
    HRESULT StartOleSession();
    void CloseOleSessions();
    void OleSessionEnded(const std::shared_ptr<OleSessionState>& state);
    HRESULT CommitOleContent(const std::string& ket, const std::vector<BYTE>& emf);

    DECLARE_PROTECT_FINAL_CONSTRUCT()
    DECLARE_GET_CONTROLLING_UNKNOWN()

    BEGIN_COM_MAP(COleObject)
        COM_INTERFACE_ENTRY(IOleObject)
        COM_INTERFACE_ENTRY(IDataObject)
        COM_INTERFACE_ENTRY(IPersistStorage)
        COM_INTERFACE_ENTRY_IID(IID_IPersist, IPersistStorage)
        COM_INTERFACE_ENTRY(IOleInPlaceObject)
        COM_INTERFACE_ENTRY_IID(IID_IOleWindow, IOleInPlaceObject)
        COM_INTERFACE_ENTRY_AGGREGATE(IID_IOleCache, cache_)
    END_COM_MAP()

    STDMETHODIMP SetClientSite(IOleClientSite* clientSite) override;
    STDMETHODIMP GetClientSite(IOleClientSite** clientSite) override;
    STDMETHODIMP SetHostNames(LPCOLESTR containerApp, LPCOLESTR containerObj) override;
    STDMETHODIMP Close(DWORD saveOption) override;
    STDMETHODIMP SetMoniker(DWORD whichMoniker, IMoniker* moniker) override;
    STDMETHODIMP GetMoniker(DWORD assign, DWORD whichMoniker, IMoniker** moniker) override;
    STDMETHODIMP InitFromData(IDataObject* dataObject, BOOL creation, DWORD reserved) override;
    STDMETHODIMP GetClipboardData(DWORD reserved, IDataObject** dataObject) override;
    STDMETHODIMP DoVerb(
        LONG verb,
        LPMSG message,
        IOleClientSite* activeSite,
        LONG index,
        HWND parentWindow,
        LPCRECT positionRect
    ) override;
    STDMETHODIMP EnumVerbs(IEnumOLEVERB** enumVerbs) override;
    STDMETHODIMP Update() override;
    STDMETHODIMP IsUpToDate() override;
    STDMETHODIMP GetUserClassID(CLSID* clsid) override;
    STDMETHODIMP GetUserType(DWORD formOfType, LPOLESTR* userType) override;
    STDMETHODIMP SetExtent(DWORD drawAspect, LPSIZEL extent) override;
    STDMETHODIMP GetExtent(DWORD drawAspect, LPSIZEL extent) override;
    STDMETHODIMP Advise(IAdviseSink* adviseSink, DWORD* connection) override;
    STDMETHODIMP Unadvise(DWORD connection) override;
    STDMETHODIMP EnumAdvise(IEnumSTATDATA** enumAdvise) override;
    STDMETHODIMP GetMiscStatus(DWORD aspect, DWORD* status) override;
    STDMETHODIMP SetColorScheme(LOGPALETTE* palette) override;

    STDMETHODIMP GetWindow(HWND* window) override;
    STDMETHODIMP ContextSensitiveHelp(BOOL enterMode) override;
    STDMETHODIMP InPlaceDeactivate() override;
    STDMETHODIMP UIDeactivate() override;
    STDMETHODIMP SetObjectRects(LPCRECT positionRect, LPCRECT clipRect) override;
    STDMETHODIMP ReactivateAndUndo() override;

    STDMETHODIMP GetData(FORMATETC* format, STGMEDIUM* medium) override;
    STDMETHODIMP GetDataHere(FORMATETC* format, STGMEDIUM* medium) override;
    STDMETHODIMP QueryGetData(FORMATETC* format) override;
    STDMETHODIMP GetCanonicalFormatEtc(FORMATETC* formatIn, FORMATETC* formatOut) override;
    STDMETHODIMP SetData(FORMATETC* format, STGMEDIUM* medium, BOOL release) override;
    STDMETHODIMP EnumFormatEtc(DWORD direction, IEnumFORMATETC** enumFormat) override;
    STDMETHODIMP DAdvise(FORMATETC* format, DWORD flags, IAdviseSink* adviseSink, DWORD* connection) override;
    STDMETHODIMP DUnadvise(DWORD connection) override;
    STDMETHODIMP EnumDAdvise(IEnumSTATDATA** enumAdvise) override;

    STDMETHODIMP GetClassID(CLSID* classId) override;
    STDMETHODIMP IsDirty() override;
    STDMETHODIMP InitNew(IStorage* storage) override;
    STDMETHODIMP Load(IStorage* storage) override;
    STDMETHODIMP Save(IStorage* storage, BOOL sameAsLoad) override;
    STDMETHODIMP SaveCompleted(IStorage* newStorage) override;
    STDMETHODIMP HandsOffStorage() override;

private:
    HRESULT RegisterRunningObject();
    void RevokeRunningObject();

    CComPtr<IStorage> storage_;
    CComPtr<IMoniker> moniker_;
    CComPtr<IOleClientSite> clientSite_;
    CComPtr<IOleAdviseHolder> oleAdviseHolder_;
    CComPtr<IDataAdviseHolder> dataAdviseHolder_;
    CComPtr<IOleCache> cache_;
    mutable CComAutoCriticalSection contentMutex_;
    CComAutoCriticalSection sessionsMutex_;
    std::vector<std::shared_ptr<OleSessionState>> sessions_;
    std::string ket_;
    std::string clipboardRtf_;
    std::vector<BYTE> emf_;
    int metafileMapMode_ = MM_HIMETRIC;
    bool dirty_ = false;
    bool containerClosed_ = false;
    DWORD runningCookie_ = 0;
    static constexpr LONG kDefaultExtentWidth = 9000; // 90 mm in HIMETRIC units.
    static constexpr LONG kDefaultExtentHeight = 6000; // 60 mm in HIMETRIC units.
    SIZEL extent_ = { kDefaultExtentWidth, kDefaultExtentHeight };
};
