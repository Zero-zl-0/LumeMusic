import { flushSync } from 'react-dom'
import { useLayoutEffect, useRef, type PointerEvent as ReactPointerEvent, type MouseEvent } from 'react'

type Move = (from: number, to: number) => void

// Keep the DOM order stable while dragging. Only the final drop changes the collection.
export function useRowSort<T>(items: readonly T[], move?: Move) {
  const root = useRef<HTMLDivElement>(null)
  const cancel = useRef<() => void>(undefined)
  const blockClickUntil = useRef(0)
  useLayoutEffect(() => () => cancel.current?.(), [items, !!move])

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (!move || items.length < 2 || !event.isPrimary || event.button !== 0 || cancel.current) return
    blockClickUntil.current = 0
    const hit = event.target as HTMLElement
    const grip = hit.closest('.sort-grip')
    if (!grip && !hit.closest('.song-main, .queue-main, .playlist-main')) return
    const element = hit.closest<HTMLElement>('[data-sort-index]')
    const list = root.current
    const scroller = list?.closest<HTMLElement>('.modal-body,main,.side-scroll')
    if (!element || !list || !scroller || element.parentElement !== list) return
    const mini = scroller.matches('main')
      ? document.querySelector<HTMLElement>('.phone-bottom .mini-player')
      : null
    const header = scroller.parentElement?.querySelector<HTMLElement>(':scope > .phone-bar')
    const from = Number(element.dataset.sortIndex)
    const { pointerId, clientX, clientY, pointerType } = event
    const touch = pointerType !== 'mouse'
    const controller = new AbortController()
    const { signal } = controller
    let active = false,
      y = clientY,
      target = from,
      timer = 0,
      frame = 0
    let origin = 0,
      height = 0,
      gap = 0,
      lastScroll = 0
    let rows: HTMLElement[] = [],
      tops: number[] = [],
      centers: number[] = []
    const moving =
      !list.closest('.static-motion') && !matchMedia('(prefers-reduced-motion: reduce)').matches

    const paint = () => {
      if (!active) return
      const rect = scroller.getBoundingClientRect()
      const top = header?.getBoundingClientRect().bottom ?? rect.top
      const bottom = mini?.getBoundingClientRect().top ?? rect.bottom
      const edge = Math.min(58, (bottom - top) / 4)
      const speed = Math.max(
        -16,
        Math.min(16, (Math.min(0, y - top - edge) + Math.max(0, y - bottom + edge)) * 0.24),
      )
      if (speed) scroller.scrollTop += speed
      const offset = scroller.scrollTop - lastScroll
      const first = tops[0] - tops[from]
      const last = tops.at(-1)! - tops[from]
      const translation = Math.max(first, Math.min(last, y - origin + offset))
      element.style.translate = '0 ' + translation + 'px'
      const middle = centers[from] + translation
      let next = target
      while (next < rows.length - 1 && middle > (centers[next] + centers[next + 1]) / 2) next++
      while (next > 0 && middle < (centers[next] + centers[next - 1]) / 2) next--
      if (next !== target) {
        for (let i = Math.min(next, target); i <= Math.max(next, target); i++) {
          if (i === from) continue
          const delta = i < from && i >= next ? height + gap : i > from && i <= next ? -height - gap : 0
          rows[i].style.translate = delta ? '0 ' + delta + 'px' : ''
        }
        target = next
      }
      frame = requestAnimationFrame(paint)
    }

    const start = () => {
      if (active || signal.aborted) return
      window.clearTimeout(timer)
      rows = Array.from(list.querySelectorAll<HTMLElement>(':scope > [data-sort-index]'))
      if (rows[from] !== element || rows.length !== items.length) return finish(false)
      for (const animation of list.getAnimations({ subtree: true })) {
        if (animation.id === 'row-settle') animation.cancel()
      }
      tops = rows.map((row) => row.offsetTop)
      centers = rows.map((row, i) => tops[i] + row.offsetHeight / 2)
      height = element.offsetHeight
      gap = parseFloat(getComputedStyle(list).rowGap) || 0
      lastScroll = scroller.scrollTop
      origin = clientY
      active = true
      list.classList.add('sorting')
      element.classList.add('dragging')
      document.body.classList.add('queue-reordering')
      try {
        element.setPointerCapture(pointerId)
      } catch {
        /* Window listeners also handle release. */
      }
      if (touch) navigator.vibrate?.(8)
      paint()
    }

    function finish(commit: boolean) {
      if (signal.aborted) return
      controller.abort()
      window.clearTimeout(timer)
      cancelAnimationFrame(frame)
      cancel.current = undefined
      if (!active || !list || !element || !scroller) return
      active = false
      if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId)
      blockClickUntil.current = performance.now() + 320
      const to = commit ? target : from
      // Sample only the visible rows, including neighbours partway through a transition.
      const before = new Map<HTMLElement, number>()
      if (moving && list.isConnected) {
        const first = scroller.getBoundingClientRect().top - list.getBoundingClientRect().top
        const last = first + scroller.clientHeight
        rows.forEach((row, i) => {
          if (row === element || (tops[i] >= first - 2 * height && tops[i] <= last + height))
            before.set(row, row.getBoundingClientRect().top)
        })
      }
      document.body.classList.remove('queue-reordering')
      list.classList.remove('sorting')
      element.classList.remove('dragging')
      for (const row of rows) if (row.style.translate) row.style.removeProperty('translate')
      if (commit && from !== to) flushSync(() => move?.(from, to))
      const offsets = Array.from(before, ([row, top]) => ({
        row,
        dy: top - row.getBoundingClientRect().top,
      }))
      for (const { row, dy } of offsets) {
        if (!row.isConnected || (row !== element && Math.abs(dy) < 0.5)) continue
        const start: Keyframe = { translate: '0 ' + dy + 'px' }
        if (row === element) {
          start.scale = '1.012'
          start.backgroundColor = 'var(--chosen)'
        }
        row.animate([start, { translate: '0 0', scale: '1' }], {
          id: 'row-settle',
          duration: row === element ? 300 : 210,
          easing: 'cubic-bezier(.2,.9,.28,1.08)',
        })
      }
    }

    cancel.current = () => finish(false)
    window.addEventListener(
      'pointermove',
      (e) => {
        if (e.pointerId !== pointerId) return
        y = e.clientY
        if (!active && Math.hypot(e.clientX - clientX, y - clientY) > (touch ? 8 : 4)) {
          if (touch) return finish(false)
          start()
        }
        if (active) e.preventDefault()
      },
      { signal, passive: false },
    )
    window.addEventListener(
      'pointerup',
      (e) => {
        if (e.pointerId !== pointerId) return
        if (active) {
          y = e.clientY
          cancelAnimationFrame(frame)
          paint()
        }
        finish(true)
      },
      { signal },
    )
    window.addEventListener(
      'pointercancel',
      (e) => {
        if (e.pointerId === pointerId) finish(false)
      },
      { signal },
    )
    window.addEventListener('blur', () => finish(false), { signal })
    window.addEventListener('resize', () => finish(false), { signal })
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') {
          e.stopImmediatePropagation()
          e.preventDefault()
          finish(false)
        }
      },
      { signal, capture: true },
    )
    document.addEventListener(
      'touchmove',
      (e) => {
        if (active && e.cancelable) e.preventDefault()
      },
      { signal, passive: false },
    )
    if (grip) start()
    else if (touch) timer = window.setTimeout(start, 380)
  }

  const onClickCapture = (e: MouseEvent<HTMLDivElement>) => {
    if (e.detail && performance.now() < blockClickUntil.current) {
      e.preventDefault()
      e.stopPropagation()
      blockClickUntil.current = 0
    }
  }
  return { ref: root, onPointerDown, onClickCapture }
}
