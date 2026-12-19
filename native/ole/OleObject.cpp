#include "OleGuids.h"
#include "OleObject.h"
#include "StorageModel.h"
#include "Rendering.h"

#include <ole2.h>
#include <windows.h>
#include <cstdint>
#include <cstring>
#include <fstream>
#include <limits>

namespace {
void LogObject(const wchar_t* step, HRESULT result = S_OK) {
#ifdef MOLDESIGN_OLE_DEBUG
    wchar_t path[MAX_PATH] = {};
    DWORD length = GetTempPathW(MAX_PATH, path);
    if (length == 0 || length >= MAX_PATH) return;
    std::wofstream log(std::wstring(path) + L"MolDesign.Ole.log", std::ios::app);
    log << step << L" 0x" << std::hex << static_cast<unsigned long>(result) << L"\n";
#else
    (void)step;
    (void)result;
#endif
}

constexpr char kEmptyKet[] = "{\"root\":{\"nodes\":[]}}";
constexpr wchar_t kSpikeWindowClass[] = L"MolDesign.Ole.SpikeWindow";

LRESULT CALLBACK SpikeWindowProc(HWND window, UINT message, WPARAM wParam, LPARAM lParam) {
    if (message == WM_DESTROY) return 0;
    return DefWindowProcW(window, message, wParam, lParam);
}

HRESULT ShowSpikeWindow() {
    LogObject(L"spike-window-start");
    HINSTANCE instance = GetModuleHandleW(nullptr);
    WNDCLASSW windowClass = {};
    if (!GetClassInfoW(instance, kSpikeWindowClass, &windowClass)) {
        windowClass.lpfnWndProc = SpikeWindowProc;
        windowClass.hInstance = instance;
        windowClass.lpszClassName = kSpikeWindowClass;
        windowClass.hCursor = LoadCursorW(nullptr, IDC_ARROW);
        windowClass.hbrBackground = reinterpret_cast<HBRUSH>(COLOR_WINDOW + 1);
        if (!RegisterClassW(&windowClass)) return HRESULT_FROM_WIN32(GetLastError());
    }
    LogObject(L"spike-window-class-ready");

    HWND window = CreateWindowExW(
        0,
        kSpikeWindowClass,
        L"MolDesign OLE 技术钉 — 独立编辑窗口",
        WS_OVERLAPPEDWINDOW,
        CW_USEDEFAULT,
        CW_USEDEFAULT,
        560,
        320,
        nullptr,
        nullptr,
        instance,
        nullptr
    );
    LogObject(L"spike-window-created");
    if (!window) return HRESULT_FROM_WIN32(GetLastError());
    ShowWindow(window, SW_SHOW);
    LogObject(L"spike-window-shown");
    UpdateWindow(window);
    SetForegroundWindow(window);
    LogObject(L"spike-window-foreground");
    return S_OK;
}

LPOLESTR CopyOleString(const wchar_t* value) {
    size_t bytes = (wcslen(value) + 1) * sizeof(wchar_t);
    auto* result = static_cast<LPOLESTR>(CoTaskMemAlloc(bytes));
    if (result) std::memcpy(result, value, bytes);
    return result;
}

FORMATETC MakeFormat(const wchar_t* name, DWORD aspect = DVASPECT_CONTENT) {
    FORMATETC format = {};
    format.cfFormat = static_cast<CLIPFORMAT>(RegisterClipboardFormatW(name));
    format.dwAspect = aspect;
    format.lindex = -1;
    format.tymed = TYMED_HGLOBAL;
    return format;
}

bool SameFormat(const FORMATETC& left, const FORMATETC& right) {
    return left.cfFormat == right.cfFormat &&
        left.dwAspect == right.dwAspect &&
        left.lindex == right.lindex &&
        (left.tymed & right.tymed) != 0;
}

HRESULT SetStringMedium(STGMEDIUM* medium, const std::string& value) {
    if (!medium) return E_POINTER;
    HGLOBAL memory = GlobalAlloc(GMEM_MOVEABLE, value.size() + 1);
    if (!memory) return E_OUTOFMEMORY;
    void* destination = GlobalLock(memory);
    if (!destination) {
        GlobalFree(memory);
        return E_OUTOFMEMORY;
    }
    std::memcpy(destination, value.c_str(), value.size() + 1);
    GlobalUnlock(memory);
    medium->tymed = TYMED_HGLOBAL;
    medium->hGlobal = memory;
    medium->pUnkForRelease = nullptr;
    return S_OK;
}

HENHMETAFILE CreatePlaceholderEmf() {
    HDC reference = GetDC(nullptr);
    HDC canvas = CreateEnhMetaFileW(reference, nullptr, nullptr, L"MolDesign OLE spike");
    if (reference) ReleaseDC(nullptr, reference);
    if (!canvas) return nullptr;

    Rectangle(canvas, 10, 10, 290, 150);
    MoveToEx(canvas, 30, 100, nullptr);
    LineTo(canvas, 90, 50);
    LineTo(canvas, 150, 100);
    TextOutW(canvas, 35, 115, L"MolDesign OLE", 13);
    return CloseEnhMetaFile(canvas);
}

HENHMETAFILE CreateEmfFromBytes(const std::vector<BYTE>& bytes) {
    if (bytes.empty()) return CreatePlaceholderEmf();
    return SetEnhMetaFileBits(static_cast<UINT>(bytes.size()), bytes.data());
}

HMETAFILE CreateWmfFromBytes(const std::vector<BYTE>& bytes, int mapMode) {
    HENHMETAFILE emf = CreateEmfFromBytes(bytes);
    if (!emf) return nullptr;
    HDC reference = GetDC(nullptr);
    UINT size = GetWinMetaFileBits(emf, 0, nullptr, mapMode, reference);
    std::vector<BYTE> bits(size);
    HMETAFILE wmf = nullptr;
    if (size > 0 && GetWinMetaFileBits(emf, size, bits.data(), mapMode, reference) == size) {
        wmf = SetMetaFileBitsEx(size, bits.data());
    }
    if (reference) ReleaseDC(nullptr, reference);
    DeleteEnhMetaFile(emf);
    return wmf;
}

HRESULT SetEmfMedium(STGMEDIUM* medium, const std::vector<BYTE>& bytes) {
    HENHMETAFILE emf = CreateEmfFromBytes(bytes);
    LogObject(L"set-emf-medium", emf ? S_OK : E_FAIL);
    if (!emf) return E_FAIL;
    medium->tymed = TYMED_ENHMF;
    medium->hEnhMetaFile = emf;
    medium->pUnkForRelease = nullptr;
    return S_OK;
}

HRESULT SetMetafilePictMedium(STGMEDIUM* medium, const SIZEL& extent, const std::vector<BYTE>& bytes,
                              int mapMode = MM_HIMETRIC) {
    HGLOBAL memory = GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, sizeof(METAFILEPICT));
    if (!memory) return E_OUTOFMEMORY;
    auto* picture = static_cast<METAFILEPICT*>(GlobalLock(memory));
    if (!picture) {
        GlobalFree(memory);
        return E_OUTOFMEMORY;
    }
    picture->mm = mapMode;
    picture->xExt = extent.cx;
    picture->yExt = extent.cy;
    picture->hMF = CreateWmfFromBytes(bytes, mapMode);
    bool created = picture->hMF != nullptr;
    GlobalUnlock(memory);
    if (!created) {
        GlobalFree(memory);
        return E_FAIL;
    }
    medium->tymed = TYMED_MFPICT;
    medium->hMetaFilePict = memory;
    medium->pUnkForRelease = nullptr;
    return S_OK;
}

HRESULT GetObjectDescriptor(STGMEDIUM* medium, const SIZEL& extent) {
    const std::wstring userType = kMolDesignUserType;
    const SIZE_T userTypeBytes = (userType.size() + 1) * sizeof(wchar_t);
    const SIZE_T totalBytes = sizeof(OBJECTDESCRIPTOR) + userTypeBytes * 2;
    HGLOBAL memory = GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, totalBytes);
    if (!memory) return E_OUTOFMEMORY;
    auto* descriptor = static_cast<OBJECTDESCRIPTOR*>(GlobalLock(memory));
    if (!descriptor) {
        GlobalFree(memory);
        return E_OUTOFMEMORY;
    }
    descriptor->cbSize = static_cast<DWORD>(totalBytes);
    descriptor->clsid = CLSID_MolDesignDocument;
    descriptor->dwDrawAspect = DVASPECT_CONTENT;
    descriptor->sizel = extent;
    descriptor->pointl.x = -1;
    descriptor->pointl.y = -1;
    descriptor->dwFullUserTypeName = sizeof(OBJECTDESCRIPTOR);
    descriptor->dwSrcOfCopy = static_cast<DWORD>(sizeof(OBJECTDESCRIPTOR) + userTypeBytes);
    auto* strings = reinterpret_cast<wchar_t*>(descriptor + 1);
    std::memcpy(strings, userType.c_str(), userTypeBytes);
    std::memcpy(strings + userType.size() + 1, userType.c_str(), userTypeBytes);
    GlobalUnlock(memory);
    medium->tymed = TYMED_HGLOBAL;
    medium->hGlobal = memory;
    medium->pUnkForRelease = nullptr;
    return S_OK;
}

HRESULT CreateEmbedStorage(IStorage** storage, const std::string& ket, const std::vector<BYTE>& emf, const SIZEL& extent) {
    CComPtr<ILockBytes> lockBytes;
    HRESULT hr = CreateILockBytesOnHGlobal(nullptr, TRUE, &lockBytes);
    if (FAILED(hr)) return hr;
    CComPtr<IStorage> source;
    hr = StgCreateDocfileOnILockBytes(
        lockBytes,
        STGM_CREATE | STGM_READWRITE | STGM_SHARE_EXCLUSIVE,
        0,
        &source
    );
    if (FAILED(hr)) return hr;
    hr = WriteStorageContents(source, ket, emf, &extent);
    if (SUCCEEDED(hr)) *storage = source.Detach();
    return hr;
}

HRESULT GetEmbedSource(STGMEDIUM* medium, const std::string& ket, const std::vector<BYTE>& emf, const SIZEL& extent) {
    CComPtr<IStorage> storage;
    HRESULT hr = CreateEmbedStorage(&storage, ket, emf, extent);
    if (FAILED(hr)) return hr;

    // ReleaseStgMedium releases the IStorage itself, even with a custom
    // release object. Transfer one reference and do not release it twice.
    medium->tymed = TYMED_ISTORAGE;
    medium->pstg = storage.Detach();
    medium->pUnkForRelease = nullptr;
    return S_OK;
}

// The RTF result picture and the editable object must describe the same drawing.
// Only hex-encoded data enters the document, never user text or file paths.
struct RtfStream : OLESTREAM {
    std::string text;
    bool failed = false;

    void AppendHex(const void* bytes, size_t count) {
        static constexpr char digits[] = "0123456789ABCDEF";
        if (count > (text.max_size() - text.size()) / 2) throw std::bad_alloc();
        auto* data = static_cast<const BYTE*>(bytes);
        for (size_t i = 0; i < count; ++i) {
            text.push_back(digits[data[i] >> 4]);
            text.push_back(digits[data[i] & 15]);
        }
    }

    static DWORD CALLBACK Put(LPOLESTREAM stream, const void* bytes, DWORD count) noexcept {
        auto& target = *static_cast<RtfStream*>(stream);
        try {
            target.AppendHex(bytes, count);
            return count;
        } catch (...) {
            target.failed = true;
            return 0;
        }
    }
};

HRESULT BuildClipboardRtf(IStorage* source, const std::vector<BYTE>& emf, const SIZEL& size, std::string& result) {
    if (emf.empty() || size.cx <= 0 || size.cy <= 0) return E_INVALIDARG;
    const auto width = std::to_string(MulDiv(size.cx, 1440, 2540));
    const auto height = std::to_string(MulDiv(size.cy, 1440, 2540));
    OLESTREAMVTBL table = { nullptr, RtfStream::Put };
    RtfStream stream;
    stream.lpstbl = &table;
    stream.text = "{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Arial;}}\\pard{\\object\\objemb\\objw" +
        width + "\\objh" + height + "{\\*\\objclass MolDesign.Document.1}{\\*\\objdata ";
    const auto start = stream.text.size();
    HRESULT hr = OleConvertIStorageToOLESTREAM(source, &stream);
    if (FAILED(hr)) return hr;
    if (stream.failed || stream.text.size() == start) return STG_E_WRITEFAULT;
    stream.text += "}{\\result{\\pict\\emfblip\\picw" + std::to_string(size.cx) +
        "\\pich" + std::to_string(size.cy) + "\\picwgoal" + width + "\\pichgoal" + height + " ";
    stream.AppendHex(emf.data(), emf.size());
    stream.text += "}}}}";
    result.swap(stream.text);
    return S_OK;
}

std::vector<FORMATETC> SupportedFormats() {
    return {
        { static_cast<CLIPFORMAT>(RegisterClipboardFormatW(L"Embed Source")), nullptr, DVASPECT_CONTENT, -1, TYMED_ISTORAGE },
        MakeFormat(L"Object Descriptor"),
        MakeFormat(L"KET"),
        { CF_METAFILEPICT, nullptr, DVASPECT_CONTENT, -1, TYMED_MFPICT },
        { CF_ENHMETAFILE, nullptr, DVASPECT_CONTENT, -1, TYMED_ENHMF }
    };
}

class CFormatEtcEnumerator final : public IEnumFORMATETC {
public:
    explicit CFormatEtcEnumerator(std::vector<FORMATETC> formats, size_t index = 0)
        : formats_(std::move(formats)), index_(index) {}

    STDMETHODIMP QueryInterface(REFIID iid, void** object) override {
        if (!object) return E_POINTER;
        *object = nullptr;
        if (iid == IID_IUnknown || iid == IID_IEnumFORMATETC) {
            *object = static_cast<IEnumFORMATETC*>(this);
            AddRef();
            return S_OK;
        }
        return E_NOINTERFACE;
    }

    STDMETHODIMP_(ULONG) AddRef() override {
        return static_cast<ULONG>(InterlockedIncrement(&referenceCount_));
    }

    STDMETHODIMP_(ULONG) Release() override {
        ULONG count = static_cast<ULONG>(InterlockedDecrement(&referenceCount_));
        if (count == 0) delete this;
        return count;
    }

    STDMETHODIMP Next(ULONG count, FORMATETC* output, ULONG* fetched) override {
        if (!output || (count > 1 && !fetched)) return E_POINTER;
        if (fetched) *fetched = 0;
        ULONG copied = 0;
        while (copied < count && index_ < formats_.size()) {
            output[copied] = formats_[index_++];
            output[copied].ptd = nullptr;
            ++copied;
        }
        if (fetched) *fetched = copied;
        return copied == count ? S_OK : S_FALSE;
    }

    STDMETHODIMP Skip(ULONG count) override {
        index_ += count;
        return index_ <= formats_.size() ? S_OK : S_FALSE;
    }

    STDMETHODIMP Reset() override {
        index_ = 0;
        return S_OK;
    }

    STDMETHODIMP Clone(IEnumFORMATETC** clone) override {
        if (!clone) return E_POINTER;
        *clone = new CFormatEtcEnumerator(formats_, index_);
        return *clone ? S_OK : E_OUTOFMEMORY;
    }

private:
    std::vector<FORMATETC> formats_;
    size_t index_;
    LONG referenceCount_ = 1;
};
}

COleObject::COleObject() {
    LogObject(L"object-constructor");
    InterlockedIncrement(&g_objectCount);
}

COleObject::~COleObject() {
    if (InterlockedDecrement(&g_objectCount) == 0 && g_mainThreadId != 0) {
        PostThreadMessageW(g_mainThreadId, WM_QUIT, 0, 0);
    }
}

HRESULT COleObject::FinalConstruct() {
    LogObject(L"final-construct-start");
    ket_ = kEmptyKet;
    HRESULT hr = CreateOleAdviseHolder(&oleAdviseHolder_);
    LogObject(L"create-ole-advise-holder", hr);
    if (FAILED(hr)) return hr;
    hr = CreateDataAdviseHolder(&dataAdviseHolder_);
    LogObject(L"create-data-advise-holder", hr);
    if (FAILED(hr)) return hr;
    hr = CreateDataCache(
        nullptr,
        CLSID_NULL,
        IID_IOleCache,
        reinterpret_cast<void**>(&cache_)
    );
    LogObject(L"create-data-cache", hr);
    return hr;
}

void COleObject::FinalRelease() {
    RevokeRunningObject();
    cache_.Release();
    storage_.Release();
    moniker_.Release();
    clientSite_.Release();
    oleAdviseHolder_.Release();
    dataAdviseHolder_.Release();
}

HRESULT COleObject::PrepareClipboardRtf() {
    // Called only on the transient /Copy object before OleSetClipboard.
    try {
        CComPtr<IStorage> storage;
        HRESULT hr = CreateEmbedStorage(&storage, ket_, emf_, extent_);
        if (FAILED(hr)) return hr;
        return BuildClipboardRtf(storage, emf_, extent_, clipboardRtf_);
    } catch (...) {
        return E_OUTOFMEMORY;
    }
}

void COleObject::SetContent(const std::string& ket, const std::vector<BYTE>& emf) {
    SIZEL extent = extent_;
    GetEmfExtent(emf, extent);
    CComCritSecLock<CComAutoCriticalSection> lock(contentMutex_);
    clipboardRtf_.clear();
    ket_ = ket;
    emf_ = emf;
    extent_ = extent;
    dirty_ = false;
}

std::string COleObject::GetKet() const {
    CComCritSecLock<CComAutoCriticalSection> lock(contentMutex_);
    return ket_;
}

namespace {
bool SameExtent(const SIZEL& first, const SIZEL& second) {
    return first.cx == second.cx && first.cy == second.cy;
}

struct ScaleRatio {
    std::uint64_t numerator;
    std::uint64_t denominator;

    bool operator<(const ScaleRatio& other) const {
        return numerator * other.denominator < other.numerator * denominator;
    }
};

LONG RoundScaledExtent(LONG natural, const ScaleRatio& scale) {
    const std::uint64_t product = natural * scale.numerator;
    const std::uint64_t rounded = product / scale.denominator +
        (product % scale.denominator >= (scale.denominator + 1) / 2 ? 1 : 0);
    return rounded <= (std::numeric_limits<LONG>::max)() ? static_cast<LONG>(rounded) : 0;
}

HRESULT GetWritebackExtent(
    const std::vector<BYTE>& previousEmf,
    const SIZEL& previousDisplay,
    const std::vector<BYTE>& newEmf,
    SIZEL& display
) {
    display = previousDisplay;
    if (newEmf.empty()) return S_OK;
    if (!GetEmfExtent(newEmf, display)) return E_INVALIDARG;

    SIZEL previousNatural = {};
    if (previousDisplay.cx <= 0 || previousDisplay.cy <= 0 ||
        !GetEmfExtent(previousEmf, previousNatural)) return S_OK;

    // Preserve the assigned extent when the natural frame size has not changed.
    if (SameExtent(display, previousNatural)) {
        display = previousDisplay;
        return S_OK;
    }

    // An observed positive size d at natural size n comes from [(2d-1)/(2n),
    // (2d+1)/(2n)). Each cross product fits in uint64_t for positive LONG inputs.
    const std::uint64_t width = previousDisplay.cx;
    const std::uint64_t height = previousDisplay.cy;
    const std::uint64_t twiceNaturalWidth = 2 * std::uint64_t(previousNatural.cx);
    const std::uint64_t twiceNaturalHeight = 2 * std::uint64_t(previousNatural.cy);
    const ScaleRatio widthLower = { 2 * width - 1, twiceNaturalWidth };
    const ScaleRatio heightLower = { 2 * height - 1, twiceNaturalHeight };
    const ScaleRatio widthUpper = { 2 * width + 1, twiceNaturalWidth };
    const ScaleRatio heightUpper = { 2 * height + 1, twiceNaturalHeight };
    const ScaleRatio lower = widthLower < heightLower ? heightLower : widthLower;
    const ScaleRatio upper = widthUpper < heightUpper ? widthUpper : heightUpper;
    if (!(lower < upper)) return S_OK;

    const bool useWidth = previousNatural.cx >= previousNatural.cy;
    ScaleRatio scale = useWidth ? ScaleRatio{ 2 * width, twiceNaturalWidth }
                                : ScaleRatio{ 2 * height, twiceNaturalHeight };
    if (scale < lower || !(scale < upper)) {
        // The mediant lies strictly between the limits and still scales a LONG in uint64_t.
        scale = { lower.numerator + upper.numerator, lower.denominator + upper.denominator };
    }
    display.cx = RoundScaledExtent(display.cx, scale);
    display.cy = RoundScaledExtent(display.cy, scale);
    return display.cx > 0 && display.cy > 0 ? S_OK : E_INVALIDARG;
}
}

HRESULT COleObject::CommitOleContent(const std::string& ket, const std::vector<BYTE>& emf) {
    if (containerClosed_) return OLE_E_NOTRUNNING;
    CComPtr<IOleClientSite> site = clientSite_;
    if (!site) return E_FAIL;

    std::string previousKet;
    std::vector<BYTE> previousEmf;
    SIZEL previousExtent = {};
    SIZEL display = {};
    bool previousDirty = false;
    {
        CComCritSecLock<CComAutoCriticalSection> lock(contentMutex_);
        const HRESULT hr = GetWritebackExtent(emf_, extent_, emf, display);
        if (FAILED(hr)) return hr;

        previousKet = ket_;
        previousEmf = emf_;
        previousExtent = extent_;
        previousDirty = dirty_;
        ket_ = ket;
        emf_ = emf;
        extent_ = display;
        dirty_ = true;
    }
    LogObject(L"commit-extent-cx", display.cx);
    LogObject(L"commit-extent-cy", display.cy);
    LogObject(L"commit-save-object-start");
    const HRESULT hr = site->SaveObject();
    LogObject(L"commit-save-object-complete", hr);
    if (FAILED(hr)) {
        CComCritSecLock<CComAutoCriticalSection> lock(contentMutex_);
        ket_ = std::move(previousKet);
        emf_ = std::move(previousEmf);
        extent_ = previousExtent;
        dirty_ = previousDirty;
        return hr;
    }
    // A successful SaveObject may already have changed host storage. Keep the
    // new content on subsequent failure and let the editor retry the writeback.
    const HRESULT layoutResult = site->RequestNewObjectLayout();
    LogObject(L"commit-request-layout", layoutResult);

    if (IsDirty() == S_OK) {
        // SetExtent can run inside the layout callback. Persist the assigned size
        // once without requesting layout again, before refreshing presentation.
        const HRESULT assignedResult = site->SaveObject();
        LogObject(L"commit-save-assigned-extent", assignedResult);
        if (FAILED(assignedResult)) {
            CComCritSecLock<CComAutoCriticalSection> lock(contentMutex_);
            dirty_ = true;
            return kOleCommitPresentationFailed;
        }
        if (IsDirty() == S_OK) return kOleCommitPresentationFailed;
    }

    HRESULT cacheResult = S_OK;
    if (cache_) {
        CComPtr<IOleCache2> cache2;
        cacheResult = cache_->QueryInterface(IID_IOleCache2, reinterpret_cast<void**>(&cache2));
        if (SUCCEEDED(cacheResult)) cacheResult = cache2->UpdateCache(this, UPDFCACHE_ALL, nullptr);
    }
    LogObject(L"commit-update-cache", cacheResult);

    const HRESULT dataResult = dataAdviseHolder_ ? dataAdviseHolder_->SendOnDataChange(this, 0, 0) : S_OK;
    LogObject(L"commit-data-change", dataResult);
    if (oleAdviseHolder_ && IsDirty() == S_FALSE) oleAdviseHolder_->SendOnSave();

    // E_NOTIMPL leaves the layout decision to the container's presentation update.
    if (FAILED(cacheResult) || cacheResult == CACHE_S_SOMECACHES_NOTUPDATED || FAILED(dataResult) ||
        (FAILED(layoutResult) && layoutResult != E_NOTIMPL) || IsDirty() == S_OK) {
        return kOleCommitPresentationFailed;
    }
    return S_OK;
}

HRESULT COleObject::SetEmfClipboard() {
    HRESULT hr = S_OK;
    STGMEDIUM emfMedium = {};
    HRESULT emfResult = SetEmfMedium(&emfMedium, emf_);
    if (FAILED(emfResult)) {
        hr = emfResult;
    } else if (SetClipboardData(CF_ENHMETAFILE, emfMedium.hEnhMetaFile) == nullptr) {
        DeleteEnhMetaFile(emfMedium.hEnhMetaFile);
        hr = HRESULT_FROM_WIN32(GetLastError());
    }

    if (SUCCEEDED(hr)) {
        STGMEDIUM pictureMedium = {};
        HRESULT pictureResult = SetMetafilePictMedium(&pictureMedium, extent_, emf_);
        if (FAILED(pictureResult)) {
            hr = pictureResult;
        } else if (SetClipboardData(CF_METAFILEPICT, pictureMedium.hMetaFilePict) == nullptr) {
            ReleaseStgMedium(&pictureMedium);
            hr = HRESULT_FROM_WIN32(GetLastError());
        }
    }
    return hr;
}

STDMETHODIMP COleObject::SetClientSite(IOleClientSite* clientSite) {
    LogObject(L"set-client-site");
    if (!clientSite || (clientSite_ && clientSite_ != clientSite)) metafileMapMode_ = MM_HIMETRIC;
    if (!clientSite && clientSite_) {
        RevokeRunningObject();
        clientSite_->OnShowWindow(FALSE);
    }
    clientSite_ = clientSite;
    containerClosed_ = clientSite_ == nullptr;
    if (containerClosed_) CloseOleSessions();
    return S_OK;
}

STDMETHODIMP COleObject::GetClientSite(IOleClientSite** clientSite) {
    if (!clientSite) return E_POINTER;
    *clientSite = clientSite_;
    if (*clientSite) (*clientSite)->AddRef();
    return S_OK;
}

STDMETHODIMP COleObject::SetHostNames(LPCOLESTR containerApp, LPCOLESTR) {
    LogObject(L"set-host-names");
    // Reopened slides can request only WMF. PowerPoint rejects a fixed-scale
    // picture during layout and keeps the old slide image despite saving the data.
    // Use the same scalable mapping for the WMF records and METAFILEPICT header.
    metafileMapMode_ = containerApp && _wcsicmp(containerApp, L"Microsoft PowerPoint") == 0
        ? MM_ANISOTROPIC : MM_HIMETRIC;
    return S_OK;
}

STDMETHODIMP COleObject::Close(DWORD saveOption) {
    LogObject(L"ole-close", static_cast<HRESULT>(saveOption));
    if (containerClosed_) return S_OK;
    bool isDirty = false;
    {
        CComCritSecLock<CComAutoCriticalSection> lock(contentMutex_);
        isDirty = dirty_;
    }
    if (saveOption == OLECLOSE_SAVEIFDIRTY && isDirty && clientSite_) {
        HRESULT hr = clientSite_->SaveObject();
        LogObject(L"ole-close-save-object", hr);
        if (FAILED(hr)) return hr;
        if (containerClosed_) return S_OK;
    }
    // A sink can re-enter Close while handling OnClose. Mark this activation
    // closed before calling out and keep the holder alive during notification.
    containerClosed_ = true;
    CComPtr<IOleAdviseHolder> closingSinks = oleAdviseHolder_;
    RevokeRunningObject();
    if (clientSite_) clientSite_->OnShowWindow(FALSE);
    CloseOleSessions();
    // WPS Writer keeps the old inline frame until OnClose even after it has
    // persisted the new extent. Send this once, also on discard, without saving.
    if (closingSinks) {
        const HRESULT notify = closingSinks->SendOnClose();
        LogObject(L"ole-notify-close", notify);
    }
    LogObject(L"ole-close-return");
    return S_OK;
}

STDMETHODIMP COleObject::SetMoniker(DWORD whichMoniker, IMoniker* moniker) {
    if (whichMoniker != OLEWHICHMK_CONTAINER) return E_INVALIDARG;
    RevokeRunningObject();
    moniker_ = moniker;
    return S_OK;
}

STDMETHODIMP COleObject::GetMoniker(DWORD assign, DWORD whichMoniker, IMoniker** moniker) {
    if (!moniker) return E_POINTER;
    if (whichMoniker == OLEWHICHMK_CONTAINER && moniker_) {
        *moniker = moniker_;
        (*moniker)->AddRef();
        return S_OK;
    }
    if (!clientSite_) return E_FAIL;
    return clientSite_->GetMoniker(assign, whichMoniker, moniker);
}

STDMETHODIMP COleObject::InitFromData(IDataObject*, BOOL, DWORD) {
    return E_NOTIMPL;
}

STDMETHODIMP COleObject::GetClipboardData(DWORD, IDataObject** dataObject) {
    if (!dataObject) return E_POINTER;
    return QueryInterface(IID_IDataObject, reinterpret_cast<void**>(dataObject));
}

HRESULT COleObject::RegisterRunningObject() {
    if (runningCookie_ != 0 || !clientSite_) return S_OK;
    CComPtr<IMoniker> moniker = moniker_;
    HRESULT hr = S_OK;
    if (!moniker) {
        hr = clientSite_->GetMoniker(
            OLEGETMONIKER_ONLYIFTHERE,
            OLEWHICHMK_CONTAINER,
            &moniker
        );
    }
    if (hr == E_NOTIMPL) return S_OK;
    if (FAILED(hr)) return hr;
    CComPtr<IRunningObjectTable> runningObjectTable;
    hr = GetRunningObjectTable(0, &runningObjectTable);
    if (FAILED(hr)) return hr;
    return runningObjectTable->Register(
        0,
        static_cast<IOleObject*>(this),
        moniker,
        &runningCookie_
    );
}

void COleObject::RevokeRunningObject() {
    if (runningCookie_ == 0) return;
    DWORD cookie = runningCookie_;
    runningCookie_ = 0;
    CComPtr<IRunningObjectTable> runningObjectTable;
    if (SUCCEEDED(GetRunningObjectTable(0, &runningObjectTable))) {
        runningObjectTable->Revoke(cookie);
    }
}

STDMETHODIMP COleObject::DoVerb(
    LONG verb,
    LPMSG,
    IOleClientSite* activeSite,
    LONG index,
    HWND,
    LPCRECT
) {
    LogObject(L"do-verb-start", static_cast<HRESULT>(verb));
    if (index != 0 && index != -1) return DV_E_LINDEX;
    if (verb == OLEIVERB_UIACTIVATE || verb == OLEIVERB_INPLACEACTIVATE) return E_NOTIMPL;
    if (verb < 0 && verb != OLEIVERB_OPEN && verb != OLEIVERB_SHOW) {
        return OLEOBJ_S_INVALIDVERB;
    }
    if (activeSite) {
        clientSite_ = activeSite;
        containerClosed_ = false;
    } else if (containerClosed_) {
        return OLE_E_NOTRUNNING;
    }
    HRESULT hr = StartOleSession();
    LogObject(L"do-verb-session", hr);
    if (SUCCEEDED(hr)) hr = RegisterRunningObject();
    if (SUCCEEDED(hr) && clientSite_) {
        clientSite_->OnShowWindow(TRUE);
    }
    return hr;
}

STDMETHODIMP COleObject::EnumVerbs(IEnumOLEVERB** enumVerbs) {
    return OleRegEnumVerbs(CLSID_MolDesignDocument, enumVerbs);
}

STDMETHODIMP COleObject::Update() {
    LogObject(L"ole-update");
    return S_OK;
}

STDMETHODIMP COleObject::IsUpToDate() {
    LogObject(L"ole-is-up-to-date");
    return S_OK;
}

STDMETHODIMP COleObject::GetUserClassID(CLSID* clsid) {
    if (!clsid) return E_POINTER;
    *clsid = CLSID_MolDesignDocument;
    return S_OK;
}

STDMETHODIMP COleObject::GetUserType(DWORD, LPOLESTR* userType) {
    if (!userType) return E_POINTER;
    *userType = CopyOleString(kMolDesignUserType);
    return *userType ? S_OK : E_OUTOFMEMORY;
}

STDMETHODIMP COleObject::SetExtent(DWORD drawAspect, LPSIZEL extent) {
    LogObject(L"set-extent");
    if (drawAspect != DVASPECT_CONTENT || !extent) return DV_E_DVASPECT;
    if (extent->cx <= 0 || extent->cy <= 0) return E_INVALIDARG;
    LogObject(L"set-extent-cx", extent->cx);
    LogObject(L"set-extent-cy", extent->cy);
    CComCritSecLock<CComAutoCriticalSection> lock(contentMutex_);
    if (!SameExtent(extent_, *extent)) {
        extent_ = *extent;
        if (clientSite_) dirty_ = true;
    }
    return S_OK;
}

STDMETHODIMP COleObject::GetExtent(DWORD drawAspect, LPSIZEL extent) {
    LogObject(L"get-extent");
    if (!extent) return E_POINTER;
    if (drawAspect != DVASPECT_CONTENT) return DV_E_DVASPECT;
    {
        CComCritSecLock<CComAutoCriticalSection> lock(contentMutex_);
        *extent = extent_;
    }
    LogObject(L"get-extent-cx", extent->cx);
    LogObject(L"get-extent-cy", extent->cy);
    return S_OK;
}

STDMETHODIMP COleObject::Advise(IAdviseSink* adviseSink, DWORD* connection) {
    if (!oleAdviseHolder_) return E_FAIL;
    return oleAdviseHolder_->Advise(adviseSink, connection);
}

STDMETHODIMP COleObject::Unadvise(DWORD connection) {
    return oleAdviseHolder_ ? oleAdviseHolder_->Unadvise(connection) : E_FAIL;
}

STDMETHODIMP COleObject::EnumAdvise(IEnumSTATDATA** enumAdvise) {
    return oleAdviseHolder_ ? oleAdviseHolder_->EnumAdvise(enumAdvise) : E_FAIL;
}

STDMETHODIMP COleObject::GetMiscStatus(DWORD aspect, DWORD* status) {
    if (!status) return E_POINTER;
    if (aspect != DVASPECT_CONTENT) return DV_E_DVASPECT;
    *status = OLEMISC_RECOMPOSEONRESIZE | OLEMISC_CANTLINKINSIDE | OLEMISC_NOUIACTIVATE;
    return S_OK;
}

STDMETHODIMP COleObject::SetColorScheme(LOGPALETTE*) {
    return E_NOTIMPL;
}

STDMETHODIMP COleObject::GetWindow(HWND* window) {
    if (!window) return E_POINTER;
    *window = nullptr;
    return E_NOTIMPL;
}

STDMETHODIMP COleObject::ContextSensitiveHelp(BOOL) {
    return E_NOTIMPL;
}

STDMETHODIMP COleObject::InPlaceDeactivate() {
    return Close(OLECLOSE_NOSAVE);
}

STDMETHODIMP COleObject::UIDeactivate() {
    return Close(OLECLOSE_NOSAVE);
}

STDMETHODIMP COleObject::SetObjectRects(LPCRECT, LPCRECT) {
    return E_NOTIMPL;
}

STDMETHODIMP COleObject::ReactivateAndUndo() {
    return E_NOTIMPL;
}

STDMETHODIMP COleObject::GetData(FORMATETC* format, STGMEDIUM* medium) {
    LogObject(L"get-data", format ? format->cfFormat : E_POINTER);
    if (!format || !medium) return E_POINTER;
    if (FAILED(QueryGetData(format))) return DV_E_FORMATETC;
    if (format->cfFormat == CF_ENHMETAFILE) return SetEmfMedium(medium, emf_);
    if (format->cfFormat == CF_METAFILEPICT) return SetMetafilePictMedium(medium, extent_, emf_, metafileMapMode_);
    if (format->cfFormat == RegisterClipboardFormatW(L"KET")) {
        return SetStringMedium(medium, ket_);
    }
    if (format->cfFormat == RegisterClipboardFormatW(L"Embed Source")) {
        return GetEmbedSource(medium, ket_, emf_, extent_);
    }
    if (format->cfFormat == RegisterClipboardFormatW(L"Rich Text Format")) {
        return SetStringMedium(medium, clipboardRtf_);
    }
    return GetObjectDescriptor(medium, extent_);
}

STDMETHODIMP COleObject::GetDataHere(FORMATETC*, STGMEDIUM*) {
    return E_NOTIMPL;
}

STDMETHODIMP COleObject::QueryGetData(FORMATETC* format) {
    if (!format) return E_POINTER;
    if (format->dwAspect == DVASPECT_CONTENT && format->lindex == -1) {
        if (format->cfFormat == CF_ENHMETAFILE && (format->tymed & TYMED_ENHMF)) return S_OK;
        if (format->cfFormat == CF_METAFILEPICT && (format->tymed & TYMED_MFPICT)) return S_OK;
        if (format->cfFormat == RegisterClipboardFormatW(L"Embed Source") && (format->tymed & TYMED_ISTORAGE)) return S_OK;
    }
    if (!clipboardRtf_.empty() && SameFormat(*format, MakeFormat(L"Rich Text Format"))) return S_OK;
    FORMATETC ket = MakeFormat(L"KET");
    FORMATETC descriptor = MakeFormat(L"Object Descriptor");
    return SameFormat(*format, ket) || SameFormat(*format, descriptor) ? S_OK : DV_E_FORMATETC;
}

STDMETHODIMP COleObject::GetCanonicalFormatEtc(FORMATETC* formatIn, FORMATETC* formatOut) {
    if (!formatIn || !formatOut) return E_POINTER;
    *formatOut = *formatIn;
    formatOut->ptd = nullptr;
    return DATA_S_SAMEFORMATETC;
}

STDMETHODIMP COleObject::SetData(FORMATETC*, STGMEDIUM*, BOOL) {
    return E_NOTIMPL;
}

STDMETHODIMP COleObject::EnumFormatEtc(DWORD direction, IEnumFORMATETC** enumFormat) {
    if (!enumFormat) return E_POINTER;
    if (direction != DATADIR_GET) return E_NOTIMPL;
    auto formats = SupportedFormats();
    // WPS Writer accepts the first usable format. A later RTF entry loses to EMF.
    if (!clipboardRtf_.empty()) formats.insert(formats.begin(), MakeFormat(L"Rich Text Format"));
    *enumFormat = new CFormatEtcEnumerator(std::move(formats));
    return *enumFormat ? S_OK : E_OUTOFMEMORY;
}

STDMETHODIMP COleObject::DAdvise(FORMATETC* format, DWORD flags, IAdviseSink* adviseSink, DWORD* connection) {
    if (!dataAdviseHolder_) return E_FAIL;
    return dataAdviseHolder_->Advise(this, format, flags, adviseSink, connection);
}

STDMETHODIMP COleObject::DUnadvise(DWORD connection) {
    return dataAdviseHolder_ ? dataAdviseHolder_->Unadvise(connection) : E_FAIL;
}

STDMETHODIMP COleObject::EnumDAdvise(IEnumSTATDATA** enumAdvise) {
    return dataAdviseHolder_ ? dataAdviseHolder_->EnumAdvise(enumAdvise) : E_FAIL;
}

STDMETHODIMP COleObject::GetClassID(CLSID* classId) {
    if (!classId) return E_POINTER;
    *classId = CLSID_MolDesignDocument;
    return S_OK;
}

STDMETHODIMP COleObject::IsDirty() {
    CComCritSecLock<CComAutoCriticalSection> lock(contentMutex_);
    return dirty_ ? S_OK : S_FALSE;
}

STDMETHODIMP COleObject::InitNew(IStorage* storage) {
    LogObject(L"persist-init-new");
    if (!storage) return E_POINTER;
    std::string ket;
    std::vector<BYTE> emf;
    SIZEL extent;
    {
        CComCritSecLock<CComAutoCriticalSection> lock(contentMutex_);
        ket = ket_;
        emf = emf_;
        extent = extent_;
    }
    HRESULT hr = WriteStorageContents(storage, ket, emf, nullptr);
    if (FAILED(hr)) return hr;
    storage_ = storage;
    {
        CComCritSecLock<CComAutoCriticalSection> lock(contentMutex_);
        dirty_ = false;
    }
    return S_OK;
}

STDMETHODIMP COleObject::Load(IStorage* storage) {
    LogObject(L"persist-load");
    if (!storage) return E_POINTER;
    std::string ket;
    std::vector<BYTE> emf;
    HRESULT hr = ReadKet(storage, ket);
    if (FAILED(hr)) return hr;
    if (FAILED(ReadEmf(storage, emf))) emf.clear();
    SIZEL extent = extent_;
    hr = ReadExtent(storage, extent);
    if (hr == STG_E_FILENOTFOUND) GetEmfExtent(emf, extent);
    else if (FAILED(hr)) return hr;
    LogObject(L"load-extent-cx", extent.cx);
    LogObject(L"load-extent-cy", extent.cy);
    storage_ = storage;
    {
        CComCritSecLock<CComAutoCriticalSection> lock(contentMutex_);
        ket_ = std::move(ket);
        emf_ = std::move(emf);
        extent_ = extent;
        dirty_ = false;
    }
    return S_OK;
}

STDMETHODIMP COleObject::Save(IStorage* storage, BOOL) {
    LogObject(L"persist-save-start");
    if (!storage) return E_POINTER;
    std::string ket;
    std::vector<BYTE> emf;
    SIZEL extent;
    {
        CComCritSecLock<CComAutoCriticalSection> lock(contentMutex_);
        ket = ket_;
        emf = emf_;
        extent = extent_;
    }
    HRESULT hr = WriteStorageContents(storage, ket, emf, &extent);
    LogObject(L"persist-save-contents", hr);
    if (FAILED(hr)) return hr;
    {
        CComCritSecLock<CComAutoCriticalSection> lock(contentMutex_);
        // The host can assign a different extent while storage calls are in flight.
        dirty_ = !SameExtent(extent_, extent) || ket_ != ket || emf_ != emf;
    }
    return S_OK;
}

STDMETHODIMP COleObject::SaveCompleted(IStorage* newStorage) {
    LogObject(L"persist-save-completed");
    storage_ = newStorage;
    return S_OK;
}

STDMETHODIMP COleObject::HandsOffStorage() {
    LogObject(L"persist-hands-off");
    storage_.Release();
    return S_OK;
}
