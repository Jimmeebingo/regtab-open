@goto :launcher
r"""
:launcher
@echo off
setlocal EnableExtensions DisableDelayedExpansion
title RegTab Local Server

python -c "from http.server import ThreadingHTTPServer" >nul 2>&1
if not errorlevel 1 goto :use_python

py -3 -c "from http.server import ThreadingHTTPServer" >nul 2>&1
if not errorlevel 1 goto :use_py

echo Python 3 is required. Install Python and enable its launcher or add it to PATH.
pause
exit /b 1

:use_python
python -u -x "%~f0"
goto :finished

:use_py
py -3 -u -x "%~f0"

:finished
set "REGTAB_EXIT=%ERRORLEVEL%"
if not "%REGTAB_EXIT%"=="0" pause
exit /b %REGTAB_EXIT%
"""

# Python's -x option skips the first line. CMD skips this code by exiting above.
import sys
import webbrowser
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


def main():
    project = Path(__file__).resolve().parent
    required = ("index.html", "styles.css", "src/app.js")
    missing = [name for name in required if not (project / name).is_file()]
    if missing:
        print("Keep run-regtab.cmd in the RegTab project folder.", file=sys.stderr)
        print("Missing files: " + ", ".join(missing), file=sys.stderr)
        return 1

    handler = partial(SimpleHTTPRequestHandler, directory=project)
    try:
        with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
            url = f"http://127.0.0.1:{server.server_port}/"
            print(f"RegTab: {url}")
            print(f"Tests:  {url}tests/run-tests.html")
            print("Close this window to stop RegTab.")
            try:
                opened = webbrowser.open(url)
            except (OSError, ValueError, webbrowser.Error):
                opened = False
            if not opened:
                print("Open the RegTab address above in your browser.")
            server.serve_forever()
    except KeyboardInterrupt:
        print("\nRegTab stopped.")
    except OSError as error:
        print(f"Could not start RegTab: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
