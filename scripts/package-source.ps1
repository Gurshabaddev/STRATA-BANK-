param([string]$FileName = 'strata-source-v3.zip')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
if ($FileName -notmatch '^strata-source[-a-zA-Z0-9_]*\.zip$') { throw 'Choose a source archive filename' }
$target = Join-Path $root $FileName
if (Test-Path -LiteralPath $target) { throw 'That archive already exists. Choose another -FileName.' }
$top = @('.dockerignore','.env.example','.gitattributes','.gitignore','CMakeLists.txt','DEVELOPMENT_STATUS.md','README.md','Start-Strata.cmd','Deploy-Strata.cmd','Strata-Code.cmd','Strata-Login.cmd','compose.yaml','package.json','package-lock.json','tsconfig.json','vcpkg.json')
$directories = @('apps','packages','services','scripts','infra','docs','tests','.github/workflows')
$files = @{}
foreach ($name in $top) { $files[$name]=(Get-Item -Force -LiteralPath (Join-Path $root $name)).FullName }
foreach ($dir in $directories) {
  foreach ($file in (Get-ChildItem -LiteralPath (Join-Path $root $dir) -Recurse -Force -File)) {
    $relative=$file.FullName.Substring($root.Length+1).Replace('\','/')
    if ($relative -match '(^|/)(dist|node_modules|build|uploads|\.local|\.git|test-results)/') { continue }
    if ($relative -in @('scripts/verify-tools.mjs','tests/probe.cpp')) { continue }
    if ($relative -match '(^|/)\.env' -or $relative -notmatch '\.(sql|inc|cpp|hpp|tsx?|mjs|css|html|json|md|ps1|sh|ya?ml|conf|Dockerfile)$|/Caddyfile$') { throw "Unexpected file $relative" }
    $files[$relative]=$file.FullName
  }
}
$archive = [IO.Compression.ZipFile]::Open($target,'Create')
try {
  foreach ($key in ($files.Keys | Sort-Object)) {
    [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $files[$key], $key)
  }
} finally { $archive.Dispose() }
$archive = [IO.Compression.ZipFile]::OpenRead($target)
try {
  if ($archive.Entries.Count -ne $files.Count) { throw 'Incomplete source archive' }
  foreach ($entry in $archive.Entries) {
    $stream = $entry.Open()
    try {
      $actual = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash
      $expected = (Get-FileHash -LiteralPath $files[$entry.FullName] -Algorithm SHA256).Hash
      if ($actual -ne $expected) { throw ('Mismatch in '+$entry.FullName) }
    } finally { $stream.Dispose() }
  }
  Write-Output "Verified $($files.Count) files"
} finally { $archive.Dispose() }
Get-FileHash -LiteralPath $target -Algorithm SHA256
