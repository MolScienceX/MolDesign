#pragma once

#include <objidl.h>
#include <string>
#include <vector>

HRESULT ReadKet(IStorage* storage, std::string& ket);
HRESULT WriteKet(IStorage* storage, const std::string& ket);
HRESULT ReadEmf(IStorage* storage, std::vector<BYTE>& emf);
HRESULT WriteEmf(IStorage* storage, const std::vector<BYTE>& emf);
HRESULT ReadExtent(IStorage* storage, SIZEL& extent);
HRESULT WriteExtent(IStorage* storage, const SIZEL& extent);
HRESULT WriteStorageContents(IStorage* storage, const std::string& ket, const std::vector<BYTE>& emf, const SIZEL* extent);
