@echo off
setlocal
echo Building OJ AI for Windows (.exe)...
echo.
if not exist "node_modules" (
  echo Installing dependencies...
  call npm install
)
echo Installing Electron packaging tools...
call npm install --save-dev electron electron-builder
echo Compiling web and server bundle...
call npm run build
echo Packaging Windows .exe installer and portable build...
call npx electron-builder --win --config electron-builder.json
echo.
echo Done! Find your OJ AI .exe files inside the "release" folder.
pause
