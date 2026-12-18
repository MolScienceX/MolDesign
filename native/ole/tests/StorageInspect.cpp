#include <windows.h>
#include <ole2.h>
#include <initguid.h>
#include "../OleGuids.h"
#include "../StorageModel.h"

#include <atlbase.h>
#include <iostream>
#include <fstream>

int wmain(int argc, wchar_t** argv) {
    if (argc != 2 && argc != 3) return 2;
    HRESULT hr = OleInitialize(nullptr);
    if (FAILED(hr)) return 1;
    CComPtr<IStorage> storage;
    hr = StgOpenStorage(
        argv[1],
        nullptr,
        STGM_READ | STGM_SHARE_EXCLUSIVE,
        nullptr,
        0,
        &storage
    );
    if (FAILED(hr)) {
        std::cerr << "StgOpenStorage failed: " << std::hex << hr << '\n';
        OleUninitialize();
        return 1;
    }
    CLSID clsid = {};
    hr = ReadClassStg(storage, &clsid);
    if (FAILED(hr) || clsid != CLSID_MolDesignDocument) {
        std::cerr << "Unexpected embedded CLSID: " << std::hex << hr << '\n';
        OleUninitialize();
        return 1;
    }
    std::vector<BYTE> emf;
    hr = ReadEmf(storage, emf);
    if (FAILED(hr) || emf.empty()) {
        std::cerr << "ReadEmf failed: " << std::hex << hr << '\n';
        OleUninitialize();
        return 1;
    }
    if (argc == 3) {
        std::ofstream output(argv[2], std::ios::binary | std::ios::trunc);
        output.write(reinterpret_cast<const char*>(emf.data()), static_cast<std::streamsize>(emf.size()));
        if (!output) {
            std::cerr << "EMF output failed\n";
            OleUninitialize();
            return 1;
        }
    }
    std::string ket;
    hr = ReadKet(storage, ket);
    if (FAILED(hr)) {
        std::cerr << "ReadKet failed: " << std::hex << hr << '\n';
        OleUninitialize();
        return 1;
    }
    std::cout << ket << '\n';
    OleUninitialize();
    return 0;
}
