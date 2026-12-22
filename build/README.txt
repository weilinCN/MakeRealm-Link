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
creating three Start menu shortcuts and registering an uninstall entry in HKCU.
MakeRealm Link opens the desktop client. The remote tasks shortcut
runs MakeRealmLink.exe --desk, which opens only the official /desk page in
the default browser. Paste the invitation there. Do not pass an invitation
on the command line. This path starts neither the local server nor WebView2.
The responder shortcut runs MakeRealmLink.exe --responder. It loads only the
bundled runner document. Test it with --responder-test. This check uses a
hidden, private window and a temporary empty profile. It needs no network,
model, API key or invitation. Exit code 5 indicates a responder failure.
Run --responder-network-test separately to check the official relay with
a credential-free request. It does not attempt to sign in or join a group.
Use python build/pack_responder.py to rebuild the CLI archive.
Quit the app and responder before updating or uninstalling. Uninstall preserves account
and local application data. Revoke pairings in Link before uninstalling.
Run MakeRealmLink.exe --self-test with port 8765 free. It uses a temporary
data directory and a hidden WebView2 window. Exit codes: 0 success,
2 local server failed, 3 login screen or bridge unavailable.
Run MakeRealmLink.exe --float-test for a separate hidden WebView2 check on
a temporary loopback port. Use python -m unittest discover -s tests -p
"test_desk_native.py" to exercise the browser entry without opening a browser.
Both PE versions should be 2.16.0.0, with display version 2.16.0.
The installed client optionally registers itself at Windows sign-in. It only
uses the current user and removes its own matching registration on uninstall.
For startup checks, run tests/windows-lifecycle.py with MRL_TEST_LOGIN set
to tray, float or main. The UI test substitutes disposable preferences.

Desktop regression checks
=========================
Use an interactive Windows test session. From the repository root in PowerShell:

    .\.venv\Scripts\python.exe -m unittest discover -s tests -p "test_*.py"
    .\build\test-update.ps1
    New-Item -ItemType Directory -Force -Path .\dist | Out-Null
    & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /target:library /platform:x64 /codepage:65001 /out:dist\LinkFrame.dll desktop\Frame.cs desktop\Caption.cs desktop\Capsule.cs
    .\.venv\Scripts\python.exe tests\windows-lifecycle.py

The installer tests exercise a disposable installation with test registration,
shortcuts and launch targets. Optionally pass -PriorProgram, -PriorSetup and
-NewProgram paths to compare the real embedded payloads. The lifecycle test
opens a temporary local window and checks tray restore, drafts, theme, scaling
and the bundled update view. It uses the signed manifest in download. The
packager compiles its own copy of LinkFrame.dll from source on every build.

Desktop update publication
==========================
Set the same release number in build/version.txt, build/Setup.cs and
update_feed.py. Build into an empty directory. Verify the tests and installer
payload, then use the release key documented below. Example for a maintainer
who already has that key:

    .\build\sign-preview.ps1 -File .\dist\MakeRealmLink-Setup.exe
    .\build\write-feed.ps1 -Directory .\dist -Notes @('One change.', 'Another change.')

Publish MakeRealmLink-Setup.exe, its .sig and .pub, windows-update.json
and windows-update.json.sig in download together. Update the installer entry
in download/SHA256SUMS.txt, keeping the archive entries. Never reformat the
signed JSON. Compare public files with the checked local bytes. For a fork,
configure the pinned key and distribution path in update_feed.py and the
fingerprint in write-feed.ps1 before building. Only the signed version
listing is checked at launch, and the user can turn that check off.

Chat closes to the tray. Use the tray Exit command for manual installation.
The installed app only runs --update-installed after a user requests restart.
The installer waits up to 30 seconds for the current installation to exit
normally. It refuses same-version and older automatic updates. --update-only
is for an explicitly authorized existing installation and does not restart.
Handled replacement errors trigger rollback. Code 15 means recovery files
were kept after rollback failed. Code 16 means the replacement succeeded
but Windows could not start the app. Keep the user's data outside the
program directory. There is no guarantee of recovery after power loss.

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
