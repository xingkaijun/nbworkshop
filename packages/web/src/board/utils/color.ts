export const shade = (hex: string, percent: number): string => {
  const normalized = hex.replace('#', '')
  const value =
    normalized.length === 3
      ? normalized.split('').map((char) => char + char).join('')
      : normalized
  const number = parseInt(value, 16)
  const amount = Math.round(2.55 * percent)
  const red = Math.min(255, Math.max(0, (number >> 16) + amount))
  const green = Math.min(255, Math.max(0, ((number >> 8) & 0xff) + amount))
  const blue = Math.min(255, Math.max(0, (number & 0xff) + amount))
  return `#${((red << 16) | (green << 8) | blue).toString(16).padStart(6, '0')}`
}

export const readableTextColor = (hex: string): string => {
  const normalized = hex.replace('#', '')
  const value =
    normalized.length === 3
      ? normalized.split('').map((char) => char + char).join('')
      : normalized
  const red = parseInt(value.slice(0, 2), 16)
  const green = parseInt(value.slice(2, 4), 16)
  const blue = parseInt(value.slice(4, 6), 16)
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue > 155 ? '#12252F' : '#FFFFFF'
}
