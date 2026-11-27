// Minimal, read-only bridge. The renderer gets no Node.js or filesystem access.
const { contextBridge } = require('electron')

contextBridge.exposeInMainWorld('copilotDesktop', {
  platform: process.platform,
  versions: { electron: process.versions.electron, chrome: process.versions.chrome },
})
