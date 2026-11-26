// The example picker of the playground page (T-105): a button that shows the open example's title, a panel (a popover, so the browser closes it on a click outside or Escape and gives the focus
// back to the button) with a search box and the examples under their section headings, and the buttons that step to the previous and the next example in list order. The page owns what choosing
// does: `choose` gets the index of a row and the page puts it in the URL hash, so the hash handling stays the one path that opens an example. The returned function tells the picker which row is open
// and which dialect the page shows. The list holds the rows of that dialect (`shownIn`) and the rows of every dialect.
// `rows` come in section order, so a section's rows are together under its one heading.

export interface Row {
  readonly section: string
  readonly title: string
  readonly summary: string
  readonly folder: string // searched with the title and the summary
  readonly shownIn: string | null // the dialect whose list holds the row, or null: the list of every dialect
}

export interface PickerDom {
  readonly button: HTMLButtonElement
  readonly prev: HTMLButtonElement
  readonly next: HTMLButtonElement
  readonly panel: HTMLElement
  readonly search: HTMLInputElement
  readonly list: HTMLElement
}

interface Entry {
  readonly index: number
  readonly row: Row
  readonly element: HTMLElement
  readonly text: string // what the search reads, lower case
}

const MARGIN = 8 // the least gap between the panel and the window's edge, in px

const part = (tag: 'div' | 'span' | 'b', className: string, text: string): HTMLElement => {
  const element = document.createElement(tag)
  element.className = className
  element.textContent = text
  return element
}

export function mountPicker(dom: PickerDom, rows: readonly Row[], choose: (index: number) => void): (index: number, dialect: string) => void {
  const { button, prev, next, panel, search, list } = dom
  const pick = (index: number): void => {
    panel.hidePopover()
    choose(index)
  }
  const entries = rows.map((row, index): Entry => {
    const element = part('div', 'row', '')
    element.setAttribute('role', 'option')
    element.id = list.id + '-' + String(index)
    element.title = row.title + ': ' + row.summary
    element.append(part('b', 'title', row.title), part('span', 'summary', row.summary))
    element.addEventListener('click', () => { pick(index) })
    return { index, row, element, text: (row.title + ' ' + row.summary + ' ' + row.folder).toLowerCase() }
  })
  const headings = new Map<string, HTMLElement>()
  for (const { row, element } of entries) {
    let heading = headings.get(row.section)
    if (heading === undefined) {
      heading = part('div', 'heading', row.section)
      heading.setAttribute('role', 'presentation')
      headings.set(row.section, heading)
      list.append(heading)
    }
    list.append(element)
  }

  let open = -1 // the index of the open example
  let dialect = '' // the dialect that the page shows
  const listed = (): readonly Entry[] => entries.filter((e) => e.row.shownIn === null || e.row.shownIn === dialect)
  let shown: readonly Entry[] = entries // the listed rows that match the search, in list order
  let active: Entry | undefined // the row that Enter opens
  const setActive = (entry: Entry | undefined): void => {
    active?.element.setAttribute('aria-selected', 'false')
    entry?.element.setAttribute('aria-selected', 'true')
    if (entry === undefined) search.removeAttribute('aria-activedescendant')
    else search.setAttribute('aria-activedescendant', entry.element.id)
    entry?.element.scrollIntoView({ block: 'nearest' })
    active = entry
  }
  const filter = (): void => {
    const words = search.value.toLowerCase().split(/\s+/).filter((w) => w !== '')
    shown = listed().filter((e) => words.every((w) => e.text.includes(w)))
    const visible = new Set(shown)
    for (const e of entries) e.element.hidden = !visible.has(e)
    const sections = new Set(shown.map((e) => e.row.section))
    for (const [section, heading] of headings) heading.hidden = !sections.has(section)
    list.dataset['empty'] = String(shown.length === 0)
    setActive(active !== undefined && visible.has(active) ? active : shown[0])
  }
  const move = (step: number): void => {
    const at = active === undefined ? -1 : shown.indexOf(active)
    setActive(shown[Math.min(Math.max(at + step, 0), shown.length - 1)])
  }

  search.addEventListener('input', filter)
  search.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      move(e.key === 'ArrowDown' ? 1 : -1)
    } else if (e.key === 'Enter' && !e.isComposing && active !== undefined) {
      e.preventDefault()
      pick(active.index)
    }
  })
  // Under the button, kept inside the window: the panel is as wide as the window allows (index.html), so a narrow window moves it left.
  const place = (): void => {
    const box = button.getBoundingClientRect()
    panel.style.left = String(Math.max(MARGIN, Math.min(box.left, window.innerWidth - panel.offsetWidth - MARGIN))) + 'px'
    panel.style.top = String(box.bottom + 6) + 'px'
  }
  window.addEventListener('resize', () => { if (panel.matches(':popover-open')) place() })
  panel.addEventListener('toggle', () => {
    if (!panel.matches(':popover-open')) return
    place()
    search.value = ''
    filter()
    setActive(entries.find((e) => e.index === open))
    search.focus()
  })
  const step = (by: number): void => {
    const rows = listed()
    const to = rows[rows.findIndex((e) => e.index === open) + by]
    if (to !== undefined) choose(to.index)
  }
  prev.addEventListener('click', () => { step(-1) })
  next.addEventListener('click', () => { step(1) })

  return (index, shownDialect) => {
    open = index
    dialect = shownDialect
    const rows = listed()
    const at = rows.findIndex((e) => e.index === index)
    button.textContent = entries.find((e) => e.index === index)?.row.title ?? ''
    prev.disabled = at <= 0
    next.disabled = at < 0 || at >= rows.length - 1
    for (const e of entries) e.element.classList.toggle('open', e.index === index)
  }
}
