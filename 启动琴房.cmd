@echo off
chcp 65001 >nul
cd /d "%~dp0"
where python >nul 2>nul
if errorlevel 1 (
  echo 没找到 python。先装 Python 3.10 以上,再在这个目录里运行 pip install -r requirements.txt
  pause
  exit /b 1
)
if not exist ".env" (
  echo 没有 .env。照 .env.example 复制一份,填上你自己的两把密钥。
  pause
  exit /b 1
)
start "" cmd /c "timeout /t 4 >nul & start http://localhost:3072/guitar/"
python backend/server.py
pause
