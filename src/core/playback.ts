export type PlayMode = 'loop' | 'repeat' | 'shuffle'

export const playModes: PlayMode[] = ['loop', 'repeat', 'shuffle']

export const modeName: Record<PlayMode, string> = {
  loop: '列表循环',
  repeat: '单曲循环',
  shuffle: '随机播放',
}

export function nextMode(mode: PlayMode): PlayMode {
  return playModes[(playModes.indexOf(mode) + 1) % playModes.length]
}

// Queue slot to play after `index`: single loop repeats on automatic advances,
// shuffle jumps randomly, list loop moves by direction and wraps around.
export function advance(
  index: number,
  length: number,
  mode: PlayMode,
  direction: number,
  auto: boolean,
  random: () => number = Math.random,
) {
  if (length <= 0) return -1
  if (index < 0 || index >= length) {
    if (mode === 'shuffle' && length > 1) return Math.floor(random() * length)
    return direction < 0 ? length - 1 : 0
  }
  if (mode === 'repeat' && auto) return index
  if (mode === 'shuffle' && length > 1) {
    const step = 1 + Math.min(length - 2, Math.floor(random() * (length - 1)))
    return (index + step) % length
  }
  return (index + direction + length) % length
}
