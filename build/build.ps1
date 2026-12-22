param([string]$Python="python",[string]$Out="$PSScriptRoot/../dist")
$ErrorActionPreference="Stop"
$Python=(Get-Command $Python).Source
$Out=[IO.Path]::GetFullPath($Out)
$TempDir=Join-Path ([IO.Path]::GetTempPath()) ("MRL-"+[guid]::NewGuid().ToString("N"))
$env:PYINSTALLER_CONFIG_DIR="$TempDir/cache"
$env:PYTHONNOUSERSITE="1"
$env:PYTHONHASHSEED="0"
$env:PYTHONUTF8="1"
& $Python -c "import sys, struct, ssl;assert sys.version_info[:2]==(3,12) and struct.calcsize('P')==8"
if($LASTEXITCODE){throw "Use official CPython 3.12 x64."}
& $Python -m PyInstaller --noconfirm --clean --distpath $Out --workpath "$TempDir/build" "$PSScriptRoot/portable.spec"
if ($LASTEXITCODE){throw "Portable build failed"}
Copy-Item "$PSScriptRoot/../THIRD_PARTY_NOTICES.txt" "$Out\THIRD_PARTY_NOTICES.txt" -Force
$compiler="$env:SystemRoot/Microsoft.NET/Framework64/v4.0.30319/csc.exe"
& $compiler /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 "/win32manifest:$PSScriptRoot\window.manifest" "/win32icon:$PSScriptRoot\..\Link.ico" "/resource:$Out\MakeRealmLink.exe,program" "/resource:$Out\THIRD_PARTY_NOTICES.txt,notices" "/out:$Out\MakeRealmLink-Setup.exe" "$PSScriptRoot\Setup.cs"
if($LASTEXITCODE){throw "Installer build failed"}
Get-FileHash "$Out\MakeRealmLink.exe","$Out\MakeRealmLink-Setup.exe" | ForEach-Object {"$($_.Hash.ToLowerInvariant())  $([IO.Path]::GetFileName($_.Path))"} | Set-Content -Encoding ascii "$Out\SHA256SUMS.txt"

