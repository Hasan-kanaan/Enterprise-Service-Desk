import assert from 'node:assert/strict'

export async function accountSecurityChecks({ accounts, requests, sendSecurityMail, navigate, click, fill, evaluate, waitText, until, send, failNext, delayNext, failNetwork, hasSession }) {
  const text = () => evaluate('document.querySelector(".public-auth-card").innerText')
  const noRecovery = async () => assert(!(await text()).includes('Request a new link'))
  const posts = action => requests.filter(r => r === `POST /auth/${action}`).length
  const passwords = async (value, confirm = value) => {
    await fill('#new-password', value)
    await fill('#confirm-password', confirm)
  }
  const mobile = async () => {
    assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'), 'no horizontal overflow')
    assert(await evaluate('[...document.querySelectorAll(".public-auth-card input, .public-auth-card button, .public-auth-card a")].every(e => e.getBoundingClientRect().height >= 44)'), 'touch targets')
  }
  await navigate('/login')
  await waitText("Didn't get your activation email?")
  assert.equal(await evaluate('document.querySelectorAll(".public-auth-helper").length'), 2)
  assert(await evaluate('[...document.querySelectorAll(".public-auth-helper")].every(e => e.getBoundingClientRect().height >= 44)'))
  const account = accounts.find(a => a.role === 'ADMIN')
  // QA m2/m3: a pasted email with spaces is accepted, and a wrong password
  // is explained under the form, where it stays.
  await fill('input[autocomplete="username"]', `  ${account.email} `)
  await fill('input[autocomplete="current-password"]', 'NotTheirPassword1!')
  await click('Sign in')
  await until(() => evaluate('[...document.querySelectorAll("form [role=alert]")].some(e => e.textContent.includes("Invalid credentials"))'), 'inline sign-in error')
  assert(!(await evaluate('document.body.innerText.includes("Enter a valid company email")')), 'padded email accepted')
  await new Promise(resolve => setTimeout(resolve, 4000))
  assert(await evaluate('[...document.querySelectorAll("form [role=alert]")].some(e => e.textContent.includes("Invalid credentials"))'), 'sign-in error stays visible')
  const activation = sendSecurityMail(account, 'activation')
  await navigate(`/activate#token=${activation}`)
  await waitText('At least 8 characters')
  await noRecovery()
  assert.equal(await evaluate('location.hash'), '')
  assert((await text()).includes('At least 8 characters'))
  assert(!(await text()).includes('72'), 'the length limit shows only when passed')
  assert.equal(await evaluate('document.querySelectorAll("input[autocomplete=new-password]").length'), 2)
  const validityChecks = async action => {
    const count = posts(action)
    const disabled = () => evaluate('document.querySelector("button[type=submit]").disabled')
    assert(await disabled(), 'empty passwords are disabled')
    for (const [value, confirmation, feedback] of [
      ['short', 'short', 'Use at least 8 characters.'],
      ['\u00e9'.repeat(37), '\u00e9'.repeat(37), 'This password is too long.'],
      ['\u{1F600}'.repeat(7), '\u{1F600}'.repeat(7), 'Use at least 8 characters.'],
      ['ChosenPassword123!', 'Mismatch', 'Both passwords must match.'],
    ]) {
      await passwords(value, confirmation)
      assert((await evaluate('[...document.querySelectorAll(".public-auth-feedback")].map(e => e.innerText).join(" ")')).includes(feedback))
      assert(await disabled(), 'invalid form disables submit')
      await evaluate('document.querySelector("button[type=submit]").click()')
      assert.equal(posts(action), count)
      assert.equal(await evaluate('document.querySelectorAll("[data-sonner-toast][data-type=warning]").length'), 0, 'typing does not toast')
    }
    for (const value of ['\u00e9'.repeat(36), '\u{1F600}'.repeat(18), 'ChosenPassword123!']) {
      await passwords(value)
      assert.equal(await disabled(), false)
      assert(await evaluate('document.querySelectorAll("[data-met=true]").length === 2'))
      assert.equal(await evaluate('[...document.querySelectorAll(".public-auth-feedback")].map(e => e.innerText).join("").trim()'), '')
      assert(!/Password meets/i.test(await text()))
    }
    await fill('#confirm-password', 'Changed')
    assert(await disabled(), 'editing confirmation disables submit again')
    await passwords('short')
    assert(await disabled(), 'editing password disables submit again')
    await passwords('ChosenPassword123!')
  }
  const count = posts('activate')
  await validityChecks('activate')
  delayNext()
  await click('Save password')
  assert(await evaluate('document.querySelector("fieldset").disabled'))
  await evaluate('document.querySelector("form").requestSubmit()')
  await waitText('Your password is saved. You can sign in now.')
  assert.equal(posts('activate'), count + 1, 'duplicate submit prevented')
  assert.equal(hasSession(), false)
  await noRecovery()
  assert.equal(await evaluate('document.activeElement.tagName'), 'H1')
  assert.equal(await evaluate('!!document.querySelector("form")'), false)
  const storage = await evaluate('JSON.stringify(localStorage) + JSON.stringify(sessionStorage)')
  for (const secret of [activation, 'ChosenPassword123!']) assert(!storage.includes(secret))
  await click('Sign in')
  await waitText('Use your company email and password.')

  await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 740, deviceScaleFactor: 1, mobile: true })
  const reset = sendSecurityMail(account, 'reset')
  await navigate(`/reset-password#token=${reset}`)
  await waitText('At least 8 characters')
  await noRecovery()
  await mobile()
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
  await until(() => evaluate("document.documentElement.dataset.theme === 'dark' && getComputedStyle(document.documentElement).colorScheme === 'dark'"), 'dark account-security theme')
  assert.equal(await evaluate('getComputedStyle(document.documentElement).colorScheme'), 'dark')
  await mobile()
  await validityChecks('reset-password')
  await passwords('\u00e9'.repeat(36)) // Exactly 72 UTF-8 bytes.
  failNetwork()
  await click('Save password')
  await waitText('Unable to connect. Please try again.')
  await noRecovery()
  failNext([429, { message: 'Too many requests' }])
  await click('Save password')
  await waitText('Too many requests')
  await noRecovery()
  failNext([409, { message: 'Please retry this request.' }])
  await click('Save password')
  await waitText('Please retry this request.')
  await noRecovery()
  assert(await evaluate('!!document.querySelector(".public-auth-card [role=alert]")'), 'the problem stays on the card')
  await click('Save password')
  await waitText('Sign in with your new password.')
  assert.equal(hasSession(), false)
  await noRecovery()
  await mobile()
  await click('Sign in')
  await waitText('Use your company email and password.')

  for (const action of ['activate', 'reset-password']) {
    await navigate(`/${action}`)
    await waitText('This one is missing, expired or already used.')
    assert.equal(await evaluate('document.querySelector("a[data-slot=button]").getAttribute("href")'), action === 'activate' ? '/resend-activation' : '/forgot-password')
    await click('Request a new link')
    await until(() => evaluate('!!document.querySelector("#email")'), 'recovery form')
    await click('Back to sign in')
    await waitText('Use your company email and password.')
    await navigate(`/${action}#token=${action === 'activate' ? 'invalid-link' : reset}`)
    await waitText('This one is missing, expired or already used.')
    assert((await text()).includes('Request a new link'))
    assert.equal(await evaluate('!!document.querySelector("form")'), false)
    await mobile()
    // QA m4: a new link opened in the same tab replaces the old answer.
    const fresh = sendSecurityMail(account, action === 'activate' ? 'activation' : 'reset')
    await evaluate(`location.hash = 'token=${fresh}'`)
    await waitText('At least 8 characters')
    assert.equal(await evaluate('location.hash'), '')
    assert(!(await text()).includes('This one is missing, expired or already used.'))
  }

  for (const action of ['forgot-password', 'resend-activation']) {
    const submit = action === 'forgot-password' ? 'Send reset link' : 'Send activation email'
    let completion
    for (const email of [account.email, accounts.find(a => a.id !== account.id && !a.activatedAt).email, 'unknown@example.test']) {
      await navigate(`/${action}`)
      await fill('#email', email)
      await mobile()
      await click(submit)
      await waitText(action === 'resend-activation' ? 'If this email has an account that still needs activation' : 'If this email has an account here')
      const result = await text()
      if (action === 'resend-activation') assert(!/email sent|instructions have been sent|check your inbox/i.test(await evaluate('document.body.innerText')))
      assert(!/does not exist|no account was found|inactive|not been activated|delivery failed/i.test(result))
      if (completion) assert.equal(result, completion, 'existing and unknown emails get identical copy')
      completion = result
      await click('Back to sign in')
      await waitText('Use your company email and password.')
    }
    for (const detail of ['This email does not exist', 'This account is inactive', 'This account has not been activated', 'Email delivery failed']) {
      await navigate(`/${action}`)
      await fill('#email', 'unknown@example.test')
      failNext([503, { message: detail }])
      await click(submit)
      await waitText('Unable to send the request. Please try again.')
      assert(!(await evaluate('document.body.innerText')).includes(detail), 'error details are masked, including toasts')
    }
    failNext([429, { message: 'Too many requests' }])
    await click(submit)
    await waitText('Too many requests')
    await click(submit)
    await waitText(action === 'resend-activation' ? 'Request received' : 'Check your inbox')
  }
  await send('Emulation.setEmulatedMedia', { features: [] })
  console.log('PASS: guidance, Unicode limits, mismatch, duplicate submit, completion, generic recovery, server-confirmed unusable links, navigation, 320px mobile and dark theme')
}
