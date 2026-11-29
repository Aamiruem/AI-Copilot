// Minimal bridge. The renderer gets no Node.js or filesystem access; JARVIS may only ask the main process to open
// an allow-listed app by id (see LAUNCH in main.cjs).
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('copilotDesktop', {
  platform: process.platform,
  versions: { electron: process.versions.electron, chrome: process.versions.chrome },
  launchApp: (id) => ipcRenderer.invoke('jarvis:launch', String(id)),
})
