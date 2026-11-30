// Visual alert rules. Each rule: {id, type, target, enabled, voice, toast, sound, notify}.
// Types: appears / disappears (object class, '' = any), person_enter / person_exit (inside the zone when one is
// drawn), zone_enter / zone_exit (selected object, or `target` class), checklist_missing, camera_lost,
// camera_blocked, gesture (target = gesture id), activity (target text, e.g. 'sitting', 'hand raised').
import { friendly } from './scene'

export const ALERT_TYPES = {
  appears: 'Object appears',
  disappears: 'Object disappears',
  person_enter: 'Person enters',
  person_exit: 'Person leaves',
  zone_enter: 'Enters the zone',
  zone_exit: 'Leaves the zone',
  checklist_missing: 'Checklist item missing',
  camera_lost: 'Camera disconnected',
  camera_blocked: 'Camera blocked / covered',
  gesture: 'Gesture shown',
  activity: 'Activity detected',
}

const inZone = (box, z) => {
  if (!z) return true
  const cx = box.x + box.w / 2
  const cy = box.y + box.h / 2
  return cx >= z.x && cx <= z.x + z.w && cy >= z.y && cy <= z.y + z.h
}

export class AlertEngine {
  constructor(debounceMs = 8000) {
    this.debounceMs = debounceMs
    this.last = new Map()
    this.zoneState = new Map() // track id -> inside?
    this.missingSince = new Map()
    this.missingFired = new Set()
    this.activityOn = new Set()
  }

  /** input: {t, rules, events (tracker), objects, zone, selectedId, checklist, camera: 'ok'|'lost'|'blocked',
   *          gestures: [ids fired], activities: [strings]}  -> [{rule, text}] */
  check(input) {
    const {
      t,
      rules = [],
      events = [],
      objects = [],
      zone,
      selectedId,
      checklist = [],
      camera,
      gestures = [],
      activities = [],
    } = input
    const out = []
    const fire = (rule, text) => {
      if (t - (this.last.get(rule.id) ?? -1e9) < this.debounceMs) return
      this.last.set(rule.id, t)
      out.push({ rule, text })
    }
    const match = (rule, label) => !rule.target || rule.target === label
    for (const rule of rules) {
      if (!rule.enabled) continue
      switch (rule.type) {
        case 'appears':
          for (const e of events)
            if (e.type === 'enter' && e.track.label !== 'person' && match(rule, e.track.label))
              fire(rule, `${cap(friendly(e.track.label))} appeared ${zone ? 'in view' : ''}`.trim() + '.')
          break
        case 'disappears':
          for (const e of events)
            if (e.type === 'leave' && e.track.label !== 'person' && match(rule, e.track.label))
              fire(rule, `${cap(friendly(e.track.label))} is no longer visible.`)
          break
        case 'person_enter':
          for (const e of events)
            if (e.type === 'enter' && e.track.label === 'person' && inZone(e.track.box, zone))
              fire(rule, `Someone entered ${zone ? 'the monitored area' : 'the view'}.`)
          break
        case 'person_exit':
          for (const e of events)
            if (e.type === 'leave' && e.track.label === 'person')
              fire(rule, `Someone left ${zone ? 'the monitored area' : 'the view'}.`)
          break
        case 'zone_enter':
        case 'zone_exit': {
          if (!zone) break
          for (const o of objects) {
            const relevant = rule.target ? o.label === rule.target : o.id === selectedId
            if (!relevant) continue
            const inside = inZone(o.box, zone)
            const key = `${rule.id}:${o.id}`
            const was = this.zoneState.get(key)
            this.zoneState.set(key, inside)
            if (was === undefined) continue
            if (rule.type === 'zone_exit' && was && !inside) fire(rule, `The ${friendly(o.label)} left the zone.`)
            if (rule.type === 'zone_enter' && !was && inside) fire(rule, `The ${friendly(o.label)} entered the zone.`)
          }
          break
        }
        case 'checklist_missing': {
          const labels = new Set(objects.map((o) => o.label))
          for (const item of checklist) {
            if (labels.has(item)) {
              this.missingSince.delete(item)
              this.missingFired.delete(item)
              continue
            }
            const since = this.missingSince.get(item) ?? t
            this.missingSince.set(item, since)
            if (t - since > 5000 && !this.missingFired.has(item)) {
              this.missingFired.add(item)
              fire({ ...rule, id: `${rule.id}:${item}` }, `Your ${friendly(item)} is missing from view.`)
            }
          }
          break
        }
        case 'camera_lost':
          if (camera === 'lost') fire(rule, 'Camera disconnected. Trying to reconnect.')
          break
        case 'camera_blocked':
          if (camera === 'blocked') fire(rule, 'The camera appears to be blocked or covered.')
          break
        case 'gesture':
          if (gestures.includes(rule.target)) fire(rule, `Gesture: ${rule.target.replace(/_/g, ' ')}.`)
          break
        case 'activity': {
          const on = activities.some((a) => a.includes(rule.target))
          if (on && !this.activityOn.has(rule.id)) fire(rule, `Activity detected: ${rule.target}.`)
          if (on) this.activityOn.add(rule.id)
          else this.activityOn.delete(rule.id)
          break
        }
        default:
      }
    }
    return out
  }
}

const cap = (s) => s[0].toUpperCase() + s.slice(1)
