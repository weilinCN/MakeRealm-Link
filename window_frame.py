"""Windows shell glue, never exposed as a general-purpose WebView bridge."""
from pathlib import Path
import ctypes
import sys


BASE = Path(__file__).resolve().parent


def dpi_aware():
    """Source launches do not have the packaged PerMonitorV2 manifest."""
    if sys.platform == 'win32' and not getattr(sys, 'frozen', False):
        try:
            ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
        except (AttributeError, OSError):
            pass


def install(form, command=None, *, dark=False, background=False, view=None):
    import clr
    from System import Action, String
    assembly = BASE / 'LinkFrame.dll' if getattr(sys, 'frozen', False) else BASE / 'dist' / 'LinkFrame.dll'
    if not assembly.is_file() and not getattr(sys, 'frozen', False):
        # Source checkouts work with the OS frame until the native module is built.
        return None
    clr.AddReference(str(assembly))
    from MakeRealm.Windows import LinkFrame
    frame = LinkFrame(form, view if view is not None else form.webview, command is not None,
                      dark, Action[String](command or (lambda _: None)))
    frame.BackgroundClose = background
    frame.Page(dark, False, 0)
    return frame
