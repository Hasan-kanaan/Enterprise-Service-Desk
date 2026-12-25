import { setTimeout as delay } from 'node:timers/promises'

const checking = new Set()

export async function droppedRequestsSettled() {
  while (checking.size) await delay(10)
}

const isLivePoll = (url) => url !== undefined && new URL(url).pathname.startsWith('/socket.io/')

export function createDroppedRequests({ attempts = 40, wait = 50 } = {}) {
  const cancelled = new Set()
  const askedBy = new Map()
  let mainFrame
  let currentPage
  const confirmed = (id) =>
    cancelled.has(id) ||
    (askedBy.has(id) && currentPage !== undefined && askedBy.get(id) !== currentPage)
  const decide = async (paused, error) => {
    if (!String(error).includes('Invalid InterceptionId')) return false
    if (isLivePoll(paused.request?.url)) return true
    if (!paused.networkId) return false
    if (mainFrame !== undefined && paused.frameId && paused.frameId !== mainFrame)
      return cancelled.has(paused.networkId)
    for (let n = 0; n < attempts; n++) {
      if (confirmed(paused.networkId)) return true
      await delay(wait)
    }
    return false
  }
  return {
    observe({ method, params }) {
      if (method === 'Network.requestWillBeSent' && params.loaderId)
        askedBy.set(params.requestId, params.loaderId)
      if (method === 'Network.loadingFailed' && params.canceled) cancelled.add(params.requestId)
      if (method === 'Page.frameNavigated' && !params.frame.parentId) {
        mainFrame = params.frame.id
        currentPage = params.frame.loaderId
      }
    },
    wasDropped(paused, error) {
      const answer = decide(paused, error)
      checking.add(answer)
      void answer.finally(() => setTimeout(() => checking.delete(answer)))
      return answer
    },
  }
}
