import assert from 'node:assert/strict'

// Use the ordinary desktop View menu in both native and installed WebViews.
export async function verifyMarkdownComparison({ menu, run, wait, click }) {
  const previousTheme = await run('return document.documentElement.getAttribute("data-theme")')
  const colors = []
  for (const theme of ['Light', 'Dark']) {
    await menu('View', theme)
    await wait(() => run('return document.documentElement.getAttribute("data-theme") === arguments[0]', theme.toLowerCase()), theme + ' theme applied')
    await menu('View', 'Compare with Saved Markdown…')
    await wait(() => run(`const dialog = document.querySelector('dialog[open]');
      const saved = dialog?.querySelector('.comparison-line.removed');
      const current = dialog?.querySelector('.comparison-line.added');
      return saved?.querySelector('code').textContent.includes('Desktop View controls') &&
        current?.querySelector('code').textContent.includes('Dirty') &&
        saved.querySelector('small').textContent === 'CRLF' &&
        current.querySelector('small').textContent === 'CRLF' &&
        dialog.querySelectorAll('thead th').length === 2;`), 'saved/current CRLF comparison via View')
    const [added, removed] = await run(`return ['added','removed'].map(kind =>
      getComputedStyle(document.querySelector('dialog .comparison-line.' + kind)).backgroundColor)`)
    assert.notEqual(added, removed, theme + ' insertion and deletion backgrounds')
    colors.push(added)
    for (const [label, value] of [['Comparison layout', 'unified'], ['Comparison range', 'full']]) {
      await run(`const select = [...document.querySelectorAll('dialog label')].find(label => label.textContent.startsWith(arguments[0])).querySelector('select');
        select.value = arguments[1]; select.dispatchEvent(new Event('change', { bubbles: true }));`, label, value)
    }
    await wait(() => run(`const dialog = document.querySelector('dialog[open]');
      return dialog?.querySelectorAll('thead th').length === 1 &&
        !!dialog.querySelector('.comparison-line.same') && !dialog.querySelector('.comparison-gap');`), 'full unified Markdown comparison')
    await click('//dialog//button[normalize-space(.)="Close"]')
    await wait(() => run('return !document.querySelector("dialog[open]")'), 'comparison dismissed')
  }
  assert.notEqual(colors[0], colors[1], 'comparison colors follow the selected theme')
  await menu('View', previousTheme === 'dark' ? 'Dark' : previousTheme === 'light' ? 'Light' : 'Auto')
}
