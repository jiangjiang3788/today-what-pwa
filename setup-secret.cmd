@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1 || (echo Install Node.js LTS from https://nodejs.org/ first. & pause & exit /b 1)
echo FIRST SETUP ONLY. Running this again rotates the key for every device.
choice /C YN /M "Set or rotate the cloud backup key"
if errorlevel 2 exit /b 0
echo Save this random key privately in your password manager. Do not send it to anyone.
node -e "console.log(require('node:crypto').randomBytes(24).toString('hex'))"
echo Copy the key above. Paste it at the next Wrangler secret prompt.
pause
call npx --yes wrangler@latest secret put BACKUP_SECRET
if errorlevel 1 (echo Secret setup failed. Retry using the same saved key or set it in the dashboard. & pause & exit /b 1)
echo Secret setup complete. Enter the same key in the app under My - Data and backup - Cloud backup.
pause
