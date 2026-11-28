"""MCP (Model Context Protocol) client infrastructure on the official SDK."""
import sys


def _ensure_pywin32() -> None:
    """The MCP SDK needs pywin32 on Windows. pywin32 puts `win32\\lib` (where `pywintypes` lives) on sys.path
    through its `pywin32.pth` file, which Python only reads for site-packages it set up itself. A process that
    reaches the venv's packages another way (base interpreter + PYTHONPATH, some IDE/debugger/test launchers)
    skips it and fails with "No module named 'pywintypes'". Processing that folder's .pth files fixes it."""
    if sys.platform != "win32":
        return
    try:
        import pywintypes  # noqa: F401
        return
    except ImportError:
        pass
    import importlib.util
    import site
    from pathlib import Path

    spec = importlib.util.find_spec("mcp")
    if spec and spec.origin:
        site.addsitedir(str(Path(spec.origin).resolve().parents[1]))  # runs pywin32.pth (+ its DLL bootstrap)


_ensure_pywin32()
