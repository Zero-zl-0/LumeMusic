// Detect matching, nearly solid letterbox bands on both edges. Only the
// display crop changes. Keep ordinary artwork and asymmetric designs intact.
export function coverScale(data: Uint8ClampedArray, size: number): number {
  if (size < 32 || data.length !== size * size * 4) return 1
  const edge = (vertical: boolean) => {
    const pixel = (a: number, b: number) => 4 * (vertical ? b * size + a : a * size + b)
    const close = (i: number) =>
      Math.abs(data[i] - data[0]) + Math.abs(data[i + 1] - data[1]) + Math.abs(data[i + 2] - data[2]) <
      30
    let count = 0
    for (; count < size * 0.19; count++) {
      let off = 0
      for (let col = 0; col < size; col++) {
        if (!close(pixel(count, col)) || !close(pixel(size - 1 - count, col))) off++
      }
      if (off > size * 0.06) break
    }
    return count >= size * 0.05 && count < size * 0.19 ? count : 0
  }
  const band = Math.max(edge(false), edge(true))
  return band ? Math.min(1.55, size / (size - 2 * (band + 1))) : 1
}
