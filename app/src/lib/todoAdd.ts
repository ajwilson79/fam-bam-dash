// Pure helper behind POST /api/todos/add (used by the Alexa skill). Deliberately
// has no imports: vite.config.ts loads it in Node, so it must not touch the
// browser-only code in todo.ts. The insert rule mirrors addItem() in todo.ts —
// new items go below the pinned block.

export const MAX_TODO_TEXT = 100

type Item = { id: string; text: string; done: boolean; updatedAt: number; pinned?: boolean; checkedAt?: number }
type List = { id: string; name: string; items: Item[] }
type State = { lists: List[]; activeListId?: string }

export type AddResult =
  | { ok: true; state: State; listName: string; text: string }
  | { ok: false; status: 400 | 404; error: string; lists?: string[] }

function newId(): string {
  return 'item-' + Math.random().toString(36).slice(2, 8) + '-' + Date.now().toString(36)
}

export function addTodoByListName(state: State, listName: unknown, text: unknown, now = Date.now()): AddResult {
  if (typeof listName !== 'string' || typeof text !== 'string') {
    return { ok: false, status: 400, error: 'list and text are required strings' }
  }
  const trimmed = text.trim()
  if (!trimmed) return { ok: false, status: 400, error: 'text is empty' }
  if (trimmed.length > MAX_TODO_TEXT) return { ok: false, status: 400, error: `text is over ${MAX_TODO_TEXT} characters` }

  const lists = Array.isArray(state.lists) ? state.lists : []
  const wanted = listName.trim().toLowerCase()
  const target = lists.find(l => l.name.trim().toLowerCase() === wanted)
  if (!target) {
    return { ok: false, status: 404, error: 'list not found', lists: lists.map(l => l.name) }
  }

  const item: Item = { id: newId(), text: trimmed, done: false, updatedAt: now }
  const firstUnpinned = target.items.findIndex(it => !it.pinned)
  const at = firstUnpinned === -1 ? target.items.length : firstUnpinned
  const items = [...target.items.slice(0, at), item, ...target.items.slice(at)]

  return {
    ok: true,
    listName: target.name,
    text: trimmed,
    state: { ...state, lists: lists.map(l => (l === target ? { ...l, items } : l)) },
  }
}
