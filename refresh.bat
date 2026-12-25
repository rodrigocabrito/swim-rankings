@echo off
setlocal
cd /d "%~dp0"
title Swim Rankings - Weekly Refresh

echo ============================================
echo   SWIM RANKINGS - WEEKLY REFRESH
echo ============================================
echo.

rem --- Locate Chrome ------------------------------------------------------
set "CHROME=C:\Program Files\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" (
  echo ERROR: Could not find Chrome. Edit refresh.bat and set the CHROME path.
  pause
  exit /b 1
)

rem --- Open debug Chrome on the first ranking page ------------------------
echo Opening Chrome (debug profile)...
start "" "%CHROME%" --remote-debugging-port=9222 --user-data-dir="%~dp0.chrome-cdp" "https://www.swimrankings.net/index.php?page=rankingDetail&clubId=65881&gender=1&course=LCM&agegroup=0&stroke=0&season=-1"

echo.
echo   A Chrome window opened.
echo   If you see the "Confirme que e humano" checkbox, click it so the
echo   ranking table loads. If the page is already showing rankings, great.
echo.
echo   Then press any key here to start the refresh...
pause >nul

rem Full refresh: clear and re-download every club. A full ~404-file run completes
rem fine (the earlier "rate-limit at ~95" was a false-502 detection bug, now fixed).
rem If a run is ever interrupted, run recover.bat instead (resumes, keeps files).
rem (rotate-downloads.js is still available for a lighter partial run if ever needed.)
echo.
echo Clearing previous downloads for a full refresh...
if exist "%~dp0downloads\*.xlsx" del /q "%~dp0downloads\*.xlsx"
if exist "%~dp0downloads\*.relays.json" del /q "%~dp0downloads\*.relays.json"

echo.
echo [1/5] Downloading from swimrankings...
call node scrape-cdp.js
if errorlevel 1 goto :failed

echo.
echo [2/5] Parsing files...
call node parse.js
if errorlevel 1 goto :failed

echo.
echo [3/5] Looking up full names of relay swimmers (skipped if blocked)...
call node scrape-cdp.js --athletes
if errorlevel 1 echo   Skipped or stopped early - names stay abbreviated until the next run.

echo.
echo [4/5] Parsing again with the full names...
call node parse.js
if errorlevel 1 goto :failed

echo.
echo [5/5] Uploading to Firestore...
call node upload.js
if errorlevel 1 goto :failed

echo.
echo ============================================
echo   DONE. The website will show fresh data
echo   within the hour: https://rankings-swim.vercel.app
echo ============================================
echo.
pause
exit /b 0

:failed
echo.
echo ############################################
echo   A STEP FAILED - see the messages above.
echo ############################################
echo.
pause
exit /b 1
