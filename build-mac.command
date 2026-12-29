#!/bin/bash
set -e
echo "Building OJ AI for macOS (.dmg & .app)..."
echo ""
if [ ! -d "node_modules" ]; then
  echo "Installing dependencies..."
  npm install
fi
echo "Installing Electron packaging tools..."
npm install --save-dev electron electron-builder
echo "Compiling web and server bundle..."
npm run build
echo "Packaging macOS .dmg and .zip..."
npx electron-builder --mac --config electron-builder.json
echo ""
echo "Done! Find your OJ AI .dmg files inside the release/ folder."
