import { useRef, useSyncExternalStore, type PointerEvent, type MouseEvent, type RefObject } from 'react'
import { desktop, mobile } from '../adapters/platform'

const small = window.matchMedia('(max-width:760px), (hover:none) and (pointer:coarse)')
function subscribe(change: () => void) {
  small.addEventListener('change', change)
  return () => small.removeEventListener('change', change)
}
export function useHandheld() {
  return useSyncExternalStore(subscribe, () => mobile || (!desktop && small.matches))
}

export function useSwipe(swipe: (direction: -1 | 1) => void) {
  const gesture = useRef<{ id: number; x: number; y: number } | undefined>(undefined)
  const blocked = useRef(false)
  return {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (!e.isPrimary || e.button !== 0) return
      blocked.current = false
      gesture.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    onPointerCancel() {
      gesture.current = undefined
    },
    onPointerUp(e: PointerEvent<HTMLElement>) {
      const start = gesture.current
      if (!start || start.id !== e.pointerId) return
      gesture.current = undefined
      const dx = e.clientX - start.x
      if (Math.abs(dx) > Math.max(42, Math.abs(e.clientY - start.y) * 1.6)) {
        blocked.current = true
        swipe(dx < 0 ? 1 : -1)
      }
    },
    onClickCapture(e: MouseEvent<HTMLElement>) {
      if (blocked.current && e.detail) {
        e.preventDefault()
        e.stopPropagation()
        blocked.current = false
      }
    },
  }
}

// Page-level platform swipes must not capture the pointer: buttons, cards and
// links inside the page still need their normal click targets. Touch pointers
// are implicitly captured by their target, so the events still bubble here.
export function useHorizontalSwipe(swipe: (direction: -1 | 1) => void) {
  const gesture = useRef<{ id: number; x: number; y: number } | undefined>(undefined)
  const swiped = useRef(false)
  return {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (!e.isPrimary || e.button !== 0) return
      swiped.current = false
      gesture.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
    },
    onPointerCancel() {
      gesture.current = undefined
    },
    onPointerUp(e: PointerEvent<HTMLElement>) {
      const start = gesture.current
      if (!start || start.id !== e.pointerId) return
      gesture.current = undefined
      const dx = e.clientX - start.x
      const dy = e.clientY - start.y
      if (Math.abs(dx) > Math.max(48, Math.abs(dy) * 1.6)) {
        swiped.current = true
        swipe(dx < 0 ? 1 : -1)
      }
    },
    onClickCapture(e: MouseEvent<HTMLElement>) {
      if (swiped.current && e.detail) {
        e.preventDefault()
        e.stopPropagation()
        swiped.current = false
      }
    },
  }
}

// Only the handle owns this gesture. Scrolling lyrics, lists and sliders stays native.
export function usePullDown(ref: RefObject<HTMLElement | null>, close: () => void) {
  const origin = useRef<{ y: number; id: number; time: number } | undefined>(undefined)
  function end(e: PointerEvent<HTMLElement>, cancelled: boolean) {
    const start = origin.current
    const el = ref.current
    if (!start || e.pointerId !== start.id || !el) return
    origin.current = undefined
    const dy = e.clientY - start.y
    el.style.removeProperty('translate')
    el.style.removeProperty('transition')
    if (!cancelled && (dy > 94 || (dy > 42 && dy / (performance.now() - start.time) > 0.6))) close()
  }
  return {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (!e.isPrimary || e.button !== 0) return
      origin.current = { y: e.clientY, id: e.pointerId, time: performance.now() }
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const start = origin.current
      if (!start || e.pointerId !== start.id || !ref.current) return
      ref.current.style.transition = 'none'
      ref.current.style.translate = '0 ' + Math.max(0, e.clientY - start.y) + 'px'
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => end(e, false),
    onPointerCancel: (e: PointerEvent<HTMLElement>) => end(e, true),
    onLostPointerCapture: (e: PointerEvent<HTMLElement>) => end(e, true),
  }
}
