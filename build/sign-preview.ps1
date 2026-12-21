# Detached ECDSA P-256/SHA-256 (P1363). This is not an Authenticode signature.
# Run once with -CreateKey, then without it. Keep this Windows user profile.
# Publish the returned public-key fingerprint through an independent trusted channel.
using namespace System.Security.Cryptography
using namespace System.IO
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$File,
    [switch]$CreateKey
)
$ErrorActionPreference = 'Stop'
$path = (Get-Item -LiteralPath $File -ErrorAction Stop).FullName
$name = 'MakeRealm.Link.Preview.P256.v1'
$provider = [CngProvider]::MicrosoftSoftwareKeyStorageProvider
$key = $signer = $stream = $null
try {
    $stream = [File]::OpenRead($path)
    if ([File]::Exists("$path.sig")) { throw 'Signature already exists. Use a fresh output directory.' }
    if ($CreateKey) {
        if ([CngKey]::Exists($name, $provider)) { throw 'Signing key already exists. Omit -CreateKey.' }
        $settings = [CngKeyCreationParameters]::new()
        $settings.Provider = $provider
        $settings.ExportPolicy = [CngExportPolicies]::None
        $settings.KeyUsage = [CngKeyUsages]::Signing
        $settings.KeyCreationOptions = [CngKeyCreationOptions]::None
        $key = [CngKey]::Create([CngAlgorithm]::ECDsaP256, $name, $settings)
    } else {
        if (![CngKey]::Exists($name, $provider)) { throw 'Signing key missing. Use -CreateKey only for first setup.' }
        $key = [CngKey]::Open($name, $provider, [CngKeyOpenOptions]::None)
    }
    if ($key.IsMachineKey -or $key.IsEphemeral -or $key.ExportPolicy -ne [CngExportPolicies]::None -or
        $key.KeyUsage -ne [CngKeyUsages]::Signing -or $key.Algorithm.Algorithm -ne 'ECDSA_P256') {
        throw 'Unexpected signing key properties.'
    }
    $public = $key.Export([CngKeyBlobFormat]::EccPublicBlob)
    $hash = [SHA256]::Create()
    try { $pin = [BitConverter]::ToString($hash.ComputeHash($public)).Replace('-', '') }
    finally { $hash.Dispose() }
    $signer = [ECDsaCng]::new($key)
    $signer.HashAlgorithm = [CngAlgorithm]::Sha256
    $signature = $signer.SignData($stream)
    $stream.Position = 0
    if (!$signer.VerifyData($stream, $signature)) { throw 'Signature self-check failed.' }
    if ([File]::Exists("$path.pub")) {
        if ([Convert]::ToBase64String([File]::ReadAllBytes("$path.pub")) -cne [Convert]::ToBase64String($public)) {
            throw 'Existing public key does not match.'
        }
    } else {
        $out = [File]::Open("$path.pub", [FileMode]::CreateNew)
        try { $out.Write($public, 0, $public.Length) } finally { $out.Dispose() }
    }
    $out = [File]::Open("$path.sig", [FileMode]::CreateNew)
    try { $out.Write($signature, 0, $signature.Length) } finally { $out.Dispose() }
    [pscustomobject]@{
        Signature = "$path.sig"
        PublicKey = "$path.pub"
        KeySha256 = $pin
    }
} finally {
    if ($stream) { $stream.Dispose() }
    if ($signer) { $signer.Dispose() }
    if ($key) { $key.Dispose() }
}
