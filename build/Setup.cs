using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;
using Microsoft.Win32.SafeHandles;

[assembly: AssemblyTitle("MakeRealm Link Setup")]
[assembly: AssemblyVersion("2.16.0.0")]

class Setup {
    const string Name = "MakeRealm Link";
    const string RegKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\MakeRealmLink";
    const string Busy = "请先保存草稿，在系统托盘右击图标并选择「退出 MakeRealm Link」，再关闭独立应答器。没有托盘的旧版可直接关闭主窗口。";
    static readonly Assembly Package = Assembly.GetExecutingAssembly();
    static readonly Version Release = Package.GetName().Version;
    static readonly string Self = Package.Location;
    static readonly string Local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    static readonly string Programs = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
    static readonly string Root = Path.Combine(Local, "Programs", "MakeRealmLink");
    static readonly string Exe = Path.Combine(Root, "MakeRealmLink.exe");
    static readonly string Notice = Path.Combine(Root, "THIRD_PARTY_NOTICES.txt");
    static readonly string Uninstall = Path.Combine(Root, "Uninstall.exe");
    static readonly string Menu = Path.Combine(Programs, "MakeRealm Link.lnk");
    static readonly string DeskMenu = Path.Combine(Programs, "MakeRealm Link 远程任务.lnk");
    static readonly string RunnerMenu = Path.Combine(Programs, "MakeRealm Link 自动应答器.lnk");

    // --update-only is silent. 0 success, 1 failure (prior installation preserved),
    // 2 invalid arguments, 3 extraction folder exists, 10 invalid installation,
    // 11 non-upgrade, 12 busy, 13 unsafe path, 14 damaged package, 15 incomplete
    // rollback, 16 installed but unable to restart (--update-installed only).
    sealed class Failure : Exception {
        internal readonly int Code;
        internal Failure(int code, string reason) : base(reason) { Code = code; }
    }

    static bool Equal(string a, string b) {
        return String.Equals(a, b, StringComparison.OrdinalIgnoreCase);
    }

    static string Digest(Stream source) {
        using (var sha = SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(source)).Replace("-", "");
    }

    static string HashFile(string path) {
        using (var stream = File.OpenRead(path)) return Digest(stream);
    }

    // A dangling junction/symlink can make File.Exists return false. Inspect
    // every component, including the final entry, before replacing anything.
    static bool CheckedPath(string path, bool directory) {
        if (String.IsNullOrEmpty(path) || !Path.IsPathRooted(path) ||
            path.Length < 3 || path[1] != ':' || path[2] != '\\' ||
            !Equal(Path.GetFullPath(path), path) || path.IndexOf(':', 2) >= 0 ||
            new DriveInfo(path.Substring(0, 3)).DriveType == DriveType.Network)
            throw new Failure(13, "请选择当前账户下的本地安装目录。");
        var components = new Stack<string>();
        for (var part = path; part != null; part = Path.GetDirectoryName(part))
            components.Push(part);
        foreach (var part in components) {
            try {
                var attrs = File.GetAttributes(part);
                if ((attrs & FileAttributes.ReparsePoint) != 0 ||
                    ((attrs & FileAttributes.Directory) != 0) != (part != path || directory))
                    throw new Failure(13, "路径包含重解析点或文件类型不匹配，已停止。");
            } catch (FileNotFoundException) { return false; }
              catch (DirectoryNotFoundException) { return false; }
        }
        return true;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern SafeFileHandle CreateFile(string path, uint access, FileShare share,
        IntPtr security, FileMode mode, uint flags, IntPtr template);

    static SafeFileHandle HoldDirectory(string path) {
        if (!CheckedPath(path, true)) throw new Failure(10, "找不到安装目录。");
        // Do not share DELETE: keep this directory in place for the transaction.
        var handle = CreateFile(path, 0, FileShare.Read | FileShare.Write, IntPtr.Zero,
                                FileMode.Open, 0x02000000 | 0x00200000, IntPtr.Zero);
        try {
            if (handle.IsInvalid || !CheckedPath(path, true))
                throw new Failure(13, "无法锁定当前用户的安装目录。");
            return handle;
        } catch { handle.Dispose(); throw; }
    }

    static int Exclusive(Func<int> action) {
        string key;
        using (var bytes = new MemoryStream(Encoding.UTF8.GetBytes(Root.ToUpperInvariant())))
            key = Digest(bytes);
        using (var gate = new Mutex(false, @"Global\MakeRealmLink.Setup." + key)) {
            bool acquired;
            try { acquired = gate.WaitOne(0); }
            catch (AbandonedMutexException) { acquired = true; }
            if (!acquired) throw new Failure(12, "另一项安装或卸载操作正在进行。请等待它完成。");
            try { return action(); }
            finally { gate.ReleaseMutex(); }
        }
    }

    static bool IsRunning() {
        // The PyInstaller launcher and its child (including --responder) have
        // the same file name. Never act on a portable copy in another folder.
        bool found = false;
        foreach (var p in Process.GetProcessesByName("MakeRealmLink")) {
            using (p) {
                try {
                    if (Equal(p.MainModule.FileName, Exe)) found = true;
                } catch (System.ComponentModel.Win32Exception) { }
                  catch (InvalidOperationException) { }
            }
        }
        return found;
    }

    static void WaitForExit(bool wait) {
        var timer = Stopwatch.StartNew();
        while (IsRunning()) {
            if (!wait || timer.ElapsedMilliseconds >= 30000)
                throw new Failure(12, "聊天窗口或应答器仍在运行，未强行关闭。\n\n" + Busy);
            Thread.Sleep(250);
        }
    }

    static Version FileVersion(FileVersionInfo file) {
        return new Version(file.FileMajorPart, file.FileMinorPart, file.FileBuildPart, file.FilePrivatePart);
    }

    static bool Identifies(string program, string setup, Version version, bool allowLegacy) {
        var app = FileVersionInfo.GetVersionInfo(program);
        var installer = FileVersionInfo.GetVersionInfo(setup);
        if (installer.FileDescription != Name + " Setup" || FileVersion(installer) != version)
            return false;
        // Older clients without a version resource can only be upgraded by
        // hand after the normal confirmation, never via an unattended command.
        if (allowLegacy && version < new Version(2, 14, 0, 0) &&
            FileVersion(app) == new Version(0, 0, 0, 0)) return true;
        return app.ProductName == Name && app.FileDescription == Name &&
               Equal(app.OriginalFilename, "MakeRealmLink.exe") && FileVersion(app) == version;
    }

    static Failure NotInstalled() {
        return new Failure(10, "没有找到属于当前用户、文件与版本信息一致的 MakeRealm Link 安装。请使用完整安装包检查或修复。");
    }

    static string Value(RegistryKey key, string name) {
        return key.GetValue(name, null, RegistryValueOptions.DoNotExpandEnvironmentNames) as string;
    }

    static Version Installed(RegistryKey key, bool allowLegacy) {
        Version disk;
        if (key == null || Value(key, "DisplayName") != Name ||
            !Equal(Value(key, "InstallLocation"), Root) || !Equal(Value(key, "DisplayIcon"), Exe) ||
            !Equal(Value(key, "UninstallString"), "\"" + Uninstall + "\"") ||
            !Version.TryParse(Value(key, "DisplayVersion"), out disk) ||
            !CheckedPath(Exe, false) || !CheckedPath(Uninstall, false) || !CheckedPath(Notice, false))
            throw NotInstalled();
        disk = new Version(disk.Major, disk.Minor, Math.Max(disk.Build, 0), Math.Max(disk.Revision, 0));
        if (!Identifies(Exe, Uninstall, disk, allowLegacy)) throw NotInstalled();
        return disk;
    }

    static Stream Payload(string resource) {
        Stream input = resource == null ? File.OpenRead(Self) : Package.GetManifestResourceStream(resource);
        if (input == null || input.Length == 0) {
            if (input != null) input.Dispose();
            throw new Failure(14, "安装包内容缺失。请重新下载。");
        }
        return input;
    }

    static void Verify(string path, string expected, int code) {
        if (!CheckedPath(path, false) || HashFile(path) != expected)
            throw new Failure(code, "文件完整性检查未通过。");
    }

    // Stage each file beside its final destination (one volume), then exchange
    // the file atomically. Retain the exact original until all checks pass.
    sealed class Swap {
        internal readonly string Target, Stage, Backup;
        readonly string resource;
        string original, replacement;
        bool staged, started, created;
        internal Swap(string resourceName, string destination) {
            resource = resourceName;
            Target = destination;
            string prefix = Path.Combine(Path.GetDirectoryName(Target), ".mrl-" + Guid.NewGuid().ToString("N"));
            Stage = prefix + ".new." + Path.GetFileName(Target);
            Backup = prefix + ".old." + Path.GetFileName(Target);
        }

        internal void Prepare(bool existing) {
            if (CheckedPath(Target, false) != existing) throw NotInstalled();
            if (existing) original = HashFile(Target);
            if (CheckedPath(Stage, false) || CheckedPath(Backup, false))
                throw new Failure(13, "临时文件已存在。");
            using (var input = Payload(resource)) {
                replacement = Digest(input);
                input.Position = 0;
                using (var output = new FileStream(Stage, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                    staged = true;
                    input.CopyTo(output);
                    output.Flush(true);
                }
            }
            Verify(Stage, replacement, 14);
        }

        internal void Apply() {
            Verify(Stage, replacement, 14);
            if (original != null) {
                Verify(Target, original, 10);
                if (CheckedPath(Backup, false)) throw new Failure(13, "备份路径不可用。");
                started = true;
                File.Replace(Stage, Target, Backup);
                Verify(Backup, original, 1);
            } else {
                if (CheckedPath(Target, false)) throw new Failure(13, "目标文件已存在。");
                File.Move(Stage, Target);
                created = true;
            }
            staged = false;
            Verify(Target, replacement, 14);
        }

        void RestoreOnce() {
            if (created) {
                Verify(Target, replacement, 1);
                File.Delete(Target);
            }
            if (!started) return;
            if (CheckedPath(Backup, false)) {
                Verify(Backup, original, 1);
                if (CheckedPath(Target, false)) {
                    if (HashFile(Target) == original) {
                        // A failed exchange may have left both copies intact.
                        File.Delete(Backup);
                        return;
                    }
                    Verify(Target, replacement, 1);
                    if (CheckedPath(Stage, false)) throw new IOException("临时文件仍在使用。");
                    File.Replace(Backup, Target, Stage);
                    staged = true;
                } else File.Move(Backup, Target);
            }
            Verify(Target, original, 1);
        }

        internal void Restore() {
            // File version readers and antivirus scanners may temporarily hold
            // the newly swapped PE. Keep a recovery copy if the lock persists.
            for (int attempt = 0; ; attempt++) {
                try { RestoreOnce(); return; }
                catch (IOException) { if (attempt == 20) throw; }
                catch (UnauthorizedAccessException) { if (attempt == 20) throw; }
                Thread.Sleep(75);
            }
        }

        internal void Tidy(bool success) {
            try {
                if (staged && CheckedPath(Stage, false)) File.Delete(Stage);
                if (success && started && CheckedPath(Backup, false)) {
                    Verify(Backup, original, 1);
                    File.Delete(Backup);
                }
            } catch (Exception) { /* A locked leftover must not undo a committed update. */ }
        }
    }

    static void Shortcut(dynamic shell, string path, string argument, string description, List<string> added) {
        if (CheckedPath(path, false)) return; // never replace a user's existing shortcut
        dynamic link = shell.CreateShortcut(path);
        link.TargetPath = Exe;
        link.WorkingDirectory = Root;
        link.Arguments = argument;
        link.Description = description;
        link.IconLocation = Exe + ",0";
        link.Save();
        added.Add(path);
    }

    static void WriteRegistration(RegistryKey key) {
        key.SetValue("DisplayName", Name);
        key.SetValue("DisplayIcon", Exe);
        key.SetValue("InstallLocation", Root);
        key.SetValue("UninstallString", "\"" + Uninstall + "\"");
        key.SetValue("NoModify", 1);
        key.SetValue("NoRepair", 1);
    }

    static void SetVersion(RegistryKey key, string version) {
        key.SetValue("DisplayVersion", version, RegistryValueKind.String);
        key.Flush();
        if (Value(key, "DisplayVersion") != version)
            throw new IOException("未能写入安装版本。");
    }

    static void Install(bool update) {
        if (String.IsNullOrEmpty(Local) || !CheckedPath(Self, false) ||
            Self.StartsWith(Root + "\\", StringComparison.OrdinalIgnoreCase))
            throw new Failure(13, "请使用安装目录之外的安装包。");
        if (!CheckedPath(Root, true)) {
            if (update) throw NotInstalled();
            Directory.CreateDirectory(Root);
        }
        using (var parent = HoldDirectory(Path.GetDirectoryName(Root)))
        using (var folder = HoldDirectory(Root))
        using (var prior = Registry.CurrentUser.OpenSubKey(RegKey, true)) {
            bool existing = prior != null;
            string oldText = null;
            if (existing) {
                Version version = Installed(prior, !update);
                if (Release < version || (update && Release == version))
                    throw new Failure(11, "本机已经安装相同或更高版本，请保留当前版本。");
                oldText = Value(prior, "DisplayVersion");
            } else if (update || CheckedPath(Exe, false) || CheckedPath(Uninstall, false) ||
                                 CheckedPath(Notice, false)) {
                throw NotInstalled();
            }

            WaitForExit(update);
            var program = new Swap("program", Exe);
            var installer = new Swap(null, Uninstall);
            // Switch the executable last, after its two supporting files.
            var entries = new[] { new Swap("notices", Notice), installer, program };
            var added = new List<string>();
            bool committed = false, changingVersion = false, newKey = false;
            try {
                foreach (var entry in entries) entry.Prepare(existing);
                if (!Identifies(program.Stage, installer.Stage, Release, false))
                    throw new Failure(14, "安装程序与主程序的版本或产品信息不一致。");
                WaitForExit(false);
                foreach (var entry in entries) {
                    if (existing && entry == program) WaitForExit(false);
                    entry.Apply();
                }

                if (!update) {
                    if (String.IsNullOrEmpty(Programs) || !CheckedPath(Programs, true))
                        throw new Failure(13, "无法安全访问开始菜单目录。");
                    dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
                    Shortcut(shell, Menu, "", "打开 MakeRealm Link 聊天窗口", added);
                    Shortcut(shell, RunnerMenu, "--responder", "连接本机模型或自己的 API，仅处理本次授权的点名", added);
                    Shortcut(shell, DeskMenu, "--desk", "使用默认浏览器打开远程任务，凭一次性邀请参与，无需登录", added);
                }
                if (existing) {
                    if (Value(prior, "DisplayVersion") != oldText) throw NotInstalled();
                    changingVersion = true;
                    SetVersion(prior, Release.ToString(3));
                    if (Installed(prior, false) != Release) throw NotInstalled();
                } else {
                    using (var key = Registry.CurrentUser.CreateSubKey(RegKey)) {
                        newKey = true;
                        WriteRegistration(key);
                        SetVersion(key, Release.ToString(3));
                        if (Installed(key, false) != Release) throw NotInstalled();
                    }
                }
                committed = true;
            } catch {
                bool recovered = true;
                for (int i = entries.Length - 1; i >= 0; i--) {
                    try { entries[i].Restore(); }
                    catch (Exception) { recovered = false; }
                }
                try {
                    if (changingVersion && Value(prior, "DisplayVersion") != oldText)
                        SetVersion(prior, oldText);
                    if (newKey) Registry.CurrentUser.DeleteSubKey(RegKey, false);
                } catch (Exception) { recovered = false; }
                foreach (var path in added) {
                    try { if (CheckedPath(path, false)) File.Delete(path); }
                    catch (Exception) { recovered = false; }
                }
                if (!recovered)
                    throw new Failure(15, "未能完整恢复原安装。请保留安装目录内的 .mrl- 备份文件，检查访问权限后再修复。");
                throw;
            } finally {
                foreach (var entry in entries) entry.Tidy(committed);
            }
        }
    }

    static int Launch() {
        try {
            if (IsRunning()) return 0;
            var start = new ProcessStartInfo(Exe) { UseShellExecute = false, WorkingDirectory = Root };
            start.EnvironmentVariables["PYINSTALLER_RESET_ENVIRONMENT"] = "1";
            using (var process = Process.Start(start)) {
                if (process == null) throw new IOException();
            }
            return 0;
        } catch (Exception) {
            throw new Failure(16, "已经安装新版本。请从开始菜单打开 MakeRealm Link。");
        }
    }

    static void CheckUninstall() {
        WaitForExit(false);
        using (var key = Registry.CurrentUser.OpenSubKey(RegKey))
            if (Installed(key, false) != Release) throw NotInstalled();
        Verify(Uninstall, HashFile(Self), 10);
    }

    static int Remove() {
        using (var folder = HoldDirectory(Root)) {
            CheckUninstall();
            foreach (var path in new[] { Menu, DeskMenu, RunnerMenu }) {
                if (!CheckedPath(path, false)) continue;
                dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
                dynamic link = shell.CreateShortcut(path);
                if (Equal(link.TargetPath, Exe)) File.Delete(path);
            }
            // Remove only the current installation's exact, opt-in logon entry.
            using (var run = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", true)) {
                if (run != null && Value(run, "MakeRealmLink") == "\"" + Exe + "\" --login-start"
                        && run.GetValueKind("MakeRealmLink") == RegistryValueKind.String)
                    run.DeleteValue("MakeRealmLink", false);
            }
            File.Delete(Exe);
            File.Delete(Notice);
            File.Delete(Uninstall);
            Registry.CurrentUser.DeleteSubKey(RegKey, false);
        }
        if (CheckedPath(Root, true) && Directory.GetFileSystemEntries(Root).Length == 0)
            Directory.Delete(Root, false);
        return 0;
    }

    static int Extract() {
        var folder = Path.Combine(Path.GetDirectoryName(Self), "test-extract");
        if (CheckedPath(folder, true)) return 3;
        Directory.CreateDirectory(folder);
        using (var held = HoldDirectory(folder)) {
            foreach (var item in new[] { new Swap("program", Path.Combine(folder, "binary.exe")),
                                         new Swap("notices", Path.Combine(folder, "licenses.txt")) }) {
                try { item.Prepare(false); item.Apply(); }
                finally { item.Tidy(false); }
            }
        }
        return 0;
    }

    [STAThread] static int Main(string[] args) {
        if (args.Length > 1) return 2;
        string command = args.Length == 0 ? "" : args[0];
        bool silent = command == "--update-only" || command == "--extract-test";
        try {
            if (command == "--extract-test") return Extract();
            if (command == "--update-installed" || command == "--update-only") {
                return Exclusive(delegate {
                    Install(true);
                    return silent ? 0 : Launch();
                });
            }
            Application.EnableVisualStyles();
            if (command == "--finish-remove") {
                Guid id;
                const string prefix = "MakeRealmUninstall-";
                string file = Path.GetFileNameWithoutExtension(Self);
                if (!file.StartsWith(prefix, StringComparison.Ordinal) ||
                    !Guid.TryParseExact(file.Substring(prefix.Length), "N", out id) ||
                    !Equal(Path.GetDirectoryName(Self), Path.GetTempPath().TrimEnd('\\'))) return 2;
                Thread.Sleep(1200);
                Exclusive(Remove);
                MessageBox.Show("已卸载。用户数据保留在本机。", Name);
                return 0;
            }
            if (args.Length != 0) return 2;
            if (Equal(Self, Uninstall)) {
                if (MessageBox.Show("卸载 MakeRealm Link？本机数据将保留。\n\n" + Busy,
                        Name, MessageBoxButtons.OKCancel) != DialogResult.OK) return 0;
                return Exclusive(delegate {
                    CheckUninstall();
                    string helper = Path.Combine(Path.GetTempPath(), "MakeRealmUninstall-" + Guid.NewGuid().ToString("N") + ".exe");
                    if (CheckedPath(helper, false)) throw new Failure(13, "临时文件已存在。");
                    File.Copy(Self, helper);
                    Verify(helper, HashFile(Self), 14);
                    Process.Start(helper, "--finish-remove");
                    return 0;
                });
            }
            if (MessageBox.Show("安装或更新 MakeRealm Link " + Release.ToString(3) + "？仅当前用户，无需管理员权限。\n\n" +
                    Root + "\n\n" + Busy + "\n\n保留本机数据和三个开始菜单入口。不会更改自动回复或开机自启动设置。",
                    Name, MessageBoxButtons.OKCancel, MessageBoxIcon.Information) != DialogResult.OK) return 0;
            Exclusive(delegate { Install(false); return 0; });
            if (MessageBox.Show("已安装。聊天窗口按 × 后会留在系统托盘。\n\n现在打开 MakeRealm Link？",
                    Name, MessageBoxButtons.YesNo) == DialogResult.Yes) return Launch();
            return 0;
        } catch (Exception e) {
            var failure = e as Failure;
            int code = failure == null ? 1 : failure.Code;
            if (!silent) {
                string message = e.Message;
                if (command == "--update-installed" && (code == 1 || code == 11 || code == 12 || code == 14))
                    message += "\n\n请等所有安装操作结束。如果原程序已退出，可从开始菜单重新打开 MakeRealm Link。";
                MessageBox.Show(message, Name, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
            return code;
        }
    }
}
