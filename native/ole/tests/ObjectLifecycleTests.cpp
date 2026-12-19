#include <windows.h>
#include <ole2.h>
#include <initguid.h>
#include "../OleGuids.h"
#include "../OleObject.h"

#include <atlbase.h>
#include "../Rendering.h"
#include "../StorageModel.h"
#include <algorithm>
#include <cstddef>
#include <cstring>
#include <iostream>
#include <stdexcept>
#include <string>

volatile LONG g_objectCount = 0;
DWORD g_mainThreadId = 0;
CComModule g_module;

namespace {
class CTestClientSite final : public IOleClientSite {
public:
    STDMETHODIMP QueryInterface(REFIID iid, void** object) override {
        if (!object) return E_POINTER;
        *object = nullptr;
        if (iid == IID_IUnknown || iid == IID_IOleClientSite) {
            *object = static_cast<IOleClientSite*>(this);
            return S_OK;
        }
        return E_NOINTERFACE;
    }
    STDMETHODIMP_(ULONG) AddRef() override { return 1; }
    STDMETHODIMP_(ULONG) Release() override { return 1; }
    STDMETHODIMP SaveObject() override {
        ++saveCount;
        if (!persist || rejectSave || saveCount == rejectSaveNumber) return STG_E_MEDIUMFULL;
        if (rejectAfterKetWrite) {
            const HRESULT hr = WriteKet(storage, "partially written KET");
            return FAILED(hr) ? hr : STG_E_MEDIUMFULL;
        }
        HRESULT hr = persist->Save(storage, TRUE);
        if (SUCCEEDED(hr)) hr = storage->Commit(STGC_DEFAULT);
        if (SUCCEEDED(hr)) hr = persist->SaveCompleted(nullptr);
        return hr;
    }
    STDMETHODIMP GetMoniker(DWORD, DWORD, IMoniker**) override { return E_NOTIMPL; }
    STDMETHODIMP GetContainer(IOleContainer**) override { return E_NOTIMPL; }
    STDMETHODIMP ShowObject() override { return S_OK; }
    STDMETHODIMP OnShowWindow(BOOL) override { return S_OK; }
    STDMETHODIMP RequestNewObjectLayout() override {
        ++layoutCount;
        if (persist) persist->GetExtent(DVASPECT_CONTENT, &layoutExtent);
        lastLayoutResult = assignedExtent.cx > 0
            ? persist->SetExtent(DVASPECT_CONTENT, &assignedExtent) : E_NOTIMPL;
        return lastLayoutResult;
    }

    COleObject* persist = nullptr;
    IStorage* storage = nullptr;
    int layoutCount = 0;
    SIZEL layoutExtent = {};
    SIZEL assignedExtent = {};
    HRESULT lastLayoutResult = E_UNEXPECTED;

    int saveCount = 0;
    int rejectSaveNumber = 0;
    bool rejectSave = false;
    bool rejectAfterKetWrite = false;
};

class CTestAdviseSink final : public IAdviseSink {
public:
    STDMETHODIMP QueryInterface(REFIID iid, void** object) override {
        if (!object) return E_POINTER;
        *object = nullptr;
        if (iid != IID_IUnknown && iid != IID_IAdviseSink) return E_NOINTERFACE;
        *object = static_cast<IAdviseSink*>(this);
        return S_OK;
    }
    STDMETHODIMP_(ULONG) AddRef() override { return 1; }
    STDMETHODIMP_(ULONG) Release() override { return 1; }
    STDMETHODIMP_(void) OnDataChange(FORMATETC*, STGMEDIUM*) override { ++changes; }
    STDMETHODIMP_(void) OnViewChange(DWORD, LONG) override {}
    STDMETHODIMP_(void) OnRename(IMoniker*) override {}
    STDMETHODIMP_(void) OnSave() override { ++saves; }
    STDMETHODIMP_(void) OnClose() override {
        ++closes;
        if (observed) {
            observed->GetExtent(DVASPECT_CONTENT, &closedExtent);
            if (closes == 1) nestedClose = observed->Close(OLECLOSE_NOSAVE);
        }
    }

    IOleObject* observed = nullptr;
    SIZEL closedExtent = {};
    HRESULT nestedClose = E_FAIL;
    int closes = 0;

    int changes = 0;
    int saves = 0;
};

void Require(bool condition, const char* message) {
    if (!condition) throw std::runtime_error(message);
}

void RequireExtent(IOleObject* object, const SIZEL& expected, const char* message) {
    SIZEL actual = {};
    Require(SUCCEEDED(object->GetExtent(DVASPECT_CONTENT, &actual)), "GetExtent failed");
    std::cout << "  extent " << actual.cx << " x " << actual.cy << " HIMETRIC"
        << " (expected " << expected.cx << " x " << expected.cy << ")\n";
    Require(actual.cx == expected.cx && actual.cy == expected.cy, message);
}

std::vector<BYTE> DrawPreview(int width, int height) {
    HDC canvas = CreateEnhMetaFileW(nullptr, nullptr, nullptr, nullptr);
    Require(canvas != nullptr, "CreateEnhMetaFile failed");
    SelectObject(canvas, GetStockObject(HOLLOW_BRUSH));
    const BOOL drewRing = Ellipse(canvas, 0, 0, 18, 18);
    MoveToEx(canvas, 15, 15, nullptr);
    const BOOL drewBond = LineTo(canvas, width - 8, height - 8);
    const RECT endMark = { width - 9, height - 9, width, height };
    const BOOL drewEnd = FillRect(canvas, &endMark, static_cast<HBRUSH>(GetStockObject(BLACK_BRUSH)));
    HENHMETAFILE emf = CloseEnhMetaFile(canvas);
    Require(emf != nullptr, "CloseEnhMetaFile failed");
    std::vector<BYTE> bytes(GetEnhMetaFileBits(emf, 0, nullptr));
    const UINT copied = GetEnhMetaFileBits(emf, static_cast<UINT>(bytes.size()), bytes.data());
    DeleteEnhMetaFile(emf);
    Require(drewRing && drewBond && drewEnd && copied > 0 && copied == bytes.size(), "Could not draw test preview");
    return bytes;
}

struct InkBounds {
    RECT rect;
    int pixels;
};

InkBounds ReplayPreview(HENHMETAFILE emf, const RECT& target) {
    HDC screen = GetDC(nullptr);
    HDC canvas = CreateCompatibleDC(screen);
    HBITMAP bitmap = CreateCompatibleBitmap(screen, target.right, target.bottom);
    ReleaseDC(nullptr, screen);
    Require(canvas && bitmap, "Could not allocate preview canvas");
    HGDIOBJ previousBitmap = SelectObject(canvas, bitmap);
    PatBlt(canvas, 0, 0, target.right, target.bottom, WHITENESS);
    IntersectClipRect(canvas, target.left, target.top, target.right, target.bottom);
    const BOOL played = PlayEnhMetaFile(canvas, emf, &target);
    InkBounds ink = { { target.right, target.bottom, 0, 0 }, 0 };
    for (LONG y = target.top; y < target.bottom; ++y) {
        for (LONG x = target.left; x < target.right; ++x) {
            const COLORREF pixel = GetPixel(canvas, x, y);
            if (pixel == CLR_INVALID || pixel == RGB(255, 255, 255)) continue;
            ink.rect.left = (std::min)(ink.rect.left, x);
            ink.rect.top = (std::min)(ink.rect.top, y);
            ink.rect.right = (std::max)(ink.rect.right, x + 1);
            ink.rect.bottom = (std::max)(ink.rect.bottom, y + 1);
            ++ink.pixels;
        }
    }
    SelectObject(canvas, previousBitmap);
    DeleteObject(bitmap);
    DeleteDC(canvas);
    Require(played && ink.pixels > 0, "EMF playback did not draw");
    return ink;
}

void RequirePreview(IDataObject* object, const std::vector<BYTE>& naturalEmf, const SIZEL& display,
                    LONG mapMode = MM_HIMETRIC) {
    FORMATETC format = { CF_ENHMETAFILE, nullptr, DVASPECT_CONTENT, -1, TYMED_ENHMF };
    STGMEDIUM medium = {};
    Require(SUCCEEDED(object->GetData(&format, &medium)), "CF_ENHMETAFILE unavailable");
    HENHMETAFILE natural = SetEnhMetaFileBits(static_cast<UINT>(naturalEmf.size()), naturalEmf.data());
    Require(natural != nullptr, "Natural EMF unavailable");

    // Render to a display box with the object's proportions and room for both end marks.
    const LONG longest = (std::max)(display.cx, display.cy);
    const RECT target = { 0, 0, MulDiv(display.cx, 180, longest), MulDiv(display.cy, 180, longest) };
    const InkBounds expected = ReplayPreview(natural, target);
    const InkBounds actual = ReplayPreview(medium.hEnhMetaFile, target);
    DeleteEnhMetaFile(natural);
    ReleaseStgMedium(&medium);
    std::cout << "  ink [" << actual.rect.left << ',' << actual.rect.top << " .. "
        << actual.rect.right << ',' << actual.rect.bottom << "], " << actual.pixels << " pixels\n";
    Require(EqualRect(&actual.rect, &expected.rect) && actual.pixels == expected.pixels,
        "Preview does not draw the complete new figure inside the display box");

    format.cfFormat = CF_METAFILEPICT;
    format.tymed = TYMED_MFPICT;
    Require(SUCCEEDED(object->GetData(&format, &medium)), "CF_METAFILEPICT unavailable");
    const auto* picture = static_cast<const METAFILEPICT*>(GlobalLock(medium.hMetaFilePict));
    const bool matchesDisplay = picture && picture->xExt == display.cx && picture->yExt == display.cy;
    const bool matchesMode = picture && picture->mm == mapMode && picture->hMF;
    if (picture) GlobalUnlock(medium.hMetaFilePict);
    ReleaseStgMedium(&medium);
    Require(matchesDisplay, "METAFILEPICT does not carry the display extent");
    Require(matchesMode, "Wrong WMF mapping mode for the active host");
}

void RequireCachedEmf(IOleCache* cache, FORMATETC& format, const std::vector<BYTE>& expected) {
    CComQIPtr<IDataObject> cacheData(cache);
    STGMEDIUM medium = {};
    Require(cacheData && SUCCEEDED(cacheData->GetData(&format, &medium)), "Actual EMF cache slot is empty");
    const UINT size = GetEnhMetaFileBits(medium.hEnhMetaFile, 0, nullptr);
    std::vector<BYTE> cached(size);
    const UINT copied = GetEnhMetaFileBits(medium.hEnhMetaFile, size, cached.data());
    ReleaseStgMedium(&medium);
    Require(size > 0 && copied == size && cached == expected, "OLE cache contains a stale or altered EMF");
}

CComPtr<IOleObject> CreateObject(COleObject*& implementation) {
    CComObject<COleObject>* object = nullptr;
    Require(SUCCEEDED(CComObject<COleObject>::CreateInstance(&object)), "Object creation failed");
    implementation = object;
    return CComPtr<IOleObject>(object);
}

void RequireStored(IStorage* storage, const char* ket, const std::vector<BYTE>& emf, const SIZEL& extent) {
    std::string actualKet;
    std::vector<BYTE> actualEmf;
    SIZEL actualExtent = {};
    Require(SUCCEEDED(ReadKet(storage, actualKet)) && actualKet == ket, "Wrong persisted KET");
    Require(SUCCEEDED(ReadEmf(storage, actualEmf)) && actualEmf == emf,
        "Persisted EMF differs from the newly rendered natural frame and records");
    Require(SUCCEEDED(ReadExtent(storage, actualExtent)) &&
        actualExtent.cx == extent.cx && actualExtent.cy == extent.cy, "Wrong persisted display extent");
}

std::vector<CLIPFORMAT> EnumerateFormats(COleObject* object) {
    CComPtr<IEnumFORMATETC> formats;
    Require(SUCCEEDED(object->EnumFormatEtc(DATADIR_GET, &formats)), "No clipboard formats");
    std::vector<CLIPFORMAT> result;
    FORMATETC f = {};
    while (formats->Next(1, &f, nullptr) == S_OK) {
        Require(object->QueryGetData(&f) == S_OK, "Advertised format is not available");
        result.push_back(f.cfFormat);
    }
    return result;
}

void TestWriterClipboard() {
    auto emf = DrawPreview(144, 38);
    SIZEL size = {};
    Require(GetEmfExtent(emf, size), "No preview extent");
    COleObject* impl = nullptr;
    auto object = CreateObject(impl);
    const char* payload = "writer-{sample}\\text";
    impl->SetContent(payload, emf);
    Require(SUCCEEDED(impl->PrepareClipboardRtf()), "Could not serialize RTF object");
    CComPtr<IEnumFORMATETC> formats;
    Require(SUCCEEDED(impl->EnumFormatEtc(DATADIR_GET, &formats)), "No clipboard formats");
    FORMATETC format = {};
    Require(formats->Next(1, &format, nullptr) == S_OK &&
        format.cfFormat == RegisterClipboardFormatW(L"Rich Text Format"), "Writer must see RTF before images");
    const auto ring = ClipboardPresentation::ForPowerPoint({795, 709}, {1334, 1197});
    Require(ring.extent.cx == 1334 && ring.extent.cy == 1190, "Benzene must use one logical scale");
    const auto tall = ClipboardPresentation::ForPowerPoint({709, 795}, {1197, 1334});
    Require(tall.extent.cx == 1190 && tall.extent.cy == 1334, "Portrait scale changed");
    auto alternate = ClipboardPresentation::ForPowerPoint(size, {size.cx * 2, size.cy * 2 + 1});
    impl->SwapClipboardPresentation(alternate);
    SIZEL observed = {};
    Require(SUCCEEDED(impl->GetExtent(DVASPECT_CONTENT, &observed)) &&
        observed.cx == size.cx * 2 && observed.cy == size.cy * 2, "PowerPoint extent lost");
    Require(impl->QueryGetData(&format) == DV_E_FORMATETC, "PowerPoint must not select empty RTF");
    auto ppt = EnumerateFormats(impl);
    Require(!ppt.empty() && ppt.front() == RegisterClipboardFormatW(L"Embed Source"),
        "PowerPoint must have native storage first");
    Require(std::find(ppt.begin(), ppt.end(), format.cfFormat) == ppt.end(), "PowerPoint still offers RTF");
    impl->SwapClipboardPresentation(alternate);
    Require(SUCCEEDED(impl->GetExtent(DVASPECT_CONTENT, &observed)) &&
        observed.cx == size.cx && observed.cy == size.cy, "Writer extent not restored");
    auto writer = EnumerateFormats(impl);
    Require(writer.size() == ppt.size() + 1 && writer.front() == format.cfFormat &&
        std::equal(ppt.begin(), ppt.end(), writer.begin() + 1), "Lost Writer or native formats after switch");
    STGMEDIUM medium = {};
    Require(SUCCEEDED(impl->GetData(&format, &medium)) && medium.tymed == TYMED_HGLOBAL, "RTF unavailable");
    const char* text = static_cast<const char*>(GlobalLock(medium.hGlobal));
    Require(text != nullptr, "RTF unreadable");
    const std::string rtf(text);
    GlobalUnlock(medium.hGlobal);
    ReleaseStgMedium(&medium);
    const std::string dims = "\\objw" + std::to_string(MulDiv(size.cx, 1440, 2540)) +
        "\\objh" + std::to_string(MulDiv(size.cy, 1440, 2540));
    Require(rtf.find("\\objemb" + dims) != std::string::npos &&
        rtf.find("\\objclass MolDesign.Document.1") != std::string::npos &&
        rtf.find("\\result{\\pict\\emfblip") != std::string::npos &&
        rtf.find(payload) == std::string::npos, "Wrong RTF object class, dimensions or picture");

    // Open the embedded compound file independently of the native Embed Source path.
    const auto begin = rtf.find("D0CF11E0A1B11AE1", rtf.find("\\objdata "));
    const auto end = rtf.find('}', begin);
    Require(begin != std::string::npos && end != std::string::npos && (end - begin) % 2 == 0,
        "RTF contains no embedded storage");
    auto nibble = [](char c) {
        if (c >= '0' && c <= '9') return c - '0';
        Require(c >= 'A' && c <= 'F', "Bad hex");
        return c - 'A' + 10;
    };
    std::vector<BYTE> bytes;
    for (size_t i = begin; i < end; i += 2) {
        bytes.push_back(static_cast<BYTE>(nibble(rtf[i]) * 16 + nibble(rtf[i + 1])));
    }
    CComPtr<ILockBytes> buffer;
    CComPtr<IStorage> storage;
    ULONG written = 0;
    Require(SUCCEEDED(CreateILockBytesOnHGlobal(nullptr, TRUE, &buffer)) &&
        SUCCEEDED(buffer->WriteAt({}, bytes.data(), static_cast<ULONG>(bytes.size()), &written)) &&
        written == bytes.size(), "Failed to copy RTF storage");
    Require(SUCCEEDED(StgOpenStorageOnILockBytes(buffer, nullptr, STGM_READ | STGM_SHARE_EXCLUSIVE,
        nullptr, 0, &storage)), "RTF storage cannot be reopened");
    CLSID clsid = {};
    Require(SUCCEEDED(ReadClassStg(storage, &clsid)) && clsid == CLSID_MolDesignDocument, "Wrong RTF CLSID");
    RequireStored(storage, payload, emf, size);
    std::cout << "PASS: RTF embeds a readable MolDesign object and vector preview\n";
}

void TestWriteback(const char* name, int oldWidth, int oldHeight, int newWidth, int newHeight,
    int scale, bool testFailures = false
) {
    std::cout << name << '\n';
    const auto oldEmf = DrawPreview(oldWidth, oldHeight);
    const auto newEmf = DrawPreview(newWidth, newHeight);
    SIZEL naturalOld = {}, naturalNew = {};
    Require(GetEmfExtent(oldEmf, naturalOld) && GetEmfExtent(newEmf, naturalNew), "Missing natural extent");
    const SIZEL expected = { naturalNew.cx * scale, naturalNew.cy * scale };
    Require(expected.cx != naturalOld.cx * scale || expected.cy != naturalOld.cy * scale, "Fixture must resize");

    CComPtr<ILockBytes> bytes;
    CComPtr<IStorage> storage;
    Require(SUCCEEDED(CreateILockBytesOnHGlobal(nullptr, TRUE, &bytes)), "CreateILockBytes failed");
    Require(SUCCEEDED(StgCreateDocfileOnILockBytes(bytes,
        STGM_CREATE | STGM_READWRITE | STGM_SHARE_EXCLUSIVE, 0, &storage)), "Create storage failed");

    CTestClientSite site;
    COleObject* implementation = nullptr;
    CComPtr<IOleObject> object = CreateObject(implementation);
    site.persist = implementation;
    site.storage = storage;
    implementation->SetContent("old-ket", oldEmf);
    FORMATETC embed = { static_cast<CLIPFORMAT>(RegisterClipboardFormatW(L"Embed Source")), nullptr,
        DVASPECT_CONTENT, -1, TYMED_ISTORAGE };
    STGMEDIUM embedded = {};
    Require(SUCCEEDED(implementation->GetData(&embed, &embedded)), "Embed Source unavailable");
    Require(embedded.tymed == TYMED_ISTORAGE && embedded.pstg && !embedded.pUnkForRelease,
        "Embed Source must transfer a single storage reference");
    RequireStored(embedded.pstg, "old-ket", oldEmf, naturalOld);
    // Simulate a document pasted by an older version without a saved extent.
    HRESULT copyResult = embedded.pstg->CopyTo(0, nullptr, nullptr, storage);
    ReleaseStgMedium(&embedded);
    Require(SUCCEEDED(copyResult), "First-paste storage copy failed");
    Require(SUCCEEDED(storage->DestroyElement(L"MolDesign.Extent")), "Legacy fixture setup failed");
    SIZEL missingExtent = {};
    Require(ReadExtent(storage, missingExtent) == STG_E_FILENOTFOUND, "Legacy fixture must omit extent");
    Require(SUCCEEDED(implementation->Load(storage)), "Legacy Load failed");
    RequireExtent(object, naturalOld, "Legacy Load did not fall back to the preview frame");
    RequirePreview(implementation, oldEmf, naturalOld);

    SIZEL oldDisplay = { naturalOld.cx * scale, naturalOld.cy * scale };
    Require(SUCCEEDED(object->SetExtent(DVASPECT_CONTENT, &oldDisplay)), "SetExtent failed");
    Require(SUCCEEDED(object->SetClientSite(&site)), "SetClientSite failed");
    if (testFailures) {
        Require(SUCCEEDED(implementation->Save(storage, TRUE)), "Could not seed saved object for discard");
        Require(SUCCEEDED(object->Close(OLECLOSE_NOSAVE)), "Discard close failed");
        Require(site.saveCount == 0 && site.layoutCount == 0, "Discard invoked a host update");
        RequireStored(storage, "old-ket", oldEmf, oldDisplay);
        RequirePreview(implementation, oldEmf, oldDisplay);
        Require(SUCCEEDED(object->SetClientSite(&site)), "Could not reattach mock client site");
    }
    CComQIPtr<IOleCache> cache(object);
    FORMATETC presentation = { CF_ENHMETAFILE, nullptr, DVASPECT_CONTENT, -1, TYMED_ENHMF };
    DWORD connection = 0;
    Require(cache && SUCCEEDED(cache->Cache(&presentation, ADVFCACHE_ONSAVE, &connection)) && connection,
        "Could not create OLE presentation cache");
    Require(SUCCEEDED(implementation->CommitOleContent("new-ket", newEmf)), "Writeback failed");
    RequirePreview(implementation, newEmf, expected);
    RequireExtent(object, expected, "Writeback retained the old display extent");
    Require(site.layoutCount == 1 &&
        site.layoutExtent.cx == expected.cx && site.layoutExtent.cy == expected.cy &&
        site.lastLayoutResult == E_NOTIMPL, "Unsupported layout request did not receive the desired extent");
    RequireCachedEmf(cache, presentation, newEmf);
    RequireStored(storage, "new-ket", newEmf, expected);

    if (testFailures) {
        site.rejectSave = true;
        Require(implementation->CommitOleContent("rejected-ket", oldEmf) == STG_E_MEDIUMFULL,
            "Save failure was not propagated");
        Require(site.layoutCount == 1, "Rejected save requested a new layout");
        Require(implementation->GetKet() == "new-ket" && implementation->IsDirty() == S_FALSE,
            "Rejected save did not restore the in-memory content and dirty flag");
        RequireExtent(object, expected, "Rejected save changed the display extent");
        RequirePreview(implementation, newEmf, expected);
        RequireStored(storage, "new-ket", newEmf, expected);

        site.rejectSave = false;
        site.rejectAfterKetWrite = true;
        Require(implementation->CommitOleContent("partially rejected", oldEmf) == STG_E_MEDIUMFULL,
            "Failure after a host storage write was not propagated");
        Require(implementation->GetKet() == "new-ket", "Partial host write replaced memory rollback state");
        RequireExtent(object, expected, "Partial host write changed the rolled-back memory extent");
        RequireStored(storage, "partially written KET", newEmf, expected);
        Require(site.layoutCount == 1, "Failed SaveObject issued a layout request");

        site.rejectAfterKetWrite = false;
        Require(SUCCEEDED(implementation->CommitOleContent("new-ket", newEmf)), "Retry did not repair the test storage");
        RequireStored(storage, "new-ket", newEmf, expected);
    }

    const int savesBeforeClose = site.saveCount;
    Require(SUCCEEDED(object->Close(OLECLOSE_NOSAVE)), "Close without saving failed");
    Require(site.saveCount == savesBeforeClose, "Close without saving called SaveObject");
    RequireStored(storage, "new-ket", newEmf, expected);
    cache.Release();
    site.persist = nullptr;
    object.Release();
    storage.Release();
    Require(SUCCEEDED(StgOpenStorageOnILockBytes(bytes, nullptr,
        STGM_READWRITE | STGM_SHARE_EXCLUSIVE, nullptr, 0, &storage)), "Reopen storage failed");
    object = CreateObject(implementation);
    Require(SUCCEEDED(implementation->Load(storage)), "Reopened object could not load");
    Require(implementation->GetKet() == "new-ket", "Reopened object has old KET");
    RequireExtent(object, expected, "Reopened object has old display extent");
    RequirePreview(implementation, newEmf, expected);

    // After reopening a PPTX, PowerPoint can subscribe to CF_METAFILEPICT alone.
    site.persist = implementation;
    site.storage = storage;
    Require(SUCCEEDED(object->SetClientSite(&site)) &&
        SUCCEEDED(object->SetHostNames(L"Microsoft PowerPoint", L"Slide 1")), "PowerPoint activation failed");
    RequirePreview(implementation, newEmf, expected, MM_ANISOTROPIC);
    Require(SUCCEEDED(implementation->CommitOleContent("second-edit", oldEmf)), "Second edit failed");
    RequirePreview(implementation, oldEmf, oldDisplay, MM_ANISOTROPIC);
    RequireStored(storage, "second-edit", oldEmf, oldDisplay);
    Require(SUCCEEDED(object->SetClientSite(nullptr)), "Could not detach PowerPoint");
    RequirePreview(implementation, oldEmf, oldDisplay);
    for (auto host : { L"Microsoft Word", L"WPS Presentation", L"WPS Writer" }) {
        Require(SUCCEEDED(object->SetHostNames(host, L"Microsoft PowerPoint")), "Host switch failed");
        RequirePreview(implementation, oldEmf, oldDisplay);
    }
}

std::vector<BYTE> PreviewWithFrame(SIZEL extent) {
    auto bytes = DrawPreview(24, 24);
    const RECTL frame = { 0, 0, extent.cx, extent.cy };
    std::memcpy(bytes.data() + offsetof(ENHMETAHEADER, rclFrame), &frame, sizeof(frame));
    return bytes;
}

void TestInlineCloseNotification() {
    CTestClientSite site;
    CTestAdviseSink sink;
    CComPtr<ILockBytes> bytes;
    CComPtr<IStorage> storage;
    Require(SUCCEEDED(CreateILockBytesOnHGlobal(nullptr, TRUE, &bytes)) &&
        SUCCEEDED(StgCreateDocfileOnILockBytes(bytes, STGM_CREATE | STGM_READWRITE | STGM_SHARE_EXCLUSIVE,
            0, &storage)), "Could not create inline storage");
    COleObject* impl = nullptr;
    CComPtr<IOleObject> object = CreateObject(impl);
    site.persist = impl;
    site.storage = storage;
    sink.observed = object;
    DWORD cookie = 0;
    impl->SetContent("before", PreviewWithFrame({797, 1255}));
    Require(SUCCEEDED(object->SetClientSite(&site)) && SUCCEEDED(object->Advise(&sink, &cookie)),
        "Inline subscription failed");
    Require(SUCCEEDED(impl->CommitOleContent("after", PreviewWithFrame({2977, 2371}))) &&
        site.lastLayoutResult == E_NOTIMPL && sink.saves == 1 && sink.closes == 0,
        "Commit must save without closing");
    Require(SUCCEEDED(object->Close(OLECLOSE_NOSAVE)) && sink.closes == 1 &&
        sink.closedExtent.cx == 2977 && sink.closedExtent.cy == 2371 && sink.nestedClose == S_OK,
        "Writer needs one OnClose with the new extent, even with reentry");
    Require(SUCCEEDED(object->Close(OLECLOSE_NOSAVE)) && sink.closes == 1,
        "Duplicate close notification");
    Require(SUCCEEDED(object->SetClientSite(&site)), "Reactivation failed");
    SIZEL resized = { 3100, 2550 };
    Require(SUCCEEDED(object->SetExtent(DVASPECT_CONTENT, &resized)), "Resize failed");
    site.rejectSave = true;
    Require(object->Close(OLECLOSE_SAVEIFDIRTY) == STG_E_MEDIUMFULL && sink.closes == 1,
        "Failed save must leave the editor open");
    const int saves = site.saveCount;
    Require(SUCCEEDED(object->Close(OLECLOSE_NOSAVE)) && sink.closes == 2 &&
        site.saveCount == saves && sink.saves == 1, "Discard must only close");
    Require(SUCCEEDED(object->Unadvise(cookie)), "Unadvise after close failed");
}

void TestRoundedExtentAndRetry() {
    std::cout << "rounded uniform scale, cache failure, same-content retry and layout callback\n";
    const auto oldEmf = PreviewWithFrame({ 2436, 857 });
    const auto newEmf = PreviewWithFrame({ 502, 2001 });
    CComPtr<ILockBytes> bytes;
    CComPtr<IStorage> storage;
    Require(SUCCEEDED(CreateILockBytesOnHGlobal(nullptr, TRUE, &bytes)), "CreateILockBytes failed");
    Require(SUCCEEDED(StgCreateDocfileOnILockBytes(bytes,
        STGM_CREATE | STGM_READWRITE | STGM_SHARE_EXCLUSIVE, 0, &storage)), "Create storage failed");

    CTestClientSite site;
    CTestAdviseSink sink;
    COleObject* implementation = nullptr;
    CComPtr<IOleObject> object = CreateObject(implementation);
    site.persist = implementation;
    site.storage = storage;
    implementation->SetContent("old-ket", oldEmf);
    Require(SUCCEEDED(object->SetClientSite(&site)), "SetClientSite failed");
    CComQIPtr<IOleCache> cache(object);
    FORMATETC presentation = { CF_ENHMETAFILE, nullptr, DVASPECT_CONTENT, -1, TYMED_ENHMF };
    DWORD connection = 0;
    Require(cache && SUCCEEDED(cache->Cache(&presentation, ADVFCACHE_ONSAVE, &connection)) && connection,
        "Could not create EMF cache entry");
    Require(SUCCEEDED(cache->InitCache(implementation)), "Could not seed old EMF in cache");
    RequireCachedEmf(cache, presentation, oldEmf);

    SIZEL oldDisplay = { 3483, 1226 };
    Require(SUCCEEDED(object->SetExtent(DVASPECT_CONTENT, &oldDisplay)), "SetExtent at 143% failed");
    Require(SUCCEEDED(implementation->CommitOleContent("143-percent", newEmf)), "143% writeback failed");
    RequireExtent(object, { 718, 2861 }, "143% scale was lost at the rounding boundary");
    RequireStored(storage, "143-percent", newEmf, { 718, 2861 });
    RequireCachedEmf(cache, presentation, newEmf);
    Require(SUCCEEDED(cache->Uncache(connection)), "Could not remove EMF for DIB-only failure test");

    implementation->SetContent("old-ket", oldEmf);
    oldDisplay = { 3045, 1071 };
    Require(SUCCEEDED(object->SetExtent(DVASPECT_CONTENT, &oldDisplay)), "SetExtent at 125% failed");
    Require(SUCCEEDED(implementation->Save(storage, TRUE)), "Seeding scaled object failed");
    DWORD dataAdvice = 0, saveAdvice = 0;
    Require(SUCCEEDED(implementation->DAdvise(&presentation, ADVF_NODATA, &sink, &dataAdvice)) &&
        SUCCEEDED(object->Advise(&sink, &saveAdvice)), "Could not register notifications");

    FORMATETC unsupported = { CF_DIB, nullptr, DVASPECT_CONTENT, -1, TYMED_HGLOBAL };
    DWORD unsupportedConnection = 0;
    Require(cache && SUCCEEDED(cache->Cache(&unsupported, ADVFCACHE_ONSAVE, &unsupportedConnection)) &&
        unsupportedConnection, "Could not create unsupported DIB cache entry");

    // Keep this test source compilable against the pre-fix server.
    constexpr HRESULT presentationFailed = MAKE_HRESULT(SEVERITY_ERROR, FACILITY_ITF, 0x201);
    const SIZEL scaled = { 628, 2501 };
    const int savesBeforeFailure = site.saveCount;
    const int layoutsBeforeFailure = site.layoutCount;
    Require(implementation->CommitOleContent("same-ket", newEmf) == presentationFailed,
        "Cache failure did not return the post-save presentation HRESULT");
    Require(site.saveCount == savesBeforeFailure + 1 && site.layoutCount == layoutsBeforeFailure + 1 &&
        site.lastLayoutResult == E_NOTIMPL, "Wrong host calls on cache failure");
    Require(sink.changes == 1 && sink.saves == 1, "Cache failure suppressed notifications of the accepted save");
    Require(implementation->GetKet() == "same-ket" && implementation->IsDirty() == S_FALSE,
        "Cache failure restored content or dirtied the accepted save");
    RequireExtent(object, scaled, "125% initial commit got the wrong extent");
    RequireStored(storage, "same-ket", newEmf, scaled);

    Require(implementation->CommitOleContent("same-ket", newEmf) == presentationFailed,
        "A retry reported success while the DIB cache was still unavailable");
    RequireExtent(object, scaled, "Identical failed retry changed the display extent");
    RequireStored(storage, "same-ket", newEmf, scaled);

    Require(SUCCEEDED(cache->Uncache(unsupportedConnection)), "Could not remove unsupported DIB cache entry");
    Require(SUCCEEDED(cache->Cache(&presentation, ADVFCACHE_ONSAVE, &connection)) && connection,
        "Could not restore EMF cache entry");
    Require(SUCCEEDED(implementation->CommitOleContent("same-ket", newEmf)), "Same-input retry failed");
    RequireExtent(object, scaled, "Successful retry changed the display extent");
    RequireStored(storage, "same-ket", newEmf, scaled);
    RequireCachedEmf(cache, presentation, newEmf);
    for (const char* ket : { "same-frame-1", "same-frame-2" }) {
        Require(SUCCEEDED(implementation->CommitOleContent(ket, newEmf)), "Same-frame writeback failed");
        RequireExtent(object, scaled, "Same-frame edit drifted");
        RequireStored(storage, ket, newEmf, scaled);
    }

    // The host assigns a different extent from inside RequestNewObjectLayout.
    site.assignedExtent = { 812, 3202 };
    const int savesBeforeLayout = site.saveCount;
    const int layoutsBeforeLayout = site.layoutCount;
    const int changesBeforeLayout = sink.changes;
    const int notificationsBeforeLayout = sink.saves;
    Require(SUCCEEDED(implementation->CommitOleContent("assigned-ket", newEmf)), "Layout writeback failed");
    Require(site.saveCount == savesBeforeLayout + 2 && site.layoutCount == layoutsBeforeLayout + 1 &&
        site.lastLayoutResult == S_OK, "Layout extent was not saved once after the callback");
    Require(sink.changes == changesBeforeLayout + 1 && sink.saves == notificationsBeforeLayout + 1,
        "Extent reconciliation duplicated or skipped notification");
    RequireExtent(object, site.assignedExtent, "Assigned extent was not kept in memory");
    RequireStored(storage, "assigned-ket", newEmf, site.assignedExtent);
    RequireCachedEmf(cache, presentation, newEmf);
    Require(implementation->IsDirty() == S_FALSE, "Successful follow-up save left the object dirty");

    const SIZEL lastSavedExtent = site.assignedExtent;
    site.assignedExtent = { 840, 3290 };
    const int layoutsBeforeFailedFollowUp = site.layoutCount;
    const int changesBeforeFailedFollowUp = sink.changes;
    const int notificationsBeforeFailedFollowUp = sink.saves;
    site.rejectSaveNumber = site.saveCount + 2;
    Require(implementation->CommitOleContent("follow-up-failure-ket", newEmf) == presentationFailed,
        "Follow-up save failure lost the post-save HRESULT");
    Require(site.saveCount == site.rejectSaveNumber && site.layoutCount == layoutsBeforeFailedFollowUp + 1,
        "Failed follow-up attempted another save or layout");
    Require(sink.changes == changesBeforeFailedFollowUp && sink.saves == notificationsBeforeFailedFollowUp,
        "Failed follow-up notified the host before the assigned extent was saved");
    Require(implementation->IsDirty() == S_OK, "Failed follow-up save cleared the pending extent");
    RequireExtent(object, site.assignedExtent, "Failed follow-up discarded the host's assigned extent");
    RequireStored(storage, "follow-up-failure-ket", newEmf, lastSavedExtent);
    Require(SUCCEEDED(implementation->CommitOleContent("follow-up-failure-ket", newEmf)),
        "Retry did not persist the assigned extent");
    RequireStored(storage, "follow-up-failure-ket", newEmf, site.assignedExtent);
    Require(site.saveCount == site.rejectSaveNumber + 1, "Identical retry performed an unnecessary follow-up save");
    Require(implementation->IsDirty() == S_FALSE, "Reconciled extent continued to report dirty");

    Require(SUCCEEDED(implementation->DUnadvise(dataAdvice)) && SUCCEEDED(object->Unadvise(saveAdvice)),
        "Unadvise failed");
    cache.Release();
    site.persist = nullptr;
    object.Release();
    storage.Release();
    Require(SUCCEEDED(StgOpenStorageOnILockBytes(bytes, nullptr,
        STGM_READWRITE | STGM_SHARE_EXCLUSIVE, nullptr, 0, &storage)), "Reopen assigned storage failed");
    object = CreateObject(implementation);
    Require(SUCCEEDED(implementation->Load(storage)), "Could not load assigned storage");
    RequireExtent(object, site.assignedExtent, "Reopened extent differed from assigned extent");
    Require(implementation->GetKet() == "follow-up-failure-ket", "Reopened KET differed");
}
}

int main() {
    HRESULT hr = OleInitialize(nullptr);
    if (FAILED(hr)) return 1;
    try {
        TestWriterClipboard();
        TestWriteback("horizontal to vertical", 144, 38, 38, 144, 1, true);
        TestWriteback("small to large", 40, 28, 144, 104, 1);
        TestWriteback("large to small", 144, 104, 40, 28, 1);
        TestWriteback("host-provided uniform scale", 144, 38, 38, 144, 2);
        TestRoundedExtentAndRetry();
        TestInlineCloseNotification();
        CComObject<COleObject>* object = new CComObject<COleObject>();
        Require(object != nullptr, "Object allocation failed");
        object->AddRef();
        CTestClientSite clientSite;
        std::vector<BYTE> emf(sizeof(ENHMETAHEADER));
        auto* header = reinterpret_cast<ENHMETAHEADER*>(emf.data());
        header->iType = EMR_HEADER;
        header->nSize = sizeof(ENHMETAHEADER);
        header->rclBounds = { 0, 0, 199, 99 };
        header->rclFrame = { 0, 0, 20000, 10000 };
        header->dSignature = ENHMETA_SIGNATURE;
        header->nBytes = sizeof(ENHMETAHEADER);
        header->nRecords = 1;
        header->szlDevice = { 2000, 1000 };
        SIZEL extent = {};
        Require(GetEmfExtent(emf, extent), "EMF extent parsing failed");
        Require(extent.cx == 20000 && extent.cy == 10000, "EMF aspect ratio was not preserved");
        SIZEL svgExtent = {};
        Require(GetSvgExtent("<svg height=\"31.5\" width=\"110.01246929168701\"></svg>", svgExtent), "SVG extent parsing failed");
        Require(svgExtent.cx == 2911 && svgExtent.cy == 833, "SVG 96 DPI conversion failed");
        Require(GetSvgExtent("<?xml version='1.0'?><svg width='96' height='48'></svg>", svgExtent), "SVG XML/single-quote parsing failed");
        Require(svgExtent.cx == 2540 && svgExtent.cy == 1270, "SVG XML/single-quote extent failed");
        header->rclFrame = { 0, 0, 0, 0 };
        header->szlDevice = { 2000, 1000 };
        header->szlMillimeters = { 200, 100 };
        Require(GetEmfExtent(emf, extent), "EMF fallback extent parsing failed");
        Require(extent.cx == 2000 && extent.cy == 1000, "EMF fallback unit conversion failed");
        header->rclFrame = { 0, 0, 20000, 10000 };
        object->SetContent("old-ket", emf);
        Require(SUCCEEDED(object->GetExtent(DVASPECT_CONTENT, &extent)), "GetExtent failed");
        Require(extent.cx == 20000 && extent.cy == 10000, "Object extent does not match EMF");
        Require(SUCCEEDED(object->SetClientSite(&clientSite)), "SetClientSite failed");
        hr = object->CommitOleContent("new-ket", {});
        Require(hr == STG_E_MEDIUMFULL, "Save failure was not propagated");
        Require(object->GetKet() == "old-ket", "KET rollback failed");
        Require(SUCCEEDED(object->GetExtent(DVASPECT_CONTENT, &extent)), "GetExtent after rollback failed");
        Require(extent.cx == 20000 && extent.cy == 10000, "Extent rollback failed");
        const int saveCount = clientSite.saveCount;
        Require(SUCCEEDED(object->Close(OLECLOSE_NOSAVE)), "Close failed");
        hr = object->CommitOleContent("closed-ket", {});
        Require(hr == OLE_E_NOTRUNNING, "Closed container accepted a commit");
        Require(clientSite.saveCount == saveCount, "Closed container invoked SaveObject");
        object->Release();
        std::cout << "PASS: writeback geometry, persisted previews, rollback and closed-container guard\n";
    } catch (const std::exception& error) {
        std::cerr << "FAIL: " << error.what() << '\n';
        OleUninitialize();
        return 1;
    }
    OleUninitialize();
    return 0;
}
