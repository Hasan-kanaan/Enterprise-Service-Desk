// Multi-select filters come in two forms while the redesign moves pages over:
// the older <details>/<summary data-filter> list, and the FilterPopover
// (a button[data-filter] that opens a Radix popover of role="checkbox" items;
// the list only exists while it is open).
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function isPopover(evaluate, label) {
  return evaluate(`(() => {
    const trigger = document.querySelector('[data-filter=${JSON.stringify(JSON.stringify(label)).slice(1, -1)}]')
    if (!trigger) throw new Error('Missing filter: ' + ${JSON.stringify(label)})
    return trigger.tagName === 'BUTTON'
  })()`)
}

/** Opens a FilterPopover, runs `body` (an expression using `content`), closes it, returns the result. */
async function withPopover(evaluate, label, body) {
  const trigger = `document.querySelector('[data-filter=${JSON.stringify(JSON.stringify(label)).slice(1, -1)}]')`
  await evaluate(`${trigger}.click()`)
  for (let i = 0; i < 40 && !(await evaluate(`!!document.querySelector('[data-slot=popover-content]')`)); i++) await delay(25)
  const result = await evaluate(`(() => { const content = document.querySelector('[data-slot=popover-content]'); if (!content) throw new Error('Filter did not open: ' + ${JSON.stringify(label)}); return (${body}) })()`)
  await evaluate(`${trigger}.click()`)
  for (let i = 0; i < 40 && (await evaluate(`!!document.querySelector('[data-slot=popover-content]')`)); i++) await delay(25)
  return result
}

export async function checkedFilterOptions(evaluate, label) {
  if (await isPopover(evaluate, label))
    return withPopover(evaluate, label, `[...content.querySelectorAll('label')]
      .filter(option => option.querySelector('[role=checkbox]').getAttribute('aria-checked') === 'true')
      .map(option => option.textContent.trim())`)
  return evaluate(`[...document.querySelector('summary[data-filter=${JSON.stringify(JSON.stringify(label)).slice(1, -1)}]').closest('details').querySelectorAll('label')]
    .filter(option => option.querySelector('input').checked)
    .map(option => option.textContent.trim())`)
}

export async function setMultiSelectFilter(evaluate, label, selectedLabel = '') {
  const checkedLabels = await checkedFilterOptions(evaluate, label)
  for (const option of checkedLabels) {
    if (option === selectedLabel) continue
    await toggleFilterOption(evaluate, label, option)
  }
  if (selectedLabel && !checkedLabels.includes(selectedLabel)) {
    await toggleFilterOption(evaluate, label, selectedLabel)
  }
}

async function toggleFilterOption(evaluate, label, optionText) {
  if (await isPopover(evaluate, label)) {
    await withPopover(evaluate, label, `(() => {
      const option = [...content.querySelectorAll('label')].find(item => item.textContent.trim() === ${JSON.stringify(optionText)})
      if (!option) throw new Error('Missing filter option: ' + ${JSON.stringify(optionText)})
      option.querySelector('[role=checkbox]').click()
      return true
    })()`)
    await delay(30)
    return
  }
  const selector = `summary[data-filter=${JSON.stringify(label)}]`
  await evaluate(`(() => {
    const summary = document.querySelector(${JSON.stringify(selector)})
    const details = summary.closest('details')
    details.open = true
    const option = [...details.querySelectorAll('label')]
      .find(item => item.textContent.trim() === ${JSON.stringify(optionText)})
    if (!option) throw new Error('Missing filter option: ' + ${JSON.stringify(optionText)})
    option.querySelector('input').click()
    details.open = false
  })()`)
  await delay(30)
}
