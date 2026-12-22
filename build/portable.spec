from pathlib import Path
from PyInstaller.utils.hooks import collect_all
import os
app = Path(SPECPATH).parent
datas = [(str(app/f), ".") for f in ("Link.ico","THIRD_PARTY_NOTICES.txt")]
datas.append((str(app/"web"),"web"))
datas.append((str(app/"runner"),"runner"))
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
        icon=str(app/"Link.ico"),version=str(app/"build"/"version.txt"))
