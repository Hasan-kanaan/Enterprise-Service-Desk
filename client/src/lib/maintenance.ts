let leaving = false

export function leaveForMaintenance() {
  if (leaving) return
  leaving = true
  window.location.reload()
}

export function closedForMaintenance(error: Error) {
  const { context } = error as Error & { context?: unknown }
  return context instanceof XMLHttpRequest && context.getResponseHeader('x-maintenance') !== null
}
