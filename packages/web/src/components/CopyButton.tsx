import { Check, Copy } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

/**
 * Writes text to the clipboard; falls back to a hidden textarea where the async API is unavailable.
 * With `html`, an HTML version goes along with it, so Word and Outlook paste a formatted table
 * while Excel and plain editors take the text.
 */
export async function copyText(text: string, html?: string): Promise<boolean> {
  try {
    if (html && navigator.clipboard?.write && typeof ClipboardItem !== 'undefined' && window.isSecureContext) {
      await navigator.clipboard.write([
        new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) }),
      ])
      return true
    }
  } catch {
    /* fall back to plain text */
  }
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
  /** Optional HTML copied along with `text` (for example the same table, for Word or Outlook). */
  html?: string
  /** Accessible name, e.g. "Copy IMO number". */
  label: string
  /** Show a word next to the icon ("Copy"), for larger buttons. */
  withText?: boolean
  className?: string
}

/** Copies `text`; the icon turns into a tick for a moment. Disabled when there is nothing to copy. */
export function CopyButton({ text, html, label, withText, className }: Props) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle')
  const timer = useRef<number | null>(null)
  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current)
  }, [])

  const copy = async () => {
    const ok = await copyText(text, html)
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
