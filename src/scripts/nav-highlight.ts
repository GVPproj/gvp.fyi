export {}

const activeItem = '.nav-row > .home[aria-current="page"], .desktop > ul > li > .current'
let outgoing: DOMRect | undefined

// Measure the current page, not the hovered destination, before Astro replaces it.
document.addEventListener('astro:before-swap', () => {
  outgoing = document.querySelector(activeItem)?.getBoundingClientRect()
})

document.addEventListener('astro:after-swap', () => {
  const from = outgoing
  outgoing = undefined
  const item = document.querySelector<HTMLElement>(activeItem)
  if (!item || !from?.width || document.documentElement.dataset.motion !== 'on'
    || !document.querySelector<HTMLElement>('.site-header .desktop')?.offsetWidth) return

  const to = item.getBoundingClientRect()
  if (!to.width || (from.left === to.left && from.width === to.width)) return
  const row = item.closest<HTMLElement>('.nav-row')!
  row.style.setProperty('--nav-left', `${to.left - row.getBoundingClientRect().left}px`)
  row.style.setProperty('--nav-width', `${to.width}px`)
  row.style.setProperty('--nav-from-x', `${from.left - to.left}px`)
  row.style.setProperty('--nav-from-scale', String(from.width / to.width))
  row.dataset.navArriving = ''
  const finish = (event: AnimationEvent) => {
    if (event.target !== row || event.pseudoElement !== '::before') return
    delete row.dataset.navArriving
    row.removeEventListener('animationend', finish)
    row.removeEventListener('animationcancel', finish)
  }
  row.addEventListener('animationend', finish)
  row.addEventListener('animationcancel', finish)
})
