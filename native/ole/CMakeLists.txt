cmake_minimum_required(VERSION 3.24)
project(MolDesignOle LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")

add_library(moldesign-ole-core STATIC
  OleObject.cpp
  Registration.cpp
  StorageModel.cpp
  JsonRequest.cpp
  Rendering.cpp
  Session.cpp
)
target_include_directories(moldesign-ole-core PUBLIC ${CMAKE_CURRENT_SOURCE_DIR})
target_compile_options(moldesign-ole-core PUBLIC /utf-8)
target_compile_definitions(moldesign-ole-core PUBLIC UNICODE _UNICODE WIN32_LEAN_AND_MEAN NOMINMAX _WIN32_WINNT=0x0A00)
target_link_libraries(moldesign-ole-core PUBLIC ole32 oleaut32 uuid advapi32 user32 gdi32 shell32 crypt32)

add_executable(MolDesign.Ole WIN32 OleServer.cpp)
target_link_libraries(MolDesign.Ole PRIVATE moldesign-ole-core)

add_executable(MolDesign.OleSmokeTests tests/OleSmokeTests.cpp)
target_link_libraries(MolDesign.OleSmokeTests PRIVATE moldesign-ole-core)

add_executable(MolDesign.OleStorageInspect tests/StorageInspect.cpp)
target_link_libraries(MolDesign.OleStorageInspect PRIVATE moldesign-ole-core)

add_executable(MolDesign.OleClipboardRoundtrip tests/ClipboardRoundtrip.cpp)
target_link_libraries(MolDesign.OleClipboardRoundtrip PRIVATE moldesign-ole-core)

add_executable(MolDesign.OleStorageTransactionTests tests/StorageTransactionTests.cpp)
target_link_libraries(MolDesign.OleStorageTransactionTests PRIVATE moldesign-ole-core)

add_executable(MolDesign.OleObjectLifecycleTests tests/ObjectLifecycleTests.cpp)
target_link_libraries(MolDesign.OleObjectLifecycleTests PRIVATE moldesign-ole-core)
