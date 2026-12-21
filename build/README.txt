Windows x64 build
=================
Use official CPython 3.12.10 x64, Windows 10/11 with .NET Framework 4.8,
Microsoft Edge WebView2 Runtime and PowerShell. From the source root run:

    py -3.12 -m venv .venv
    .\.venv\Scripts\python.exe -m pip install -r build\requirements.txt
    powershell -NoProfile -File build\build.ps1 -Python .\.venv\Scripts\python.exe

Use a clean environment without a custom PYTHONPATH. Build outputs go to dist.
The two executables are unsigned. Distribute THIRD_PARTY_NOTICES.txt with
the portable executable. The installer includes the same notices and portable
payload. To inspect it without installing, run MakeRealmLink-Setup.exe with
the --extract-test argument in a writable directory without test-extract.
Compare test-extract\binary.exe and test-extract\licenses.txt against the
original files using Get-FileHash. Each build generates SHA256SUMS.txt.

The installer prompts before writing to the current user's Programs folder,
creating a Start menu shortcut and registering an uninstall entry in HKCU.
Quit the app before updating or uninstalling. Uninstall preserves account
and local application data. Sign out before uninstalling to disconnect.
Run MakeRealmLink.exe --self-test with port 8765 free. It uses a temporary
data directory and a hidden WebView2 window. Exit codes: 0 success,
2 local server failed, 3 login screen or bridge unavailable.

Preview signature
=================
The Windows executables do not carry an Authenticode signature. A separate
P-256 signature covers the installer bytes. Keep the .pub and .sig sidecars
next to the installer. Use an independently confirmed public-key fingerprint.
For this preview, the maintainer's public-key SHA-256 is

    8744AAA8A6435441E44CD15D32F90C4D239C33E61C2462999B92B6EE53F192E5

From the repository root in PowerShell, after checking the script, run

    .\build\verify-preview.ps1 -File .\download\MakeRealmLink-Setup.exe -KeySha256 <confirmed-fingerprint>

For your own distribution, create your own signing key once with
sign-preview.ps1 -File <new-installer> -CreateKey. On later releases use
the same Windows user and omit -CreateKey. The private key is held by the
Windows software key provider with export disabled. Keep a separate plan
for publishing a replacement public-key fingerprint if the profile is lost.
