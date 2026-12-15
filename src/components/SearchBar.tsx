import { useEffect, useRef, useState } from 'react'
import { History, Search, Trash2, X, ArrowUpLeft } from 'lucide-react'
import { matchingHistory, rememberSearch } from '../core/search'
import { prefer, usePlayer } from '../store'

export function SearchBar({ go, page }: { go: (path: string) => void; page: string }) {
  const history = usePlayer((s) => s.searches)
  const record = usePlayer((s) => s.recordSearch)
  const [value, set] = useState(''),
    [open, expand] = useState(false),
    [editing, edit] = useState(false)
  const [index, select] = useState(-1),
    [confirm, ask] = useState(false)
  const input = useRef<HTMLInputElement>(null),
    form = useRef<HTMLFormElement>(null)
  const rows = editing ? matchingHistory(history, value) : history
  const visible = open && rows.length > 0
  function close() {
    expand(false)
    ask(false)
    select(-1)
  }
  function show() {
    expand(true)
    edit(false)
    select(-1)
    ask(false)
  }
  function search(raw: string) {
    const term = raw.trim()
    if (!term) return
    if (record) prefer({ searches: rememberSearch(history, term) })
    set(term)
    close()
    input.current?.blur()
    go('search:' + term)
  }
  useEffect(() => {
    set(page.startsWith('search:') ? page.slice(7) : '')
    close()
  }, [page])
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (document.querySelector('dialog[open],.immersive')) return
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        !e.shiftKey &&
        e.key.toLowerCase() === 'k'
      ) {
        e.preventDefault()
        input.current?.focus()
        input.current?.select()
        show()
      }
    }
    function outside(e: PointerEvent) {
      if (e.target instanceof Node && !form.current?.contains(e.target)) close()
    }
    window.addEventListener('keydown', key)
    document.addEventListener('pointerdown', outside, true)
    return () => {
      window.removeEventListener('keydown', key)
      document.removeEventListener('pointerdown', outside, true)
    }
  }, [])
  useEffect(() => {
    if (visible && index >= 0)
      document.getElementById('term-' + index)?.scrollIntoView({ block: 'nearest' })
  }, [index, visible])
  return (
    <form
      className="search"
      ref={form}
      role="search"
      onSubmit={(e) => {
        e.preventDefault()
        search(visible && index >= 0 ? (rows[index] ?? value) : value)
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) close()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
          e.preventDefault()
          close()
          input.current?.blur()
        }
      }}
    >
      <Search />
      <input
        type="search"
        ref={input}
        placeholder="搜索歌曲、歌手、专辑"
        value={value}
        maxLength={100}
        aria-label="搜索歌曲、歌手、专辑"
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={visible}
        aria-controls={visible ? 'search-history' : undefined}
        aria-activedescendant={visible && index !== -1 ? 'term-' + index : undefined}
        onFocus={show}
        onClick={() => {
          if (!open) show()
        }}
        onChange={(e) => {
          set(e.target.value)
          expand(true)
          edit(true)
          select(-1)
          ask(false)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && rows.length) {
            e.preventDefault()
            expand(true)
            select(
              e.key === 'ArrowDown'
                ? (index + 1) % rows.length
                : index <= 0
                  ? rows.length - 1
                  : index - 1,
            )
          }
        }}
      />
      {value ? (
        <button
          type="button"
          className="clear-query"
          aria-label="清空搜索框"
          onClick={() => {
            set('')
            input.current?.focus()
            show()
          }}
        >
          <X />
        </button>
      ) : (
        <kbd>Ctrl K</kbd>
      )}
      {visible && (
        <div className="glass recent-search" onMouseDown={(e) => e.preventDefault()}>
          <div className="recent-head">
            <strong>搜索历史</strong>
            {confirm ? (
              <>
                <button type="button" onClick={() => ask(false)}>
                  取消
                </button>
                <button
                  type="button"
                  className="delete"
                  onClick={() => {
                    prefer({ searches: [] })
                    close()
                    input.current?.focus()
                  }}
                >
                  确认清空
                </button>
              </>
            ) : (
              <button type="button" onClick={() => ask(true)}>
                <Trash2 />
                清空
              </button>
            )}
          </div>
          <div id="search-history" role="listbox" aria-label="搜索历史">
            {rows.map((term, i) => (
              <div
                key={term}
                className={'recent-row' + (index === i ? ' selected' : '')}
                id={'term-' + i}
                role="option"
                aria-selected={index === i}
              >
                <button type="button" onClick={() => search(term)}>
                  <History />
                  <span className="truncate">{term}</span>
                  <ArrowUpLeft className="hint-arrow" />
                </button>
                <button
                  type="button"
                  aria-label={'删除搜索记录 ' + term}
                  className="recent-delete"
                  onClick={() => {
                    prefer({ searches: history.filter((v) => v !== term) })
                    select(-1)
                    ask(false)
                    input.current?.focus()
                  }}
                >
                  <X />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </form>
  )
}
