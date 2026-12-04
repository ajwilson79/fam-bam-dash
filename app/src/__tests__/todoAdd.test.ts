import { describe, it, expect } from 'vitest'
import { addTodoByListName, MAX_TODO_TEXT } from '../lib/todoAdd'

const base = () => ({
  lists: [
    { id: 'l1', name: 'Mom', items: [] },
    {
      id: 'l2',
      name: 'Tony',
      items: [
        { id: 'a', text: 'pinned', done: false, updatedAt: 1, pinned: true },
        { id: 'b', text: 'plain', done: false, updatedAt: 1 },
      ],
    },
  ],
  activeListId: 'l1',
})

describe('addTodoByListName', () => {
  it('adds to the named list, case-insensitively', () => {
    const r = addTodoByListName(base(), 'tONy', '  milk  ', 123)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.listName).toBe('Tony')
    expect(r.text).toBe('milk')
    const items = r.state.lists[1].items
    expect(items.map(i => i.text)).toEqual(['pinned', 'milk', 'plain'])
    expect(items[1]).toMatchObject({ done: false, updatedAt: 123 })
    expect(items[1].id).toMatch(/^item-/)
  })

  it('does not mutate the input state and leaves other lists alone', () => {
    const s = base()
    const r = addTodoByListName(s, 'Mom', 'eggs')
    expect(s.lists[0].items).toHaveLength(0)
    expect(r.ok && r.state.lists[1]).toBe(s.lists[1])
    expect(r.ok && r.state.activeListId).toBe('l1')
  })

  it('appends when every item is pinned', () => {
    const s = { lists: [{ id: 'x', name: 'A', items: [{ id: 'p', text: 'p', done: false, updatedAt: 1, pinned: true }] }] }
    const r = addTodoByListName(s, 'A', 'new')
    expect(r.ok && r.state.lists[0].items.map(i => i.text)).toEqual(['p', 'new'])
  })

  it('404s with the list names for an unknown list', () => {
    const r = addTodoByListName(base(), 'Nobody', 'x')
    expect(r).toMatchObject({ ok: false, status: 404, lists: ['Mom', 'Tony'] })
  })

  it('400s on empty, oversized or non-string input', () => {
    expect(addTodoByListName(base(), 'Mom', '   ')).toMatchObject({ ok: false, status: 400 })
    expect(addTodoByListName(base(), 'Mom', 'x'.repeat(MAX_TODO_TEXT + 1))).toMatchObject({ ok: false, status: 400 })
    expect(addTodoByListName(base(), 'Mom', 5)).toMatchObject({ ok: false, status: 400 })
    expect(addTodoByListName(base(), undefined, 'x')).toMatchObject({ ok: false, status: 400 })
  })
})
