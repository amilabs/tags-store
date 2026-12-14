// Own-key reads, writes, drops, filters and change lists over an `items`
// object. Every key is an own data property, so names such as `__proto__`,
// `constructor` and `prototype` are plain keys. No function mutates its input.

const hasOwn = (object, key) => (
  object !== null &&
  object !== undefined &&
  Object.prototype.hasOwnProperty.call(object, key)
)

function define (out, key, item) {
  Object.defineProperty(out, key, {
    value: item,
    enumerable: true,
    writable: true,
    configurable: true,
  })
  return out
}

export function ownItem (items, key) {
  return hasOwn(items, key) ? items[key] : undefined
}

export function withItems (items, entries) {
  const out = {}
  Object.keys(items || {}).forEach(key => define(out, key, items[key]))
  entries.forEach(entry => define(out, entry[0], entry[1]))
  return out
}

export function withoutKeys (items, keys) {
  const out = {}
  Object.keys(items || {})
    .filter(key => keys.indexOf(key) === -1)
    .forEach(key => define(out, key, items[key]))
  return out
}

export function itemsWhere (items, predicate) {
  return Object.keys(items || {})
    .filter(key => predicate(items[key], key))
    .map(key => [key, items[key]])
}

export function changeLists (items, { entry, removal }) {
  const list = (predicate, shape) => itemsWhere(items, predicate)
    .map(pair => shape(pair[1], pair[0]))

  return {
    insert: list(item => item.dirty === 1 && !item.removed, entry),
    update: list(item => item.dirty === 2 && !item.removed, entry),
    remove: list(item => item.removed, removal),
  }
}
