import {
  useEffect,
  useRef,
  useSyncExternalStore,
  type PointerEvent,
  type MouseEvent,
  type RefObject,
  type TouchEvent as ReactTouchEvent,
} from 'react'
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

// Page-level platform swipes use touch events on mobile because Android's
// WebView cancels pointer events as soon as a pan begins. Mouse/pen input stays
// on pointer events for desktop previews. Neither path captures the pointer,
// so cards, buttons and links keep their normal click targets.
export function useHorizontalSwipe(
  swipe: (direction: -1 | 1) => void,
  ignore?: string,
  surface?: RefObject<HTMLElement | null>,
) {
  const excluded = (target: EventTarget) => ignore && target instanceof Element && target.closest(ignore)
  const gesture = useRef<{ id: number; x: number; y: number; touch: boolean } | undefined>(undefined)
  const swiped = useRef(false)
  // React's touch listeners are passive. On a paged surface, cancel native
  // horizontal flings so the first tap on the next page isn't consumed.
  useEffect(() => {
    const el = surface?.current
    if (!el) return
    const pan = (event: TouchEvent) => {
      const start = gesture.current
      if (!start?.touch || event.touches.length !== 1) return
      if (event.target instanceof Element && event.target.closest('.sorting')) {
        gesture.current = undefined
        return
      }
      const point = event.touches[0]
      const dx = Math.abs(point.clientX - start.x)
      const dy = Math.abs(point.clientY - start.y)
      if (dy > Math.max(10, dx)) gesture.current = undefined
      else if (event.cancelable && dx > Math.max(10, dy * 1.6)) event.preventDefault()
    }
    el.addEventListener('touchmove', pan, { passive: false })
    return () => el.removeEventListener('touchmove', pan)
  }, [surface])
  const finish = (x: number, y: number) => {
    const start = gesture.current
    gesture.current = undefined
    if (!start) return
    const dx = x - start.x
    const dy = y - start.y
    if (Math.abs(dx) > Math.max(48, Math.abs(dy) * 1.6)) {
      swiped.current = true
      swipe(dx < 0 ? 1 : -1)
    }
  }
  return {
    onTouchStart(e: ReactTouchEvent<HTMLElement>) {
      swiped.current = false
      if (e.touches.length !== 1 || excluded(e.target)) {
        gesture.current = undefined
        return
      }
      const t = e.touches[0]
      gesture.current = { id: t.identifier, x: t.clientX, y: t.clientY, touch: true }
    },
    onTouchEnd(e: ReactTouchEvent<HTMLElement>) {
      const start = gesture.current
      if (!start?.touch) return
      const t = Array.from(e.changedTouches).find((touch) => touch.identifier === start.id)
      if (t) finish(t.clientX, t.clientY)
    },
    onTouchCancel() {
      if (gesture.current?.touch) gesture.current = undefined
    },
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (e.pointerType === 'touch' || !e.isPrimary || e.button !== 0) return
      swiped.current = false
      if (excluded(e.target)) {
        gesture.current = undefined
        return
      }
      gesture.current = { id: e.pointerId, x: e.clientX, y: e.clientY, touch: false }
    },
    onPointerCancel(e: PointerEvent<HTMLElement>) {
      if (!gesture.current?.touch && gesture.current?.id === e.pointerId) gesture.current = undefined
    },
    onPointerUp(e: PointerEvent<HTMLElement>) {
      const start = gesture.current
      if (!start || start.touch || start.id !== e.pointerId) return
      finish(e.clientX, e.clientY)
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
