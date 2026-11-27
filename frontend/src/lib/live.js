// In-app hub for server-pushed events (fed by openEventFeed in App).
const handlers = new Map()

export const live = {
  on(type, fn) {
    if (!handlers.has(type)) handlers.set(type, new Set())
    handlers.get(type).add(fn)
    return () => handlers.get(type)?.delete(fn)
  },
  emit(event) {
    handlers.get(event.type)?.forEach((fn) => fn(event))
    handlers.get('*')?.forEach((fn) => fn(event))
  },
}
