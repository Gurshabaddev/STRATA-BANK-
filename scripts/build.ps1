$ErrorActionPreference = 'Stop'
$env:Path="$PWD\.local\ucrt64\bin;$env:Path"
$gcc=Join-Path $PWD '.local/ucrt64/bin/g++.exe'
$flags=@('-std=c++20','-O0','-DSPDLOG_FMT_EXTERNAL','-DSPDLOG_COMPILED_LIB','-DSPDLOG_SHARED_LIB','-Wno-deprecated-declarations','-I.local/jwt/include','-Wa,-mbig-obj','-fmax-errors=6')
$libs=@('-ldrogon','-ltrantor','-ljsoncpp','-lpqxx','-lpq','-lredis++','-lhiredis','-lsodium','-lssl','-lcrypto','-lspdlog','-lfmt','-lws2_32','-lcrypt32')
foreach($name in @('api','worker')){
 & $gcc @flags "services/$name/main.cpp" -o ".local/$name.exe" @libs
 if ($LASTEXITCODE -ne 0){exit $LASTEXITCODE}
}
