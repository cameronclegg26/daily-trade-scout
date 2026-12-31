@echo off
cd /d "%~dp0"
set MODE=live
echo ============================================================
echo  LIVE Vest Primary trading. Real orders will be sent.
echo  Hard risk caps stay on. Ctrl+C or create a STOP file to halt.
echo ============================================================
npx tsx bot\trader\trader.ts --confirm-live
pause
