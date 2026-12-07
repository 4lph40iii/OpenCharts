@echo off
title OpenCharts MT5 bridge
cd /d "%~dp0"
where python >nul 2>nul
if errorlevel 1 (
  echo Python is not installed. Get it from https://www.python.org/downloads/ ^(tick "Add python.exe to PATH"^), then run this file again.
  pause
  exit /b 1
)
python -m pip install --quiet --disable-pip-version-check MetaTrader5
python opencharts_mt5_bridge.py %*
pause
