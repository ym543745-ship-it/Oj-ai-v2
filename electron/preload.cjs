const { contextBridge } = require('electron');

// Minimal, strictly read-only desktop metadata exposed to the sandboxed renderer.
// No Node.js APIs, filesystem access, or IPC send channels are exposed.
contextBridge.exposeInMainWorld('ojDesktop', Object.freeze({
  isDesktop: true,
  platform: process.platform,
  arch: process.arch,
  electronVersion: process.versions.electron || '',
}));
