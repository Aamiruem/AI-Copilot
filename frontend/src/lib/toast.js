// App-wide action feedback: toast.ok('Saved'), toast.err(error). Rendered by <Toaster/> in App.
import { live } from './live'

function show(tone, message) {
  const text = message instanceof Error ? message.message : String(message)
  live.emit({ type: 'toast', data: { id: `${Date.now()}-${Math.random()}`, tone, text } })
}

export const toast = {
  ok: (message) => show('ok', message),
  err: (message) => show('err', message),
}
