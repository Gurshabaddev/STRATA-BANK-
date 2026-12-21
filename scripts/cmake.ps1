$ErrorActionPreference = "Stop"
$bin = (Resolve-Path .local/ucrt64/bin).Path
$env:Path = "$bin;$env:Path"
& "$bin/cmake.exe" -S . -B build -G Ninja -DSTRATA_PORTABLE_WINDOWS=ON "-DCMAKE_CXX_COMPILER=$bin/g++.exe" "-DCMAKE_MAKE_PROGRAM=$bin/ninja.exe"
if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
& "$bin/cmake.exe" --build build --parallel 2
if($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
& "$bin/ctest.exe" --test-dir build --output-on-failure
exit $LASTEXITCODE
