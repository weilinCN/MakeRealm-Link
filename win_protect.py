"""Windows user-bound protection. Used for unrelated stores with separate entropy."""
import ctypes


class _Blob(ctypes.Structure):
    _fields_ = [('length', ctypes.c_uint32), ('data', ctypes.c_void_p)]


def protect_bytes(data, scope, protect):
    # No machine-wide flag, no plaintext fallback. Windows uses the current
    # logon and binds the ciphertext to these account/provider-specific bytes.
    crypt = ctypes.WinDLL('crypt32.dll', winmode=0x800)
    free = ctypes.WinDLL('kernel32.dll', winmode=0x800).LocalFree
    free.argtypes = [ctypes.c_void_p]
    free.restype = ctypes.c_void_p
    fn = crypt.CryptProtectData if protect else crypt.CryptUnprotectData
    ptr = ctypes.POINTER(_Blob)
    fn.argtypes = [ptr, ctypes.c_void_p, ptr, ctypes.c_void_p,
                   ctypes.c_void_p, ctypes.c_uint32, ptr]
    fn.restype = ctypes.c_int
    raw, entropy = ctypes.create_string_buffer(data), ctypes.create_string_buffer(scope)
    src, extra = _Blob(len(data), ctypes.addressof(raw)), _Blob(len(scope), ctypes.addressof(entropy))
    out = _Blob()
    try:
        if not fn(src, None, extra, None, None, 1, out) or not out.data:
            raise OSError('Windows 数据保护暂不可用。')
        return ctypes.string_at(out.data, out.length)
    finally:
        ctypes.memset(src.data, 0, src.length)
        if out.data:
            ctypes.memset(out.data, 0, out.length)
            free(out.data)
