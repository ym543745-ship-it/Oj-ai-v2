const { app, BrowserWindow, Menu, shell } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');

let activePort = 3000;
let appUrl = `http://127.0.0.1:${activePort}`;
let serverProc = null;
let mainWindow = null;
let googleWindow = null;
let lastServerError = '';

function isPortFree(port) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', () => resolve(false));
    tester.once('listening', () => {
      tester.close(() => resolve(true));
    });
    tester.listen(port, '127.0.0.1');
  });
}

function getEphemeralPort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 3000;
      srv.close(() => resolve(port));
    });
  });
}

async function resolvePort() {
  const preferred = Number(process.env.PORT) || 3000;
  if (await isPortFree(preferred)) return preferred;
  return getEphemeralPort();
}

function isGoogleHost(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'google.com' || host === 'www.google.com';
  } catch {
    return false;
  }
}

function openGoogleWindow(targetUrl = 'https://www.google.com') {
  if (!/^https?:\/\//i.test(targetUrl)) return;
  if (googleWindow && !googleWindow.isDestroyed()) {
    googleWindow.loadURL(targetUrl);
    googleWindow.focus();
    return;
  }
  googleWindow = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 640,
    minHeight: 480,
    title: 'OJ AI — Google Browser',
    backgroundColor: '#ffffff',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  googleWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      googleWindow.loadURL(url);
    }
    return { action: 'deny' };
  });
  googleWindow.loadURL(targetUrl);
  googleWindow.on('closed', () => {
    googleWindow = null;
  });
}

function buildAppMenu() {
  const template = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Open App Data Folder (.env & installers)',
          click: () => {
            shell.openPath(app.getPath('userData'));
          },
        },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'Browser',
      submenu: [
        {
          label: 'Open Google Browser',
          accelerator: 'CmdOrCtrl+Shift+G',
          click: () => openGoogleWindow('https://www.google.com'),
        },
        {
          label: 'Open OpenRouter Free Models',
          click: () => openGoogleWindow('https://openrouter.ai/models?q=free'),
        },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function waitForServer(url, retries = 48) {
  return new Promise((resolve, reject) => {
    const attempt = (left) => {
      if (!serverProc) {
        return reject(new Error(lastServerError || 'Local server exited unexpectedly.'));
      }
      const req = http.get(url + '/api/status', (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) {
          resolve();
        } else if (left <= 0) {
          reject(new Error(`Server responded with HTTP ${res.statusCode}.`));
        } else {
          setTimeout(() => attempt(left - 1), 250);
        }
      });
      req.setTimeout(1500, () => req.destroy());
      req.on('error', () => {
        if (left <= 0) {
          return reject(new Error(lastServerError || 'OJ AI server did not start in time.'));
        }
        setTimeout(() => attempt(left - 1), 250);
      });
    };
    attempt(retries);
  });
}

function startBackend(port) {
  const serverEntry = path.join(__dirname, '..', 'server.js');
  const envDir = process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath);
  const dataDir = app.getPath('userData');
  lastServerError = '';

  const proc = spawn(process.execPath, [serverEntry], {
    cwd: dataDir,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(port),
      DESKTOP_DATA_DIR: dataDir,
      DESKTOP_ENV_DIR: envDir,
      ELECTRON_RUN_AS_NODE: '1',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true,
  });

  if (proc.stderr) {
    proc.stderr.on('data', (chunk) => {
      lastServerError = (lastServerError + chunk.toString('utf8')).slice(-800);
    });
  }
  proc.on('error', (err) => {
    lastServerError = err.message || 'Failed to launch local server.';
    if (serverProc === proc) serverProc = null;
  });
  proc.on('exit', () => {
    if (serverProc === proc) serverProc = null;
  });

  serverProc = proc;
}

function stopBackend() {
  if (serverProc) {
    try {
      serverProc.kill();
    } catch {
      // ignore
    }
    serverProc = null;
  }
}

function renderStartupErrorHtml(message) {
  const safeMsg = String(message || 'Unable to start OJ AI local server.')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>OJ AI — Startup Error</title>
  <style>
    body { margin:0; font-family: system-ui, -apple-system, sans-serif; background:#0b1120; color:#e2e8f0; display:flex; align-items:center; justify-content:center; height:100vh; padding:24px; box-sizing:border-box; }
    .card { max-width:520px; border:1px solid #1e293b; background:#0f172a; border-radius:10px; padding:24px; }
    h1 { margin:0 0 8px; font-size:18px; }
    p { margin:0 0 12px; font-size:13px; color:#94a3b8; line-height:1.5; }
    pre { margin:0; padding:12px; border-radius:6px; background:#020617; color:#fca5a5; font-size:11.5px; white-space:pre-wrap; overflow:auto; max-height:180px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Could not start OJ AI locally</h1>
    <p>Try closing and reopening the app, or check that your firewall/antivirus allows local loopback connections.</p>
    <pre>${safeMsg}</pre>
  </div>
</body>
</html>`;
}

async function createWindow() {
  buildAppMenu();
  activePort = await resolvePort();
  appUrl = `http://127.0.0.1:${activePort}`;
  startBackend(activePort);

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    title: 'OJ AI',
    backgroundColor: '#0B1120',
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isGoogleHost(url)) {
      openGoogleWindow(url);
    } else if (url.startsWith('https://') || url.startsWith('http://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  try {
    await waitForServer(appUrl);
    if (mainWindow && !mainWindow.isDestroyed()) {
      await mainWindow.loadURL(appUrl);
    }
  } catch (err) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      const html = renderStartupErrorHtml(err && err.message ? err.message : String(err));
      await mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    }
  }
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(createWindow);
}

app.on('window-all-closed', () => {
  stopBackend();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  stopBackend();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
