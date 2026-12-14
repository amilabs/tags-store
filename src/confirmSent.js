import { ownItem, withItems, withoutKeys } from './itemMap'

// Confirms the lists one POST sent, against the item maps they were taken
// from (`sentItems`). An item that is still the very object that was sent is
// confirmed as SYNC_CHANGES confirms it; an item edited while the POST was in
// flight keeps the edit, marked for the service's new state. Returns a new
// {items, tmpRemoved}; mutates nothing.
export function confirmSent (state, sentItems, lists, { keyOf, confirmed }) {
  const items = state.items || {}
  const tmpRemoved = state.tmpRemoved
  const put = []
  const drop = []
  const dropRemoved = []

  const confirm = (kind, entry) => {
    const key = keyOf(entry)
    const item = ownItem(items, key)

    if (item === undefined) {
      // An unsynced item removed in flight left `items`; its removal is sent next.
      const removed = kind === 'insert' && tmpRemoved ? ownItem(tmpRemoved, key) : undefined
      if (removed && removed.removed) {
        put.push([key, removed])
      }
      return
    }

    if (item === ownItem(sentItems, key)) {
      if (kind === 'remove') {
        drop.push(key)
      } else {
        put.push([key, confirmed(entry)])
        dropRemoved.push(key)
      }
      return
    }

    if (kind === 'remove') {
      if (item.removed) {
        drop.push(key)
      } else {
        put.push([key, { ...item, dirty: 1 }])
      }
    } else if (!item.removed) {
      put.push([key, { ...item, dirty: 2 }])
    }
  }

  ;['insert', 'update', 'remove'].forEach(kind => {
    (Array.isArray(lists?.[kind]) ? lists[kind] : []).forEach(entry => confirm(kind, entry))
  })

  return {
    items: withItems(withoutKeys(items, drop), put),
    tmpRemoved: tmpRemoved && withoutKeys(tmpRemoved, dropRemoved),
  }
}
