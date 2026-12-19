@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1 || (echo Install Node.js LTS from https://nodejs.org/ first, then reopen this file. & pause & exit /b 1)
where npx >nul 2>&1 || (echo npm/npx is missing. Reinstall Node.js LTS. & pause & exit /b 1)
echo This deploys the existing Worker named today-what. Back up your local data first.
echo If V5.9.4 KV was configured, preserve its namespace ID in wrangler.jsonc.
echo SQLite sync storage is created by the migration in this project.
call npx --yes wrangler@latest login
if errorlevel 1 goto failed
call npx --yes wrangler@latest whoami
if errorlevel 1 goto failed
echo Check that this is the Cloudflare account containing your existing today-what Worker.
choice /C YN /M "Continue with deployment to this account"
if errorlevel 2 exit /b 0
call npx --yes wrangler@latest deploy
if errorlevel 1 goto failed
echo Deployment complete. Check that the printed URL is your original Worker URL.
echo First setup only: run setup-secret.cmd to set BACKUP_SECRET. If already set, reuse it.
pause
exit /b 0
:failed
echo Deployment did not finish. Do not delete the old Worker or clear browser data.
pause
exit /b 1
