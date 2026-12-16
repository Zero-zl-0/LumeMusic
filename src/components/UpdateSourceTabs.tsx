import { prefer, usePlayer } from '../store'
import { updateSources } from '../adapters/update'

export function UpdateSourceTabs({ onSwitch }: { onSwitch?: () => void }) {
  const source = usePlayer((s) => s.updateSource)
  return (
    <div className="tabs">
      {updateSources.map(([key, label]) => (
        <button
          key={key}
          type="button"
          className={key === source ? 'chosen' : ''}
          onClick={() => {
            if (key === source) return
            prefer({ updateSource: key })
            onSwitch?.()
          }}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
