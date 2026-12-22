# Build and sign the public metadata in a clean, already signed output folder.
# The desktop pins this key independently. Publish the exact bytes of both files.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Directory,
    [Parameter(Mandatory)][ValidateCount(1,12)][string[]]$Notes,
    [string]$KeySha256='8744AAA8A6435441E44CD15D32F90C4D239C33E61C2462999B92B6EE53F192E5'
)
$ErrorActionPreference='Stop'
$dir = (Get-Item -LiteralPath $Directory).FullName
$setup = Get-Item -LiteralPath (Join-Path $dir 'MakeRealmLink-Setup.exe')
$feed = Join-Path $dir 'windows-update.json'
foreach ($suffix in '', '.sig', '.pub') {
    if (Test-Path -LiteralPath ($feed + $suffix)) { throw 'Use a fresh output directory.' }
}
foreach ($s in $Notes) {
    if (!$s.Trim() -or $s.Length -gt 240 -or $s -match '[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]') {
        throw 'Expected 1-12 plain text updates, each 1-240 characters without line breaks.'
    }
}
$verified = & "$PSScriptRoot/verify-preview.ps1" -File $setup.FullName -KeySha256 $KeySha256
if (!$verified.Verified) { throw 'Installer signature missing.' }
$pe = [version]$setup.VersionInfo.FileVersion
if ($pe.Revision -ne 0 -or $pe.Major -lt 1) { throw 'Expected a major.minor.patch.0 release.' }
$v = $pe.ToString(3)
if (![IO.File]::ReadAllText((Join-Path $PSScriptRoot '../update_feed.py')).Contains("CURRENT = '$v'")) {
    throw 'Desktop version must match the installer.'
}
$data = [ordered]@{
    product='MakeRealmLink'
    platform='windows-x64'
    version=$v
    size=$setup.Length
    sha256=(Get-FileHash -LiteralPath $setup.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
    notes=$Notes
}
[IO.File]::WriteAllText($feed,($data | ConvertTo-Json -Compress),[Text.UTF8Encoding]::new($false))
$signed = & "$PSScriptRoot/sign-preview.ps1" -File $feed
if($signed.KeySha256 -ne $KeySha256) { throw 'Release key mismatch.' }
& "$PSScriptRoot/verify-preview.ps1" -File $feed -KeySha256 $KeySha256
