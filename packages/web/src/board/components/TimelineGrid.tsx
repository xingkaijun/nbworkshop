import { useMemo, useRef, useState, type CSSProperties, type PointerEventHandler, type ReactNode } from 'react'
import type { ISODate, TimelineRange } from '../types'
import { dateToX, formatDate, getTimelineMonths, todayIso, xToDate } from '../utils/date'
import { useScrub } from '../state/ScrubContext'

interface TimelineGridProps {
  range: TimelineRange
  pxPerDay: number
  height: number
  className?: string
  children?: ReactNode
  onPointerDown?: PointerEventHandler<HTMLDivElement>
  onPointerMove?: PointerEventHandler<HTMLDivElement>
  onPointerUp?: PointerEventHandler<HTMLDivElement>
  onPointerCancel?: PointerEventHandler<HTMLDivElement>
  ariaLabel?: string
  style?: CSSProperties
}

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

const weekdayOf = (iso: ISODate): number => {
  const [year, month, day] = iso.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay()
}

export const TimelineGrid = ({
  range,
  pxPerDay,
  height,
  className = '',
  children,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  ariaLabel,
  style,
}: TimelineGridProps) => {
  const { scrubDate, setScrubDate, resetScrub } = useScrub()
  const months = useMemo(() => getTimelineMonths(range), [range])
  const today = todayIso()
  const gridRef = useRef<HTMLDivElement>(null)
  const draggingRef = useRef(false)
  const [isScrubbing, setIsScrubbing] = useState(false)
  const [hoverDate, setHoverDate] = useState<ISODate | null>(null)

  const lineDate = scrubDate ?? today
  const lineVisible = lineDate >= range.start && lineDate <= range.end
  const width = range.totalDays * pxPerDay

  // Weekend shading: one repeating 7-day gradient instead of a node per weekend.
  const weekendLayer = useMemo(() => {
    const px = pxPerDay
    const startWeekday = (weekdayOf(range.start) + 6) % 7 // Monday = 0
    const offset = ((5 - startWeekday) + 7) % 7 * px // days to the next Saturday
    const shadeEnd = offset + 2 * px
    const period = 7 * px
    return {
      backgroundImage: `repeating-linear-gradient(90deg, transparent 0, transparent ${offset}px, rgba(31,69,91,.055) ${offset}px, rgba(31,69,91,.055) ${shadeEnd}px, transparent ${shadeEnd}px, transparent ${period}px)`,
    }
  }, [range.start, pxPerDay])

  const scrubTo = (clientX: number) => {
    const rect = gridRef.current?.getBoundingClientRect()
    if (!rect) return
    setScrubDate(xToDate(clientX - rect.left, range, pxPerDay))
  }

  const updateHover = (clientX: number) => {
    const rect = gridRef.current?.getBoundingClientRect()
    if (!rect) return
    const rawX = clientX - rect.left
    if (rawX < 0 || rawX > width) {
      setHoverDate(null)
      return
    }
    const date = xToDate(rawX, range, pxPerDay)
    // only update when the day changes to avoid re-rendering on every move
    setHoverDate((current) => (current === date ? current : date))
  }

  const handleLinePointerDown: PointerEventHandler<HTMLDivElement> = (event) => {
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    draggingRef.current = true
    setIsScrubbing(true)
    scrubTo(event.clientX)
  }

  const handleLinePointerMove: PointerEventHandler<HTMLDivElement> = (event) => {
    if (!draggingRef.current) return
    scrubTo(event.clientX)
  }

  const endScrub = () => {
    draggingRef.current = false
    setIsScrubbing(false)
  }

  const hoverX = hoverDate ? dateToX(hoverDate, range, pxPerDay) : 0

  return (
    <div
      ref={gridRef}
      className={`timeline-grid ${className}`}
      style={{ width, height, ...weekendLayer, ...style }}
      onPointerDown={onPointerDown}
      onPointerMove={(event) => {
        updateHover(event.clientX)
        onPointerMove?.(event)
      }}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onPointerLeave={() => setHoverDate(null)}
      aria-label={ariaLabel}
    >
      {months.map((month, index) => (
        <div
          className={`timeline-month-band ${index % 2 === 0 ? 'is-even' : ''}`}
          key={month.key}
          style={{ left: month.dayOffset * pxPerDay, width: month.days * pxPerDay }}
        />
      ))}
      {lineVisible && (
        <div
          className={`today-keel-line ${isScrubbing ? 'is-scrubbing' : ''}`}
          style={{ left: dateToX(lineDate, range, pxPerDay) - 4 }}
          title={scrubDate ? `Reference date ${lineDate} (drag to move, double-click to return to today)` : `Today ${today} (drag to inspect any date)`}
          onPointerDown={handleLinePointerDown}
          onPointerMove={handleLinePointerMove}
          onPointerUp={endScrub}
          onPointerCancel={endScrub}
          onDoubleClick={(event) => {
            event.stopPropagation()
            resetScrub()
          }}
        />
      )}
      {children}
      {hoverDate && !isScrubbing && (
        <div
          className="grid-hover-chip"
          style={{ left: Math.min(Math.max(hoverX, 42), Math.max(width - 42, 42)) }}
        >
          {formatDate(hoverDate)} {WEEKDAY_LABELS[weekdayOf(hoverDate)]}
        </div>
      )}
    </div>
  )
}
