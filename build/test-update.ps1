# Offline integration tests. The fixture setup has no reference to the user's
# profile, actual registry, Start menu or unrelated applications. Only the
# disposable synthetic client can be launched. Real payloads are data-only.
param(
    [switch]$SkipTimeout,
    [string]$PriorProgram = '',
    [string]$PriorSetup = '',
    [string]$NewProgram = ''
)
$ErrorActionPreference = 'Stop'
$compiler = "$env:SystemRoot\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$source = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'Setup.cs'))
$vs = [regex]::Match($source, 'AssemblyVersion\("([0-9.]+)"\)').Groups[1].Value
if(!$vs){ throw 'Missing version' }
$release = ([version]$vs).ToString(3)
$tmp = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$id = 'mrl-setup-' + [Guid]::NewGuid().ToString('N')
$box = (New-Item -ItemType Directory -Path (Join-Path $tmp $id)).FullName
$root = Join-Path $box 'Programs\MakeRealmLink'
$app = Join-Path $root 'MakeRealmLink.exe'
$setup = Join-Path $box 'MakeRealmLink-Setup-1234.exe'
$notice = Join-Path $box 'notice.txt'
$reg = Join-Path $box 'reg.txt'
$fault = Join-Path $box 'fault.txt'
$pidFile = Join-Path $box 'test.pid'
$marker = Join-Path $root 'started.txt'
$warnings = Join-Path $box 'warnings.txt'
$diagnostics = Join-Path $box 'errors.txt'
$old = Join-Path $box 'old'
$new = Join-Path $box 'new'
$u8 = [Text.UTF8Encoding]::new($true)
function Assert-Test($pass, $reason) { if(!$pass){ throw $reason } }
function Build-TestFile($output, $body, $options = @()) {
    [IO.File]::WriteAllText("$output.cs", $body, $u8)
    & $compiler /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 "/out:$output" @options "$output.cs"
    if($LASTEXITCODE){ throw "Fixture compilation failed ($LASTEXITCODE)" }
}
function Invoke-TestPackage($flags, $expected, $cmd = $setup) {
    [IO.File]::WriteAllText($diagnostics, '')
    $params = @{ FilePath=$cmd; WindowStyle='Hidden'; Wait=$true; PassThru=$true }
    if($flags){ $params.ArgumentList = $flags }
    $p = Start-Process @params
    if($p.ExitCode -ne $expected){Write-Output ([IO.File]::ReadAllText($diagnostics))}
    Assert-Test ($p.ExitCode -eq $expected) "Expected $expected, got $($p.ExitCode) for $flags"
    if($flags -eq '--update-only'){ Assert-Test (!(Test-Path -LiteralPath $warnings)) 'Silent mode displayed a warning' }
}
function Set-TestInstall([string]$failure = '') {
    Copy-Item -LiteralPath "$old\MakeRealmLink.exe" -Destination $app -Force
    Copy-Item -LiteralPath "$old\MakeRealmLink-Setup.exe" -Destination "$root\Uninstall.exe" -Force
    [IO.File]::WriteAllText("$root\THIRD_PARTY_NOTICES.txt", 'previous notices')
    [IO.File]::WriteAllText($reg, '2.14.1')
    [IO.File]::WriteAllText($fault, $failure)
    [IO.File]::WriteAllText($pidFile, '0')
}
function Get-TestSnapshot {
    ($app,"$root\THIRD_PARTY_NOTICES.txt","$root\Uninstall.exe",$reg | ForEach-Object {
        (Get-FileHash -LiteralPath $_ -Algorithm SHA256).Hash
    }) -join ','
}
function Assert-Refusal($code, $cmd = $setup) {
    $initial = Get-TestSnapshot
    Invoke-TestPackage '--update-only' $code $cmd
    Assert-Test ((Get-TestSnapshot) -eq $initial) 'Refusal or rollback changed installed bytes'
    Assert-Test (@(Get-ChildItem -Path $root -Filter '.mrl-*' -Force).Count -eq 0) 'Left staged or backup files'
}
function Start-TestClient($path, $ticks) {
    Assert-Test ((Get-FileHash $path).Hash -eq (Get-FileHash "$old\MakeRealmLink.exe").Hash) 'Not a fixture'
    $task = Start-Process -FilePath $path -ArgumentList $ticks -WindowStyle Hidden -PassThru
    [IO.File]::WriteAllText($pidFile, [string]$task.Id)
    return $task
}
function Test-Updated($programPath) {
    Assert-Test ((Get-FileHash $app).Hash -eq (Get-FileHash $programPath).Hash) 'Program mismatch'
    Assert-Test ((Get-FileHash "$root\Uninstall.exe").Hash -eq (Get-FileHash $setup).Hash) 'Uninstaller mismatch'
    Assert-Test ((Get-FileHash "$root\THIRD_PARTY_NOTICES.txt").Hash -eq (Get-FileHash $notice).Hash) 'Notice mismatch'
    Assert-Test ([IO.File]::ReadAllText($reg) -eq $release) 'Registration not updated'
    Assert-Test (@(Get-ChildItem -Path $root -Filter '.mrl-*' -Force).Count -eq 0) 'Stale update files'
}
try {
    New-Item -ItemType Directory -Path $root,$old,$new | Out-Null
    [IO.File]::WriteAllText($fault, '')
    [IO.File]::WriteAllText($notice, 'Current notices')
    $client = @'
using System;
using System.IO;
using System.Reflection;
[assembly: AssemblyTitle("MakeRealm Link")]
[assembly: AssemblyProduct("MakeRealm Link")]
[assembly: AssemblyVersion("$VERSION")]
class Client {
    static void Main(string[] args) {
        if(args.Length>0){ System.Threading.Thread.Sleep(Int32.Parse(args[0])); return; }
        if(Environment.GetEnvironmentVariable("PYINSTALLER_RESET_ENVIRONMENT")=="1")
            File.WriteAllText("started.txt", Assembly.GetExecutingAssembly().GetName().Version.ToString());
    }
}
'@
    Build-TestFile "$old\MakeRealmLink.exe" $client.Replace('$VERSION', '2.14.1.0')
    Build-TestFile "$new\MakeRealmLink.exe" $client.Replace('$VERSION', $vs)
    Build-TestFile "$old\MakeRealmLink-Setup.exe" @'
using System.Reflection;
[assembly: AssemblyTitle("MakeRealm Link Setup")]
[assembly: AssemblyVersion("2.14.1.0")]
class Original { static void Main(){} }
'@
    $fixture = @'
class TestKey : IDisposable {
    public const string Box = @"$BOX";
    static readonly string Reg = Path.Combine(Box,"reg.txt");
    static readonly string Folder = Path.Combine(Box,"Programs","MakeRealmLink");
    static string Fault { get { return File.ReadAllText(Path.Combine(Box,"fault.txt")); } }
    internal static readonly TestKey HKCU = new TestKey();
    public TestKey OpenSubKey(string key, bool write=false) {return File.Exists(Reg) ? this : null;}
    public TestKey CreateSubKey(string key) {
        if(Fault!="interactive")throw new Exception("Unexpected registration");
        return this;
    }
    public void DeleteValue(string key,bool missing) { if(key!="MakeRealmLink")throw new Exception("Wrong startup key"); }
    public RegistryValueKind GetValueKind(string key) {return RegistryValueKind.String;}
    public void DeleteSubKey(string key, bool missing) {
        if(Fault!="interactive")throw new Exception("Unexpected removal");
        File.Delete(Reg);
    }
    public string TargetPath {get;set;}
    public string WorkingDirectory {get;set;}
    public string Arguments {get;set;}
    public string Description {get;set;}
    public string IconLocation {get;set;}
    string link;
    public TestKey CreateShortcut(string path) {
        if(Fault!="interactive" || Path.GetDirectoryName(path)!=Box)throw new Exception("Unexpected shortcut");
        return new TestKey{link=path, TargetPath=File.Exists(path) ? File.ReadAllLines(path)[0] : ""};
    }
    public void Save(){File.WriteAllLines(link,new[]{TargetPath,Arguments});}
    public object GetValue(string key, object unused, RegistryValueOptions opts) {
        switch(key){
        case "MakeRealmLink": return "\""+Path.Combine(Folder,"MakeRealmLink.exe")+"\" --login-start";
        case "DisplayName": return "MakeRealm Link";
        case "DisplayIcon": return Path.Combine(Folder,"MakeRealmLink.exe");
        case "UninstallString": return "\""+Path.Combine(Folder,"Uninstall.exe")+"\"";
        case "InstallLocation": return Fault=="path" ? Box : Folder;
        case "DisplayVersion": return File.ReadAllText(Reg);
        default: throw new Exception("Unexpected key "+key);
        }
    }
    public void SetValue(string key, object value, RegistryValueKind type=RegistryValueKind.String) {
        if(Fault=="interactive" && key!="DisplayVersion"){
            if((key=="NoModify" || key=="NoRepair") && (int)value==1)return;
            if((string)GetValue(key,null,RegistryValueOptions.None)==(string)value)return;
        }
        if(key!="DisplayVersion")throw new Exception("Unexpected registry change");
        File.WriteAllText(Reg,(string)value);
    }
    public void Flush(){}
    public void Dispose(){}
    public static Process[] Processes(){
        int id=Int32.Parse(File.ReadAllText(Path.Combine(Box,"test.pid")));
        if(id>0)try{return new[]{Process.GetProcessById(id)};}catch(ArgumentException){}
        return new Process[0];
    }
    public static void Fail(string step) {
        if(Fault==step || (step=="MakeRealmLink.exe" && Fault=="rollback"))
            throw new IOException("Injected failure at "+step);
    }
    public static DialogResult Warn(params object[] args) {
        if(Fault=="interactive")return DialogResult.OK;
        File.AppendAllText(Path.Combine(Box,"warnings.txt"),String.Join(" ",args));
        return DialogResult.Cancel;
    }
}
'@
    $source = $source.Replace('Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData)', 'TestKey.Box').
        Replace('Environment.GetFolderPath(Environment.SpecialFolder.Programs)', 'TestKey.Box').
        Replace('Registry.CurrentUser', 'TestKey.HKCU').Replace('RegistryKey', 'TestKey').
        Replace('Process.GetProcessesByName("MakeRealmLink")', 'TestKey.Processes()').
        Replace('Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"))','new TestKey()').
        Replace('Path.GetTempPath()', 'TestKey.Box').
        Replace('MessageBox.Show(', 'TestKey.Warn(').
        Replace('catch (Exception) { recovered = false; }', 'catch (Exception why) {File.AppendAllText(Path.Combine(TestKey.Box,"errors.txt"),why.ToString()); recovered=false;}').
        Replace('var failure = e as Failure;', 'File.AppendAllText(Path.Combine(TestKey.Box,"errors.txt"),e.ToString()); var failure = e as Failure;').
        Replace('Verify(Target, replacement, 14);', 'Verify(Target, replacement, 14); TestKey.Fail(Path.GetFileName(Target));').
        Replace('if (!started) return;', 'if (!started) return; if (Target==Exe) TestKey.Fail("rollback");').
        Replace('SetVersion(prior, Release.ToString(3));', 'SetVersion(prior, Release.ToString(3)); TestKey.Fail("registry");')
    Assert-Test ($source -notmatch 'Environment\.GetFolderPath|Registry\.CurrentUser|RegistryKey|Process\.GetProcessesByName|MessageBox\.Show|WScript\.Shell|Path\.GetTempPath') 'Fixture isolation failed'
    $source += "`n" + $fixture.Replace('$BOX', $box.Replace('"', '""'))
    function Build-TestSetup($payload) {
        $options = @("/resource:$payload,program", "/resource:$notice,notices", "/win32manifest:$PSScriptRoot\window.manifest")
        Build-TestFile $setup $source $options
    }

    Build-TestSetup "$new\MakeRealmLink.exe"
    Invoke-TestPackage '--update-only unexpected' 2
    Invoke-TestPackage '--extract-test' 0
    Invoke-TestPackage '--extract-test' 3
    Assert-Test ((Get-FileHash "$box\test-extract\binary.exe").Hash -eq (Get-FileHash "$new\MakeRealmLink.exe").Hash) 'Extraction mismatch'
    Invoke-TestPackage '--update-only' 10
    [IO.File]::WriteAllText($fault, 'interactive')
    [IO.File]::WriteAllText($pidFile, '0')
    $unrelated = Join-Path $root 'unrelated.txt'
    [IO.File]::WriteAllText($unrelated, 'keep')
    Invoke-TestPackage '' 0
    Test-Updated "$new\MakeRealmLink.exe"
    Assert-Test (@(Get-ChildItem -Path $box -Filter '*.lnk').Count -eq 3) 'Missing fixture shortcuts'
    Invoke-TestPackage '' 0
    Test-Updated "$new\MakeRealmLink.exe"
    $helper = Join-Path $box ('MakeRealmUninstall-' + [Guid]::NewGuid().ToString('N') + '.exe')
    Copy-Item -LiteralPath "$root\Uninstall.exe" -Destination $helper
    Invoke-TestPackage '--finish-remove' 0 $helper
    Assert-Test (!(Test-Path $reg) -and !(Test-Path $app) -and !(Test-Path "$root\Uninstall.exe")) 'Uninstall failed'
    Assert-Test ([IO.File]::ReadAllText($unrelated) -eq 'keep') 'Unrelated data removed'
    Assert-Test (@(Get-ChildItem -Path $box -Filter '*.lnk').Count -eq 0) 'Stale shortcuts'
    Write-Output 'PASS ordinary install, repair and removal, unrelated files retained (mocked shell and registration)'
    Set-TestInstall 'path'
    Assert-Refusal 10
    Set-TestInstall
    Copy-Item -LiteralPath $setup -Destination "$root\misplaced.exe"
    Assert-Refusal 13 "$root\misplaced.exe"
    [IO.File]::WriteAllText($reg, '2.14.2')
    Assert-Refusal 10
    Set-TestInstall
    Build-TestFile $app ($client.Replace('$VERSION','2.14.1.0').Replace('AssemblyProduct("MakeRealm Link")','AssemblyProduct("Other product")'))
    Assert-Refusal 10
    Set-TestInstall
    Build-TestSetup "$old\MakeRealmLink.exe"
    Assert-Refusal 14
    Build-TestSetup "$new\MakeRealmLink.exe"
    Write-Output 'PASS arguments, extraction, missing install, folder/registration mismatch and bad package'

    foreach ($step in 'THIRD_PARTY_NOTICES.txt','Uninstall.exe','MakeRealmLink.exe','registry') {
        Set-TestInstall $step
        Assert-Refusal 1
        Write-Output "PASS failed after $step, restored all original bytes"
    }
    Set-TestInstall
    $locked = [IO.File]::Open("$root\Uninstall.exe", 'Open', 'Read', 'Read')
    try { Assert-Refusal 1 } finally { $locked.Dispose() }
    Write-Output 'PASS a real file lock after replacing notices'

    Set-TestInstall
    $portable = Start-TestClient "$old\MakeRealmLink.exe" 2750
    Invoke-TestPackage '--update-only' 0
    Assert-Test (!$portable.HasExited) 'Unrelated copy blocked the update'
    Assert-Test (!(Test-Path $marker)) 'Unexpected restart'
    Test-Updated "$new\MakeRealmLink.exe"
    $portable.WaitForExit()
    Assert-Refusal 11
    $downgrade = Join-Path $box 'MakeRealmLink-Setup-old.exe'
    Build-TestFile $downgrade ($source.Replace("AssemblyVersion(""$vs"")",'AssemblyVersion("2.14.0.0")'))
    Assert-Refusal 11 $downgrade
    Write-Output 'PASS update-only kept quiet, ignored another copy and refused re-install/downgrade'

    Set-TestInstall
    $active = Start-TestClient $app 2800
    $updating = Start-Process -FilePath $setup -WindowStyle Hidden -PassThru -ArgumentList '--update-only'
    Start-Sleep -Milliseconds 650
    Invoke-TestPackage '--update-only' 12
    $updating.WaitForExit()
    $active.WaitForExit()
    Assert-Test ($active.ExitCode -eq 0 -and $updating.ExitCode -eq 0) 'Primary update did not wait for natural exit'
    Test-Updated "$new\MakeRealmLink.exe"
    Write-Output 'PASS same-path wait, natural exit and second updater refused'

    if(!$SkipTimeout){
        Set-TestInstall
        $active = Start-TestClient $app 33400
        $watch = [Diagnostics.Stopwatch]::StartNew()
        Assert-Refusal 12
        Assert-Test (!$active.HasExited -and $watch.Elapsed.TotalSeconds -ge 29.8) 'Busy wait failed or killed a process'
        $active.WaitForExit()
        Assert-Test ($active.ExitCode -eq 0) 'Fixture failed'
        Write-Output 'PASS 30 second timeout with client still alive and old files intact'
    }

    Set-TestInstall
    Invoke-TestPackage '--update-installed' 0
    Test-Updated "$new\MakeRealmLink.exe"
    Assert-Test ([IO.File]::ReadAllText($marker) -eq $vs) 'Synthetic client did not restart in its own directory'
    Assert-Test (!(Test-Path $warnings)) 'Unexpected dialog'
    Write-Output 'PASS --update-installed launched only the synthetic new application'

    Set-TestInstall
    $fixtureSource = $source
    $source = $source.Replace('if (IsRunning()) return 0;', 'TestKey.Fail("launch"); if (IsRunning()) return 0;')
    Build-TestSetup "$new\MakeRealmLink.exe"
    [IO.File]::WriteAllText($fault, 'launch')
    Invoke-TestPackage '--update-installed' 16
    Test-Updated "$new\MakeRealmLink.exe"
    Assert-Test (Test-Path -LiteralPath $warnings) 'Missing restart guidance'
    [IO.File]::Delete($warnings)
    $source = $fixtureSource
    Build-TestSetup "$new\MakeRealmLink.exe"
    Write-Output 'PASS failed restart retained verified new files and reported code 16'

    if($PriorProgram -or $PriorSetup -or $NewProgram) {
        Assert-Test ($PriorProgram -and $PriorSetup -and $NewProgram) 'Provide all three payload paths together'
        Set-TestInstall
        $version = ([version][Diagnostics.FileVersionInfo]::GetVersionInfo((Resolve-Path -LiteralPath $PriorProgram).Path).FileVersion).ToString(3)
        [IO.File]::WriteAllText($reg, $version)
        Copy-Item -LiteralPath $PriorProgram -Destination $app -Force
        Copy-Item -LiteralPath $PriorSetup -Destination "$root\Uninstall.exe" -Force
        # Never launch a supplied binary. Explicitly disable the restart path too.
        $fixtureSource = $source
        $source = $source.Replace('Process.Start(start)', '((Process)null)')
        Build-TestSetup (Resolve-Path -LiteralPath $NewProgram).Path
        Invoke-TestPackage '--update-only' 0
        Test-Updated $NewProgram
        $source = $fixtureSource
        Build-TestSetup "$new\MakeRealmLink.exe"
        Write-Output "PASS real PE resources $version -> $release (isolated, no restart)"
    }

    Set-TestInstall 'rollback'
    Invoke-TestPackage '--update-only' 15
    Assert-Test (@(Get-ChildItem -Path $root -Filter '.mrl-*.old.MakeRealmLink.exe' -Force).Count -eq 1) 'No recovery copy'
    Write-Output 'PASS failure to roll back preserves recovery copy and returns 15'

    $moved = Join-Path $box 'off-limits'
    Assert-Test ((Get-Item -LiteralPath $root).FullName -eq (Join-Path $tmp "$id\Programs\MakeRealmLink") -and
                 $moved -eq (Join-Path $tmp "$id\off-limits")) 'Fixture path escaped'
    Move-Item -LiteralPath $root -Destination $moved
    New-Item -ItemType Junction -Path $root -Target $moved | Out-Null
    try {
        $initial = Get-TestSnapshot
        Invoke-TestPackage '--update-only' 13
        Assert-Test ((Get-TestSnapshot) -eq $initial) 'Junction target was modified'
    } finally {
        $junction = Get-Item -LiteralPath $root -Force
        if ($junction.LinkType -eq 'Junction' -and $junction.Target -eq $moved) {
            [IO.Directory]::Delete($root, $false)
        }
    }
    Write-Output 'PASS junction refused, target preserved'
} finally {
    $folder = Get-Item -LiteralPath $box -Force
    if ($folder.FullName -eq (Join-Path $tmp $id) -and $folder.Name -match '^mrl-setup-[a-f0-9]{32}$' -and
        !($folder.Attributes -band [IO.FileAttributes]::ReparsePoint) -and
        !(Get-ChildItem -LiteralPath $box -Recurse -Force | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint })) {
        [IO.Directory]::Delete($folder.FullName, $true)
    }
}
