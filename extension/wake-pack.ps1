param([Parameter(Mandatory)][string]$Out)
$ErrorActionPreference='Stop'
$destination=[IO.Path]::GetFullPath($Out)
if(Test-Path -LiteralPath $destination){throw 'Choose a fresh folder'}
New-Item -ItemType Directory -Path $destination | Out-Null
foreach($file in 'wake.html','wake.css','wake-ui.js','wake-host.js','wake-worker.js','icon40.png','icon128.png'){
 Copy-Item -LiteralPath (Join-Path $PSScriptRoot $file) -Destination $destination
}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'wake-manifest.json') -Destination (Join-Path $destination 'manifest.json')
Compress-Archive -Path (Join-Path $destination '*') -DestinationPath ($destination+'.zip')
Get-FileHash -LiteralPath ($destination+'.zip')
