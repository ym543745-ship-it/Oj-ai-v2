# OJ AI Desktop Build Guide (Windows `.exe` & macOS `.dmg`)

This kit contains all the launcher, packaging, installer, and automation source code needed to compile genuine **Windows Setup (`.exe`)**, **Windows Portable (`.exe`)**, and **macOS Disk Image (`.dmg`)** binaries for OJ AI.

## Included Files

- `electron/main.cjs` — Hardened Electron main process (single-instance lock, free loopback port selection, writable App Data storage, `.env` loading, startup error recovery, and `Ctrl/Cmd+Shift+G` Google Browser window).
- `electron/preload.cjs` — Minimal sandboxed preload bridge exposing read-only platform metadata.
- `electron-builder.json` — Build configuration with distinct output filenames:
  - `release/OJ-AI-Setup-<version>-x64.exe` (Windows Setup wizard)
  - `release/OJ-AI-Portable-<version>-x64.exe` (Windows Portable single-file app)
  - `release/OJ-AI-<version>-arm64.dmg` / `x64.dmg` (macOS Disk Images)
- `build/installer.nsh` — Custom Windows NSIS installer hooks that preserve App Data on upgrade and uninstall.
- `build/entitlements.mac.plist` — macOS hardened-runtime entitlements allowing Electron JIT and the local loopback server.
- `.github/workflows/build-desktop.yml` — Automated parallel Windows + macOS GitHub Actions workflow with automatic Release publishing on version tags (`v*`).
- `public/pwa-512x512.png` — Source 512×512 app icon automatically converted to `.ico` (Windows) and `.icns` (macOS) by `electron-builder`.

---

## Option 1: Build Automatically with GitHub Actions (Recommended)

No Windows or macOS machine required.

1. Push the full OJ AI project repository (including these files) to GitHub.
2. Open **Actions → Build OJ AI Desktop (Windows & macOS)** and click **Run workflow**.
3. Wait for both the `build-windows` and `build-macos` jobs to finish, then download:
   - `OJ-AI-Windows-exe` (contains both `OJ-AI-Setup-*.exe` and `OJ-AI-Portable-*.exe`)
   - `OJ-AI-macOS-dmg` (contains macOS `.dmg` and `.zip` builds)
4. Optional: Push a git tag such as `v1.0.0` to automatically create a **GitHub Release** with all compiled `.exe` and `.dmg` installers attached.

## Option 2: Build Locally on Windows

Requires **Node.js 22+** on Windows 10/11:

```bash
npm install
npm install --no-save electron electron-builder
npm run dist:win
```

Both `OJ-AI-Setup-<version>-x64.exe` and `OJ-AI-Portable-<version>-x64.exe` will be written to `release/`.

## Option 3: Build Locally on macOS

Requires **Node.js 22+** on macOS:

```bash
npm install
npm install --no-save electron electron-builder
npm run dist:mac
```

Apple Silicon (`arm64`) and Intel (`x64`) `.dmg` disk images will be written to `release/`.

---

## Connecting Your OpenRouter API Key

Inside the compiled desktop app, `OPENROUTER_API_KEY` stays strictly server-side (never entered in the browser UI). You can supply it in either place:

1. As an OS environment variable (`OPENROUTER_API_KEY`), or
2. In a `.env` file placed either next to the executable (including portable `.exe`) or inside the OS App Data folder (**File → Open App Data Folder** inside the desktop app menu):

```env
OPENROUTER_API_KEY=your_openrouter_key_here
```

## Uploading Finished Installers Back to OJ AI

Once compiled, open the **Desktop** page inside OJ AI and drop:

- `OJ-AI-Setup-*.exe` into **Windows → Setup installer (.exe)**
- `OJ-AI-Portable-*.exe` into **Windows → Portable (.exe)**
- `OJ-AI-*.dmg` into **macOS → Disk image (.dmg)**

> Note: Unsigned Windows/macOS builds may show a standard SmartScreen ("More info → Run anyway") or Gatekeeper (right-click → **Open**) prompt on first launch unless you configure code signing certificates in CI.
