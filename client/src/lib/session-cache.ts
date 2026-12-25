const clearers = new Set<() => void>()

export function onSessionCleared(clear: () => void) {
  clearers.add(clear)
}

export function clearSessionCaches() {
  clearers.forEach((clear) => clear())
}
