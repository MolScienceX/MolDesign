#pragma once

#include <windows.h>
#include <string>
#include <vector>

bool GetEmfExtent(const std::vector<BYTE>& emf, SIZEL& extent);
bool GetSvgExtent(const std::string& svg, SIZEL& extent);
HRESULT RenderSvgToEmf(const std::string& svg, std::vector<BYTE>& emf);
