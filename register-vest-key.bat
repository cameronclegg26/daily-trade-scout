@echo off
cd /d "%~dp0"
echo One-time Vest API registration for the Primary account.
echo The Primary private key is read from .env and then removed.
npx tsx bot\vest\register.ts
pause
