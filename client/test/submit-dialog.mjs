const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export async function submitDialog(evaluate) {
  const button = 'document.querySelector("dialog[open] button[type=submit]:not(:disabled)")'
  for (let i = 0; i < 100; i++) {
    if (await evaluate(`!!${button}`)) {
      await evaluate(`${button}.click()`)
      await delay(70)
      return
    }
    await delay(100)
  }
  throw new Error('Timed out: the dialog action is ready')
}
