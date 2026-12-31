# Microtone desktop, Qt build (item 336): the web app in ../microtone-worker
# inside a QtWebEngine (Chromium) window, served by the shell itself from a
# loopback HTTP server. See README.md.
cmake_minimum_required(VERSION 3.21)

# The app's version is the web app's: microtone-worker/package.json.
file(READ "${CMAKE_CURRENT_SOURCE_DIR}/../microtone-worker/package.json" MICROTONE_PACKAGE_JSON)
string(JSON MICROTONE_VERSION GET "${MICROTONE_PACKAGE_JSON}" version)

# macOS: Qt 6.8's own floor. Before project(), or it does not take.
set(CMAKE_OSX_DEPLOYMENT_TARGET "13.0" CACHE STRING "The oldest macOS the build runs on (Qt 6.11's floor)")

project(microtone-desktop VERSION ${MICROTONE_VERSION} LANGUAGES C CXX)
if(WIN32)
  enable_language(RC)  # src/microtone.rc.in
endif()

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# 6.11: earlier QtWebEngine draws a dropdown's list at the wrong scale on a
# fractional Wayland desktop, and cannot draw it in the page (README, "The
# Linux packages"). Every platform builds with the same Qt.
find_package(Qt6 6.11 REQUIRED COMPONENTS Core Gui Widgets Network HttpServer WebSockets WebEngineCore WebEngineWidgets)
if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
  find_package(Qt6 REQUIRED COMPONENTS DBus)  # RealtimeKit (nativeaudio.cpp)
endif()
find_package(Threads REQUIRED)
qt_standard_project_setup()

# Qt 6.8.3's FindWrapOpenGL links Apple's AGL framework, which the macOS 26 SDK
# (Xcode 26) no longer has: "ld: framework 'AGL' not found". Nothing here uses
# AGL, so it comes off the link (later Qt releases dropped it themselves).
if(APPLE AND TARGET WrapOpenGL::WrapOpenGL)
  get_target_property(_mt_gl WrapOpenGL::WrapOpenGL INTERFACE_LINK_LIBRARIES)
  if(_mt_gl)
    list(FILTER _mt_gl EXCLUDE REGEX "AGL")
    set_target_properties(WrapOpenGL::WrapOpenGL PROPERTIES INTERFACE_LINK_LIBRARIES "${_mt_gl}")
  endif()
endif()

# Windows: debug information in the release build too. microtone.pdb ships
# beside the exe, so a crash report (src/crashlog.c) names its frames; /FS
# because Ninja's parallel compiles share a target's .pdb.
if(MSVC)
  add_compile_options($<$<CONFIG:Release>:/Zi> $<$<CONFIG:Release>:/FS>)
  add_link_options($<$<CONFIG:Release>:/DEBUG> $<$<CONFIG:Release>:/OPT:REF> $<$<CONFIG:Release>:/OPT:ICF>)
endif()

# ── the engine, native: the same C the web build compiles to WebAssembly
# (core/engine/c), with the same flags that make it the same bits — no
# contracted multiply-adds, never -ffast-math (CLAUDE.md, "The C engine") —
# plus the host's engine side (src/enginehost.c). wasm_parts.c is the tests'.
set(ENGINE_C ${CMAKE_CURRENT_SOURCE_DIR}/../core/engine/c)
file(GLOB ENGINE_SOURCES CONFIGURE_DEPENDS ${ENGINE_C}/src/*.c)
list(FILTER ENGINE_SOURCES EXCLUDE REGEX "wasm_parts\\.c$")
add_library(taudengine STATIC ${ENGINE_SOURCES} src/enginehost.c)
# Not Qt (qt_standard_project_setup turns moc on for every target).
set_target_properties(taudengine PROPERTIES AUTOMOC OFF)
target_include_directories(taudengine PUBLIC ${ENGINE_C}/include PRIVATE ${ENGINE_C}/src)
set_target_properties(taudengine PROPERTIES C_STANDARD 99 C_STANDARD_REQUIRED ON C_EXTENSIONS OFF)
if(MSVC)
  # MSVC has no C99 switch: its C11 mode is the conformant one.
  set_target_properties(taudengine PROPERTIES C_STANDARD 11)
endif()
target_compile_definitions(taudengine PRIVATE NDEBUG)
if(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang")
  # Apple's clang makes a call to an undeclared function an error; GCC only
  # warns, so a missing tw_* prototype in enginehost.c failed macOS alone.
  target_compile_options(taudengine PRIVATE -O2 -ffp-contract=off -fno-fast-math
    -Werror=implicit-function-declaration)
elseif(MSVC)
  target_compile_options(taudengine PRIVATE /O2 /fp:precise /we4013)
endif()
include(CheckIPOSupported)
check_ipo_supported(RESULT MICROTONE_IPO OUTPUT MICROTONE_IPO_WHY LANGUAGES C)
if(MICROTONE_IPO)
  set_property(TARGET taudengine PROPERTY INTERPROCEDURAL_OPTIMIZATION TRUE)
endif()
if(NOT WIN32)
  target_link_libraries(taudengine PRIVATE m)
endif()

# ── RtAudio (vendor/rtaudio, see vendor/VENDOR-VERSIONS.md) and its backends
add_library(rtaudio STATIC vendor/rtaudio/RtAudio.cpp)
set_target_properties(rtaudio PROPERTIES AUTOMOC OFF)
target_include_directories(rtaudio PUBLIC vendor/rtaudio)
target_link_libraries(rtaudio PUBLIC Threads::Threads)
if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
  find_package(ALSA REQUIRED)
  find_package(PkgConfig REQUIRED)
  pkg_check_modules(PULSE IMPORTED_TARGET libpulse-simple libpulse)
  pkg_check_modules(JACK IMPORTED_TARGET jack)
  target_compile_definitions(rtaudio PUBLIC __LINUX_ALSA__)
  target_link_libraries(rtaudio PUBLIC ALSA::ALSA)
  if(PULSE_FOUND)
    target_compile_definitions(rtaudio PUBLIC __LINUX_PULSE__)
    target_link_libraries(rtaudio PUBLIC PkgConfig::PULSE)
  endif()
  if(JACK_FOUND)
    # JACK's headers only: libjack itself is the system's, loaded when there
    # is one (src/weakjack.c), so the app starts without it and a package
    # never carries a client library that does not match the server.
    add_library(weakjack STATIC src/weakjack.c)
    set_target_properties(weakjack PROPERTIES AUTOMOC OFF POSITION_INDEPENDENT_CODE ON)
    target_include_directories(weakjack PUBLIC ${JACK_INCLUDE_DIRS})
    target_link_libraries(weakjack PUBLIC Threads::Threads ${CMAKE_DL_LIBS})
    target_compile_definitions(rtaudio PUBLIC __UNIX_JACK__)
    target_link_libraries(rtaudio PUBLIC weakjack)
  endif()
elseif(WIN32)
  # WASAPI is ours (src/wasapi.c: shared, low-latency shared, exclusive);
  # RtAudio is here for ASIO, with Steinberg's SDK files as its release ships
  # them (vendor/rtaudio/include; GPLv3 — see vendor/VENDOR-VERSIONS.md).
  target_sources(rtaudio PRIVATE
    vendor/rtaudio/include/asio.cpp
    vendor/rtaudio/include/asiodrivers.cpp
    vendor/rtaudio/include/asiolist.cpp
    vendor/rtaudio/include/iasiothiscallresolver.cpp)
  target_include_directories(rtaudio PUBLIC vendor/rtaudio/include)
  target_compile_definitions(rtaudio PUBLIC __WINDOWS_ASIO__)
  # COM (the drivers are COM objects), the registry (where they are listed),
  # the foreground window (the parent of a driver's panel).
  target_link_libraries(rtaudio PUBLIC ole32 advapi32 user32)
elseif(APPLE)
  target_compile_definitions(rtaudio PUBLIC __MACOSX_CORE__)
  target_link_libraries(rtaudio PUBLIC "-framework CoreAudio" "-framework CoreFoundation")
endif()

# ── RtMidi (vendor/rtmidi, see vendor/VENDOR-VERSIONS.md): the control
# surface's ports (src/nativemidi.cpp). QtWebEngine has Web MIDI compiled in
# and refuses it (there is no MIDI permission to grant), so the shell opens
# the ports. ALSA's sequencer, CoreMIDI, the Windows multimedia API; never
# JACK (RtMidi would link libjack, which must stay the system's).
add_library(rtmidi STATIC vendor/rtmidi/RtMidi.cpp)
set_target_properties(rtmidi PROPERTIES AUTOMOC OFF)
target_include_directories(rtmidi PUBLIC vendor/rtmidi)
target_link_libraries(rtmidi PUBLIC Threads::Threads)
if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
  target_compile_definitions(rtmidi PRIVATE __LINUX_ALSA__)
  target_link_libraries(rtmidi PUBLIC ALSA::ALSA)
elseif(WIN32)
  # Names as the system gives them: RtMidi's own " <index>" suffix changes
  # when another device is plugged in, and a port is remembered by name.
  target_compile_definitions(rtmidi PRIVATE __WINDOWS_MM__ RTMIDI_DO_NOT_ENSURE_UNIQUE_PORTNAMES)
  target_link_libraries(rtmidi PUBLIC winmm)
elseif(APPLE)
  target_compile_definitions(rtmidi PRIVATE __MACOSX_CORE__)
  target_link_libraries(rtmidi PUBLIC "-framework CoreMIDI" "-framework CoreAudio" "-framework CoreFoundation")
endif()

# Monocypher (vendor/monocypher): the Ed25519 and BLAKE2b that check an
# update's signature (src/minisign.cpp). Plain C, built as it ships.
add_library(monocypher STATIC
  vendor/monocypher/monocypher.c vendor/monocypher/monocypher.h
  vendor/monocypher/monocypher-ed25519.c vendor/monocypher/monocypher-ed25519.h)
set_target_properties(monocypher PROPERTIES AUTOMOC OFF POSITION_INDEPENDENT_CODE ON)

# Zstandard (vendor/zstd, one file made by upstream's own script): what packs
# and unpacks a project's sections for the page (src/codec.cpp). Its threads are
# compiled in (ZSTD_MULTITHREAD in the file). -O3 in every build type.
add_library(zstd STATIC vendor/zstd/zstd.c vendor/zstd/zstd.h vendor/zstd/zstd_errors.h)
set_target_properties(zstd PROPERTIES AUTOMOC OFF POSITION_INDEPENDENT_CODE ON)
target_include_directories(zstd PUBLIC vendor/zstd)
target_link_libraries(zstd PUBLIC Threads::Threads)
if(NOT MSVC)
  target_compile_options(zstd PRIVATE -O3)
endif()

# libFLAC's decoder (vendor/flac) behind one function (src/flacread.c): a
# library of its own, which the bundled Python's sample reader loads
# (src/converter.h; tools/stage-python.js fetches the Python). Packaged beside
# the interpreter; a build tree has it beside the app.
file(GLOB FLAC_SOURCES CONFIGURE_DEPENDS vendor/flac/src/*.c)
if(NOT WIN32)
  list(FILTER FLAC_SOURCES EXCLUDE REGEX "win_utf8_io\\.c$")
endif()
add_library(microtone-flac MODULE src/flacread.c ${FLAC_SOURCES})
set_target_properties(microtone-flac PROPERTIES AUTOMOC OFF PREFIX "" C_VISIBILITY_PRESET hidden)
if(APPLE)
  set_target_properties(microtone-flac PROPERTIES SUFFIX ".dylib")
endif()
target_include_directories(microtone-flac PRIVATE vendor/flac/include vendor/flac/src)
target_compile_definitions(microtone-flac PRIVATE NDEBUG FLAC__NO_DLL FLAC__NO_ASM FLAC__HAS_OGG=0
  PACKAGE_VERSION="1.5.0" HAVE_STDINT_H HAVE_INTTYPES_H HAVE_LROUND HAVE_FSEEKO)
if(NOT MSVC)
  target_compile_definitions(microtone-flac PRIVATE HAVE_BSWAP16 HAVE_BSWAP32)
  target_compile_options(microtone-flac PRIVATE -O2)
  target_link_libraries(microtone-flac PRIVATE m)
endif()

# The resampler gives core/audio/resampler.js's samples, so it is built with the
# engine's rule: no contracted multiply-adds, which an ARM64 compiler makes of
# its own accord (GCC across statements) and an x86-64 build never has.
if(CMAKE_CXX_COMPILER_ID MATCHES "GNU|Clang")
  set_source_files_properties(src/resampler.cpp PROPERTIES COMPILE_OPTIONS -ffp-contract=off)
endif()

qt_add_executable(microtone
  src/main.cpp
  src/appserver.cpp src/appserver.h
  src/shell.cpp src/shell.h
  src/links.cpp src/links.h
  src/nativeaudio.cpp src/nativeaudio.h src/enginehost.h
  src/nativemidi.cpp src/nativemidi.h
  src/resampler.cpp src/resampler.h
  src/diagnostics.cpp src/diagnostics.h src/crashlog.c src/crashlog.h
  src/filestore.cpp src/filestore.h
  src/codec.cpp src/codec.h
  src/converter.cpp src/converter.h
  src/oldapp.cpp src/oldapp.h
  src/online.cpp src/online.h
  src/minisign.cpp src/minisign.h src/updatekey.h
  src/updater.cpp src/updater.h
)

target_link_libraries(microtone PRIVATE
  Qt6::Core Qt6::Gui Qt6::Widgets Qt6::Network Qt6::HttpServer Qt6::WebSockets
  Qt6::WebEngineCore Qt6::WebEngineWidgets
  taudengine rtaudio rtmidi monocypher zstd)

# What the earlier desktop app kept, as the app reads it (src/oldapp.cpp):
# for trying the reader on a real profile, and for diagnostics. Qt Core only.
add_executable(oldapp-dump tools/oldapp-dump.cpp src/oldapp.cpp src/oldapp.h)
target_link_libraries(oldapp-dump PRIVATE Qt6::Core)
set_target_properties(oldapp-dump PROPERTIES AUTOMOC OFF)
# An update's signature, checked as the updater checks it (tools/update-test.js).
add_executable(minisign-check tools/minisign-check.cpp src/minisign.cpp src/minisign.h src/updatekey.h)
target_link_libraries(minisign-check PRIVATE Qt6::Core monocypher)
set_target_properties(minisign-check PROPERTIES AUTOMOC OFF)

# The engine with no device and no window, for comparing this build's samples
# with the WebAssembly engine's (tools/engine-check.js). Not shipped.
add_executable(engine-check tools/engine-check.c)
target_link_libraries(engine-check PRIVATE taudengine)
set_target_properties(engine-check PROPERTIES AUTOMOC OFF)

# WASAPI: the real backend on Windows; elsewhere, only for trying the host's
# WASAPI glue and the Settings tab's modes, a stand-in (never shipped).
option(MICROTONE_FAKE_WASAPI "Build a stand-in WASAPI backend (testing only)" OFF)
if(WIN32)
  target_sources(microtone PRIVATE src/wasapi.c src/wasapi.h src/asiodriver.cpp src/asiodriver.h
                                   src/asiocheck.cpp src/asiocheck.h)
  target_compile_definitions(microtone PRIVATE MICROTONE_WASAPI=1 MICROTONE_ASIO=1)
  target_link_libraries(microtone PRIVATE ole32)
  # The probes ship beside the app, for when a device will not play: what
  # WASAPI offers on a machine and a test tone through each mode
  # (tools/wasapi-probe.c); the ASIO drivers, their sizes and a tone through
  # one (tools/asio-probe.cpp). Neither is Qt.
  add_executable(wasapi-probe tools/wasapi-probe.c src/wasapi.c)
  target_link_libraries(wasapi-probe PRIVATE ole32)
  set_target_properties(wasapi-probe PROPERTIES AUTOMOC OFF)
  add_executable(asio-probe tools/asio-probe.cpp src/asiodriver.cpp)
  target_link_libraries(asio-probe PRIVATE rtaudio)
  set_target_properties(asio-probe PROPERTIES AUTOMOC OFF)
  # The icon (Explorer, the taskbar, every window: Qt takes IDI_ICON1) and
  # the version Windows shows in the file's properties.
  set(MICROTONE_ICON "${CMAKE_CURRENT_SOURCE_DIR}/icons/microtone.ico")
  configure_file(src/microtone.rc.in ${CMAKE_CURRENT_BINARY_DIR}/microtone.rc @ONLY)
  target_sources(microtone PRIVATE ${CMAKE_CURRENT_BINARY_DIR}/microtone.rc)
elseif(MICROTONE_FAKE_WASAPI)
  target_sources(microtone PRIVATE src/wasapi_fake.c src/wasapi.h)
  target_compile_definitions(microtone PRIVATE MICROTONE_WASAPI=1)
endif()
if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
  # RealtimeKit; and the system's word on devices (PulseAudio, /dev/snd,
  # JACK), through the libraries RtAudio links.
  target_sources(microtone PRIVATE src/linuxaudiowatch.cpp src/linuxaudiowatch.h)
  target_link_libraries(microtone PRIVATE Qt6::DBus)
  # The window's icon (main.cpp): Windows and macOS take theirs from the
  # program file and the bundle, a Linux window only from the app itself.
  qt_add_resources(microtone "icons" PREFIX "/" FILES
                   icons/microtone-32.png icons/microtone-128.png icons/microtone-256.png)
endif()

# The update channel this build asks for (src/updater.h, and the site's
# server/desktop-update.js): "stable" (releases), or "preview" (the testers'
# builds, published by hand).
set(MICROTONE_UPDATE_CHANNEL "stable" CACHE STRING "Update channel: stable or preview")
set_property(CACHE MICROTONE_UPDATE_CHANNEL PROPERTY STRINGS stable preview)

target_compile_definitions(microtone PRIVATE
  MICROTONE_VERSION="${MICROTONE_VERSION}"
  MICROTONE_UPDATE_CHANNEL="${MICROTONE_UPDATE_CHANNEL}"
  # Where a build run from its build tree finds the web app when no staged
  # copy sits beside the binary: the working tree itself.
  MICROTONE_DEV_ROOT="${CMAKE_CURRENT_SOURCE_DIR}/../microtone-worker")

if(MSVC)
  target_compile_options(microtone PRIVATE /W4)
else()
  target_compile_options(microtone PRIVATE -Wall -Wextra)
endif()

set_target_properties(microtone PROPERTIES WIN32_EXECUTABLE ON MACOSX_BUNDLE ON)

if(APPLE)
  # Microtone.app: its Info.plist (the bundle id, the version, the microphone
  # text the system asks with), the icon, and that text per language. The web
  # app goes into Contents/Resources/www when it is packaged.
  set_target_properties(microtone PROPERTIES OUTPUT_NAME Microtone)
  configure_file(macos/Info.plist.in ${CMAKE_CURRENT_BINARY_DIR}/Info.plist @ONLY)
  set_target_properties(microtone PROPERTIES MACOSX_BUNDLE_INFO_PLIST ${CMAKE_CURRENT_BINARY_DIR}/Info.plist)
  target_sources(microtone PRIVATE icons/microtone.icns macos/en.lproj/InfoPlist.strings
                                   macos/ko.lproj/InfoPlist.strings)
  set_source_files_properties(icons/microtone.icns PROPERTIES MACOSX_PACKAGE_LOCATION Resources)
  set_source_files_properties(macos/en.lproj/InfoPlist.strings PROPERTIES MACOSX_PACKAGE_LOCATION Resources/en.lproj)
  set_source_files_properties(macos/ko.lproj/InfoPlist.strings PROPERTIES MACOSX_PACKAGE_LOCATION Resources/ko.lproj)
endif()
