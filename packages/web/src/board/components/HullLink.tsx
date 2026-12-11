import { useRef, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router-dom'

interface Props {
  shipId: string
  hullNumber: string
  className?: string
  style?: CSSProperties
  title?: string
  children: ReactNode
  'data-ship-id'?: string
}

/**
 * Link to a ship's particulars. The Gantt chart pans by dragging, so a drag that starts on a ship must not
 * count as a click: the link only follows when the pointer moved less than a few pixels.
 */
export function HullLink({ shipId, hullNumber, className, style, title, children, ...rest }: Props) {
  const start = useRef<{ x: number; y: number } | null>(null)
  return (
    <Link
      {...rest}
      to={`/ships/${encodeURIComponent(shipId)}`}
      className={className}
      style={style}
      title={title ?? `Open ${hullNumber} particulars`}
      draggable={false}
      onPointerDown={(event) => {
        start.current = { x: event.clientX, y: event.clientY }
      }}
      onClick={(event) => {
        const from = start.current
        start.current = null
        if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) > 4) event.preventDefault()
      }}
    >
      {children}
    </Link>
  )
}
