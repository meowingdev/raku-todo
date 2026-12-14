@echo off
rem Runs cargo inside the VS 2022 Build Tools environment (the MSVC toolchain needs its link.exe, not Git's).
call "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" >nul
cargo %*
