# Check a detached preview signature with a separately authenticated public-key pin.
# Example: .\verify-preview.ps1 -File .\MakeRealmLink-Setup.exe -KeySha256 <trusted hex>
# Keep the .sig and .pub files next to the installer. Never run unverified files.
using namespace System.Security.Cryptography
using namespace System.IO
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$File,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-fA-F]{64}$')][string]$KeySha256
)
$ErrorActionPreference = 'Stop'
$path = (Get-Item -LiteralPath $File -ErrorAction Stop).FullName
$key = $verifier = $stream = $null
$hash = [SHA256]::Create()
try {
    if ([FileInfo]::new("$path.pub").Length -ne 72 -or [FileInfo]::new("$path.sig").Length -ne 64) {
        throw 'Invalid detached public key or signature size.'
    }
    $public = [File]::ReadAllBytes("$path.pub")
    $signature = [File]::ReadAllBytes("$path.sig")
    $actual = [BitConverter]::ToString($hash.ComputeHash($public)).Replace('-', '')
    if ($actual -ne $KeySha256) { throw 'Untrusted public key.' }
    if ([BitConverter]::ToString($public,0,8) -ne '45-43-53-31-20-00-00-00') {
        throw 'Expected a P-256 ECDSA public key blob.'
    }
    $key = [CngKey]::Import($public, [CngKeyBlobFormat]::EccPublicBlob)
    $verifier = [ECDsaCng]::new($key)
    $verifier.HashAlgorithm = [CngAlgorithm]::Sha256
    $stream = [File]::OpenRead($path)
    if (!$verifier.VerifyData($stream, $signature)) { throw 'Invalid signature.' }
    [pscustomobject]@{ Verified = $true; File = $path; KeySha256 = $actual }
} finally {
    if ($stream) { $stream.Dispose() }
    if ($verifier) { $verifier.Dispose() }
    if ($key) { $key.Dispose() }
    $hash.Dispose()
}
