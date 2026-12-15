import { v4 as uuidv4 } from 'uuid'
import store from 'store2'

class LocalStore {
  constructor () {
    const uuid = uuidv4()
    const ethpuuid = store('ethpuuid') || (store('ethpuuid', uuid), uuid)
    this._store = store.namespace(ethpuuid)
  }

  store (...args) {
    return this._store(...args)
  }

  // A stored value, only when it is a plain object; otherwise undefined.
  read (key) {
    const value = this._store(key)
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined
  }

  // A stored item store's state, only when its `items` is a plain object;
  // otherwise undefined.
  readItems (key) {
    const state = this.read(key)
    const items = state?.items
    return items !== null && typeof items === 'object' && !Array.isArray(items) ? state : undefined
  }

  userId () {
    return this._store.namespace()
  }

  reset (uuid = uuidv4()) {
    const prevStore = this._store
    store('ethpuuid', uuid)
    this._store = store.namespace(uuid)
    prevStore.clearAll()
  }

  clear () {
    this._store.clearAll()
  }

  switch (uuid) {
    if (uuid) {
      store('ethpuuid', uuid)
      this._store = store.namespace(uuid)
    }
  }
}

export default new LocalStore()
