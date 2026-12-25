@echo off
wsl -d Ubuntu --cd "%~dp0" -- bash ./release.sh %*
exit /b %errorlevel%
