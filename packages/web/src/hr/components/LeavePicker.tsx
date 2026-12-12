// Small menu opened from a cell of the attendance register: choose whole day, morning or afternoon, then the status.
import React, { useLayoutEffect, useEffect, useRef, useState } from 'react';
import type { DayHalf, LeaveRecord } from '@nbw/shared';

export type LeaveType = LeaveRecord['type'];
type Part = 'day' | DayHalf;

const OPTIONS: { type: LeaveType | undefined; label: string; code: string; cls: string }[] = [
  { type: undefined, label: 'Present', code: 'x', cls: 'is-x' },
  { type: 'Annual', label: 'Annual leave', code: 'AL', cls: 'is-al' },
  { type: 'Casual', label: 'Casual leave', code: 'CL', cls: 'is-cl' },
  { type: 'Sick', label: 'Sick leave', code: 'SL', cls: 'is-sl' },
  { type: 'Unpaid', label: 'Unpaid leave', code: 'L', cls: 'is-l' },
  { type: 'Other', label: 'Other leave', code: 'L', cls: 'is-l' },
];
const PARTS: { part: Part; label: string }[] = [
  { part: 'day', label: 'Whole day' },
  { part: 'AM', label: 'Morning' },
  { part: 'PM', label: 'Afternoon' },
];
const nameOf = (type: LeaveType | undefined) => OPTIONS.find(o => o.type === type)!.label;

interface LeavePickerProps {
  title: string;
  /** Current leave in the morning and the afternoon (undefined = present). */
  am?: LeaveType;
  pm?: LeaveType;
  /** Viewport position under the clicked cell (its horizontal centre). */
  top: number;
  left: number;
  /** The cell that opened the menu; focus returns to it and clicks on it do not count as "outside". */
  anchor: HTMLElement;
  onChoose: (part: Part, type: LeaveType | undefined) => void;
  onClose: () => void;
}

export const LeavePicker: React.FC<LeavePickerProps> = ({ title, am, pm, top, left, anchor, onChoose, onClose }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [part, setPart] = useState<Part>(am !== pm ? 'AM' : 'day');
  const [pos, setPos] = useState({ top, left });
  const current = part === 'PM' ? pm : part === 'AM' ? am : am === pm ? am : null;

  // Keep the menu inside the window: flip above the cell when there is no room below.
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    const width = box.width || 260;
    const height = box.height || 300;
    const cell = anchor.getBoundingClientRect();
    const x = Math.min(Math.max(8, left - width / 2), window.innerWidth - width - 8);
    const y = top + height > window.innerHeight - 8 && cell.top - height - 6 > 8 ? cell.top - height - 6 : top;
    setPos({ top: y, left: x });
  }, [top, left, anchor]);

  const close = useRef(onClose);
  useLayoutEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    const menu = ref.current;
    (menu?.querySelector<HTMLButtonElement>('.att-pick-option[aria-pressed="true"]') ?? menu?.querySelector<HTMLButtonElement>('.att-pick-option'))?.focus();
  }, [anchor]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close.current();
        anchor.focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !anchor.contains(t)) close.current();
    };
    const onMove = () => close.current();
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [anchor]);

  return (
    <div ref={ref} className="att-pick print-hidden" role="dialog" aria-label={`Attendance for ${title}`} style={{ top: pos.top, left: pos.left }}>
      <p className="att-pick-title">{title}</p>
      <p className="att-pick-now">{am === pm ? nameOf(am) : `Morning: ${nameOf(am)} · Afternoon: ${nameOf(pm)}`}</p>
      <div className="att-pick-parts" role="group" aria-label="Part of the day">
        {PARTS.map(p => (
          <button key={p.part} type="button" aria-pressed={part === p.part} onClick={() => setPart(p.part)}>{p.label}</button>
        ))}
      </div>
      <div className="att-pick-list" role="group" aria-label="Status">
        {OPTIONS.map(o => (
          <button
            key={o.label}
            type="button"
            className="att-pick-option"
            aria-pressed={current === o.type}
            onClick={() => onChoose(part, o.type)}
          >
            <i className={`att-cell ${o.cls}`}>{part !== 'day' && o.type ? `½${o.code}` : o.code}</i>
            <span>{o.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
};
