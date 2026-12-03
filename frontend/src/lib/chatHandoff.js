// Hand a message from another page (the home composer) to AI Chat: text, files, captured photos, mode and model.
// AI Chat takes it when it becomes visible, attaches the files through its normal pipeline and, when asked, sends
// as soon as every attachment is ready. Files stay in memory only; nothing is stored.
let pending = null
const listeners = new Set()

export const chatHandoff = {
  /** item: { text, files: File[], photos: [{ dataUrl, name }], mode, model, send } */
  put(item) {
    pending = { files: [], photos: [], ...item, at: Date.now() }
    listeners.forEach((fn) => fn())
  },
  take() {
    const p = pending
    pending = null
    return p
  },
  peek: () => pending,
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
}
