@echo off
chcp 65001 >nul
setlocal DisableDelayedExpansion
cd /d "%~dp0"
title 干点啥 5.9.7 - 更新
set "WRANGLER=%LOCALAPPDATA%\TodayWhatDeploy\tools\node_modules\.bin\wrangler.cmd"
set "LOG=%~dp0deploy-result.log"
echo 干点啥 5.9.7 更新助手
 echo 本次只更新程序，不修改密钥或删除数据。
if not exist "%WRANGLER%" goto missing
if not exist "wrangler.jsonc" goto missing
if not exist "public\index.html" goto missing
call "%WRANGLER%" whoami
if errorlevel 1 goto authfail
echo.
echo 请确认上方是原 today-what 所在账号，并已导出个人备份。
set "ANSWER="
set /p "ANSWER=输入 Y 并按回车开始更新，其他输入取消："
if /I not "%ANSWER%"=="Y" goto cancelled
echo 正在部署，请等待。详细输出会保存在 deploy-result.log。
call "%WRANGLER%" deploy > "%LOG%" 2>&1
set "RESULT=%ERRORLEVEL%"
type "%LOG%"
if not "%RESULT%"=="0" goto failed
echo.
echo 部署命令执行成功。请确认上方网址是原网址，并在应用内检查更新。
echo 不需要重新设置密钥。
pause
exit /b 0
:missing
echo 未找到已安装的部署工具或工程文件。请查看 README_FIRST.md。
pause
exit /b 1
:authfail
echo 原授权不可用，请先检查 Cloudflare 登录。没有执行部署。
pause
exit /b 1
:cancelled
echo 已取消，没有执行部署。
pause
exit /b 0
:failed
echo 部署未完成。请保留 deploy-result.log，不要删除网站或清除浏览器数据。
pause
exit /b 1
