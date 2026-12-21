import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { api } from '../api/client'
import { SESSION_TITLE_MAX } from '../lib/session-title'

type SessionTitleFieldProps = {
  sessionId: string
  title: string
  editable: boolean
  onSaved?: (title: string) => void
  label?: string
  /** Shown only when the input is empty — never reuse the field label as a fake value. */
  placeholder?: string
  saveErrorLabel?: string
  savingLabel?: string
  className?: string
}

export default function SessionTitleField({
  sessionId,
  title,
  editable,
  onSaved,
  label,
  placeholder,
  saveErrorLabel = 'Could not save title',
  savingLabel = 'Saving…',
  className = '',
}: SessionTitleFieldProps) {
  const [value, setValue] = useState(title)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Draft Launchpad starts editing only when the title is blank so an empty
  // session can be named immediately. Once a real title exists, the <h1> is
  // the page heading (#1074) and click/keyboard focuses the editor.
  const [editing, setEditing] = useState(() => editable && !title.trim())
  const lastSaved = useRef(title)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setValue(title)
    lastSaved.current = title
    if (editable && !title.trim()) setEditing(true)
  }, [title, editable])

  useEffect(() => {
    if (editing && editable) inputRef.current?.focus()
  }, [editing, editable])

  async function saveTitle(next: string) {
    const trimmed = next.trim()
    if (!trimmed || trimmed === lastSaved.current) {
      setEditing(false)
      setValue(lastSaved.current)
      return
    }

    setSaving(true)
    setError(null)
    const res = await api<{ session: { title: string } }>(
      `/api/sessions/${encodeURIComponent(sessionId)}`,
      { method: 'PATCH', body: { title: trimmed } },
    )
    setSaving(false)

    if (!res.ok) {
      setError(res.error.message || saveErrorLabel)
      setValue(lastSaved.current)
      return
    }

    lastSaved.current = trimmed
    setValue(trimmed)
    setEditing(false)
    onSaved?.(trimmed)
  }

  function handleBlur() {
    if (!editable || saving) return
    void saveTitle(value)
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault()
      e.currentTarget.blur()
    }
    if (e.key === 'Escape') {
      setValue(lastSaved.current)
      setEditing(false)
      e.currentTarget.blur()
    }
  }

  const headingText = value.trim() || placeholder || 'Untitled session'
  const headingClass = 'text-3xl font-semibold focus:outline-none dark:text-[#F0F2F8]'

  if (!editable) {
    return (
      <h1 tabIndex={-1} className={`${headingClass} ${className}`}>
        {title.trim() || placeholder || 'Untitled session'}
      </h1>
    )
  }

  // Editable: the real session title is always an <h1> text node so Launchpad
  // page content / heading queries see "QA Ronde 3", not the field label
  // "Session title" (#1074 / #1068 / #1059). Click the heading to edit.
  if (!editing) {
    return (
      <div className={`space-y-1 ${className}`}>
        <h1
          tabIndex={0}
          className={`${headingClass} cursor-text rounded-sm hover:bg-pulse-50 dark:hover:bg-white/5 focus-visible:ring-2 focus-visible:ring-teal-500`}
          onClick={() => setEditing(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              setEditing(true)
            }
          }}
        >
          {headingText}
        </h1>
        {(saving || error) && (
          <p
            role={error ? 'alert' : 'status'}
            aria-live="polite"
            className={`text-sm ${error ? 'text-red-600 dark:text-red-400' : 'text-pulse-500'}`}
          >
            {error ?? savingLabel}
          </p>
        )}
      </div>
    )
  }

  return (
    <div className={`space-y-1 ${className}`}>
      {label && (
        <label htmlFor={`session-title-${sessionId}`} className="sr-only">
          {label}
        </label>
      )}
      {/* Keep an h1 in the tree while editing so the session name remains
          page heading text (input values are not text nodes). */}
      <h1 className="sr-only">{headingText}</h1>
      <input
        ref={inputRef}
        id={`session-title-${sessionId}`}
        type="text"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        disabled={saving}
        maxLength={SESSION_TITLE_MAX}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        className="w-full text-3xl font-semibold bg-transparent border-b border-transparent hover:border-pulse-200 focus:border-teal-500 focus:outline-none focus:ring-0 dark:text-[#F0F2F8] dark:hover:border-[#2A3858] dark:focus:border-teal-500 disabled:opacity-60 px-0 py-1 placeholder:text-pulse-300 dark:placeholder:text-[#3A4660]"
      />
      {(saving || error) && (
        <p
          role={error ? 'alert' : 'status'}
          aria-live="polite"
          className={`text-sm ${error ? 'text-red-600 dark:text-red-400' : 'text-pulse-500'}`}
        >
          {error ?? savingLabel}
        </p>
      )}
    </div>
  )
}
