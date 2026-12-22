# Run Java unit tests without a Docker dependency or any database login.
$ErrorActionPreference = 'Stop'
$tools = Join-Path $PSScriptRoot '..\.local\core-tools'
$previousHome = $env:JAVA_HOME
$previousPath = $env:PATH
try {
    $jdk = Join-Path $tools 'jdk17.0.21_1'
    $maven = Join-Path $tools 'apache-maven-3.9.16\bin'
    if (Test-Path -LiteralPath "$jdk\bin\java.exe") { $env:JAVA_HOME = $jdk }
    if (Test-Path -LiteralPath "$maven\mvn.cmd") { $env:PATH = "$maven;$env:PATH" }
    & mvn.cmd -B -ntp -f "$PSScriptRoot\pom.xml" clean package
    if ($LASTEXITCODE -ne 0) { throw "Module 1 build failed with exit code $LASTEXITCODE" }
} finally {
    $env:JAVA_HOME = $previousHome
    $env:PATH = $previousPath
}
