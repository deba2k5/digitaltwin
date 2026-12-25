@echo off
cd /d "%~dp0"
where py >nul 2>nul && (set PY=py -3) || (set PY=python)
if not exist .venv\Scripts\python.exe (
  echo First run: setting up...
  %PY% -m venv .venv || (echo Install Python 3.9 or newer from python.org, then run this again. & pause & exit /b 1)
)
.venv\Scripts\python -c "import psutil, numpy" 2>nul || .venv\Scripts\python -m pip install -q -r requirements.txt || (echo Could not install packages. Check your internet connection. & pause & exit /b 1)
.venv\Scripts\python twinge.py %*
pause
