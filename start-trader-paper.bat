@echo off
cd /d "%~dp0"
set MODE=paper
echo Starting Vest trader in PAPER mode. No orders will be sent.
npx tsx bot\trader\trader.ts
pause
