using System;
using System.IO;
using System.Diagnostics;
using System.Reflection;
using System.Windows.Forms;
using Microsoft.Win32;
[assembly: AssemblyTitle("MakeRealm Link Setup")]
[assembly: AssemblyVersion("2.14.0.0")]
class Setup {
 const string Name="MakeRealm Link";
 const string RegKey=@"Software\Microsoft\Windows\CurrentVersion\Uninstall\MakeRealmLink";
 static string root=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs","MakeRealmLink");
 static string menu=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs),"MakeRealm Link.lnk");
 static string runnerMenu=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs),"MakeRealm Link 自动应答器.lnk");
 static string deskMenu=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs),"MakeRealm Link 远程任务.lnk");
 static string exe=Path.Combine(root,"MakeRealmLink.exe");
 static string notice=Path.Combine(root,"THIRD_PARTY_NOTICES.txt");
 static string uninstall=Path.Combine(root,"Uninstall.exe");
 static void Write(string name,string dest){
   var tmp=dest+"."+Guid.NewGuid().ToString("N");
   using(var input=Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
   using(var output=new FileStream(tmp, FileMode.CreateNew,FileAccess.Write))input.CopyTo(output);
   try{if(File.Exists(dest))File.Replace(tmp,dest,null);else File.Move(tmp,dest);}
   finally{if(File.Exists(tmp))File.Delete(tmp);}
 }
 static void Check(){
   if(Directory.Exists(root)&&(File.GetAttributes(root)&FileAttributes.ReparsePoint)!=0)throw new IOException("安装目录是链接，已停止。");
 }
 static void Remove(){
   Check();
   File.Delete(exe);File.Delete(notice);File.Delete(menu);File.Delete(deskMenu);File.Delete(runnerMenu);File.Delete(uninstall);
   Registry.CurrentUser.DeleteSubKeyTree(RegKey,false);
   if(Directory.GetFileSystemEntries(root).Length==0)Directory.Delete(root,false);
 }
 static void Shortcut(dynamic shell,string path,string argument,string description){
   dynamic link=shell.CreateShortcut(path);
   link.TargetPath=exe;link.WorkingDirectory=root;link.Arguments=argument;
   link.Description=description;link.IconLocation=exe+",0";link.Save();
 }
 [STAThread] static int Main(string[] args){
   try{
     Application.EnableVisualStyles();
     string self=Assembly.GetExecutingAssembly().Location;
     if(args.Length==1&&args[0]=="--extract-test"){
       var folder=Path.Combine(Path.GetDirectoryName(self),"test-extract");
       if(Directory.Exists(folder))return 3;
       Directory.CreateDirectory(folder);Write("program",Path.Combine(folder,"binary.exe"));Write("notices",Path.Combine(folder,"licenses.txt"));return 0;
     }
     if(args.Length==1&&args[0]=="--finish-remove"){
       if(!Path.GetFileName(self).StartsWith("MakeRealmUninstall-")||Path.GetDirectoryName(self).TrimEnd('\\')!=Path.GetTempPath().TrimEnd('\\'))return 1;
       System.Threading.Thread.Sleep(1200);Remove();
       MessageBox.Show("已卸载。用户数据保留在本机。",Name);return 0;
     }
     if(string.Equals(self,uninstall,StringComparison.OrdinalIgnoreCase)){
       if(MessageBox.Show("卸载 MakeRealm Link？本机数据将保留。请先关闭程序。",Name,MessageBoxButtons.OKCancel)!=DialogResult.OK)return 0;
       string helper=Path.Combine(Path.GetTempPath(),"MakeRealmUninstall-"+Guid.NewGuid().ToString("N")+".exe");
       File.Copy(self,helper);Process.Start(helper,"--finish-remove");return 0;
     }
     if(MessageBox.Show("安装或更新 MakeRealm Link？仅当前用户，无需管理员权限。请先关闭旧版程序。\n\n"+root+"\n\n开始菜单将添加主程序、自动应答器和远程任务。安装不会开启自动回复。远程任务在默认浏览器打开，受邀方无需登录。保留原有本机记录。",Name,MessageBoxButtons.OKCancel,MessageBoxIcon.Information)!=DialogResult.OK)return 0;
     Check();Directory.CreateDirectory(root);
     Write("program",exe);Write("notices",notice);File.Copy(self,uninstall,true);
     dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
     Shortcut(shell,menu,"","打开 MakeRealm Link 聊天窗口");
     Shortcut(shell,runnerMenu,"--responder","连接本机模型或自己的 API，仅处理本次授权的点名");
     Shortcut(shell,deskMenu,"--desk","使用默认浏览器打开远程任务，凭一次性邀请参与，无需登录");
     using(var k=Registry.CurrentUser.CreateSubKey(RegKey)){
       k.SetValue("DisplayVersion","2.14.0");k.SetValue("DisplayName",Name);k.SetValue("DisplayIcon",exe);k.SetValue("InstallLocation",root);
       k.SetValue("UninstallString","\""+uninstall+"\"");k.SetValue("NoModify",1);k.SetValue("NoRepair",1);
     }
     if(MessageBox.Show("已安装。现在打开 MakeRealm Link？",Name,MessageBoxButtons.YesNo)==DialogResult.Yes)Process.Start(exe);
     return 0;
   }catch(Exception e){
     if(args.Length==0||args[0]!="--extract-test")MessageBox.Show("操作未完成。请检查目录权限并关闭正在运行的版本。\n"+e.Message,Name);return 1;
   }
 }
}
