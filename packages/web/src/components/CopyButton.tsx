import { Check, Copy } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

/** Writes text to the clipboard; falls back to a hidden textarea where the async API is unavailable. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    /* fall through to the older method */
  }
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  area.remove()
  return ok
}

interface Props {
  text: string
  /** Accessible name, e.g. "Copy IMO number". */
  label: string
  /** Show a word next to the icon ("Copy"), for larger buttons. */
  withText?: boolean
  className?: string
}

/** Copies `text`; the icon turns into a tick for a moment. Disabled when there is nothing to copy. */
export function CopyButton({ text, label, withText, className }: Props) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle')
  const timer = useRef<number | null>(null)
  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current)
  }, [])

  const copy = async () => {
    const ok = await copyText(text)
    setState(ok ? 'done' : 'failed')
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setState('idle'), 1600)
  }

  const title = state === 'done' ? 'Copied' : state === 'failed' ? 'Could not copy' : label
  return (
    <button
      type="button"
      className={`copy-button${state === 'done' ? ' is-done' : ''}${state === 'failed' ? ' is-failed' : ''}${className ? ' ' + className : ''}`}
      onClick={() => void copy()}
      disabled={!text}
      title={title}
      aria-label={label}
    >
      {state === 'done' ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
      {withText && <span>{state === 'done' ? 'Copied' : 'Copy'}</span>}
      <span className="visually-hidden" role="status">{state === 'done' ? 'Copied' : state === 'failed' ? 'Could not copy' : ''}</span>
    </button>
  )
}
