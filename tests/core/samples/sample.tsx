/**
 * TypeScript with JSX, as sample.ts: shapes a mutator gets wrong.
 * ast-mutators-parse.test.js mutates it; nothing runs it.
 */
import { useEffect, useState, type ReactNode } from 'react'

type Item = { id: number, label?: string, tags: string[] }

interface Props {
  items: Item[]
  selected?: number | null
  children?: ReactNode
  onSelect?: (id: number) => void
}

const pick = <T,>(from: T[], at = 0) => from[at] ?? from[from.length - 1]!

const Badge = ({ label = '', count = 1 }) =>
  <span title="" className={`badge ${label}`}>{label || '—'}{count > 1 && <b>{count}</b>}</span>

export function List({ items, selected = null, children, onSelect }: Props) {
  const [open, setOpen] = useState<boolean>(false)
  const [first, ...others] = items as readonly Item[]
  const shown = open ? items : items.slice(0, 3)

  useEffect(() => {
    if (!open) return
    const timer = setInterval(() => setOpen(was => !was), 1_000)
    return () => clearInterval(timer)
  }, [open, items.length])

  if (!items.length) return null

  return (
    <section aria-expanded={open} data-count={others.length + 1}>
      {children ?? <h2>{first!.label?.toUpperCase() || 'None'}</h2>}
      <ul style={{ ...(open && { maxHeight: 'none' }), opacity: open ? 1 : 0.5 }}>
        {shown.filter(({ tags }) => !tags.includes('hidden')).map(item => (
          <li key={item.id} onClick={() => onSelect?.(item.id)}>
            <Badge {...{ ...item, count: item.tags.length }} />
            {item.id === selected ? <em>{item.label}</em> : pick(item.tags)}
          </li>
        ))}
      </ul>
      {items.length > 3 && !open && (
        <button onClick={async () => { await null; setOpen(true) }}>
          {Array.from(others).length} more
        </button>
      )}
    </section>
  )
}
