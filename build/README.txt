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
