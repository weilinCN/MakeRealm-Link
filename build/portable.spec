from pathlib import Path
from PyInstaller.utils.hooks import collect_all
import os
import subprocess
app = Path(SPECPATH).parent
native = Path(workpath)/"LinkFrame.dll"
csc = Path(os.environ["SystemRoot"])/"Microsoft.NET/Framework64/v4.0.30319/csc.exe"
subprocess.run([str(csc),"/nologo","/target:library","/platform:x64","/optimize+",
    "/codepage:65001","/out:"+str(native),*[str(app/"desktop"/file)
        for file in ("Caption.cs","Capsule.cs","Frame.cs")]],check=True)
datas = [(str(app/f), ".") for f in ("Link.ico","THIRD_PARTY_NOTICES.txt")]
datas.extend([(str(native),"."),(str(app/"desktop"/"shell.js"),"desktop"),
              (str(app/"desktop"/"update.html"),"desktop")])
datas.append((str(app/"web"),"web"))
datas.append((str(app/"runner"),"runner"))
datas.extend((str(app/"extension"/file),"extension") for file in (
    "wake.html","wake.css","wake-ui.js","wake-host.js","wake-worker.js",
    "icon40.png","icon128.png","wake-manifest.json"))
bins = []
hidden = ["server","webview.platforms.winforms","webview.platforms.edgechromium"]
for mod in ["clr_loader","pythonnet"]:
    d,b,h = collect_all(mod)
    datas+=d
    bins+=b
    hidden+=h
a = Analysis([str(app/"app.py")],pathex=[str(app)],binaries=bins,datas=datas,hiddenimports=hidden,
    excludes=["tkinter","PyQt5","PyQt6","PySide2","PySide6","gi","webview.platforms.qt","webview.platforms.gtk","webview.platforms.cef"])
def allow(entry):
    name=Path(entry[0]).name.lower()
    return not (name.startswith("api-ms-win-") or name=="ucrtbase.dll" or name.endswith(".jar"))
a.binaries=[t for t in a.binaries if allow(t)]
a.datas=[t for t in a.datas if allow(t)]
pyz=PYZ(a.pure)
exe=EXE(pyz,a.scripts,a.binaries,a.datas,[],name="MakeRealmLink",debug=False,strip=False,upx=False,console=False,
        icon=str(app/"Link.ico"),version=str(app/"build"/"version.txt"),manifest=str(app/"build"/"window.manifest"))
