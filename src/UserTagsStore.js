import ReduceStore from 'flux/lib/FluxReduceStore'
import localStore from './localStore'
import dispatcher from './dispatcher'
import { isEmpty, differenceBy, intersectionBy, validate } from './utils'
import { ownItem, withItems, withoutKeys, itemsWhere, changeLists } from './itemMap'
import { confirmSent } from './confirmSent'
import {
  ADD_TX_TAG,
  ADD_ADDRESS_TAG,
  CLEAR_DATABASE,
  CONFIRM_SENT_CHANGES,
  MARK_ALL_AS_DIRTY,
  MERGE_DATA,
  REPLACE_TX_TAGS_AND_NOTE,
  REPLACE_ADDRESS_TAGS_AND_NOTE,
  RESET_FROM_DATA,
  RESET_FROM_STORE,
  SYNC_CHANGES,
  UPDATE_DIRTY_STATUS,
} from './actions'
import appStore from './AppStore'

const INITIAL_STATE = {
  items: {},
}

const allItems = items => itemsWhere(items, () => true)
const list = value => (Array.isArray(value) ? value : [])

class UserTagsStore extends ReduceStore {

  get key () {
    return 'userTags'
  }

  get actions () {
    return {
      [ADD_TX_TAG]: this.handleAddAddressTag,
      [ADD_ADDRESS_TAG]: this.handleAddAddressTag,
      [CLEAR_DATABASE]: this.handleClearDatabase,
      [CONFIRM_SENT_CHANGES]: this.handleConfirmSentChanges,
      [MARK_ALL_AS_DIRTY]: this.handleMarkAllAsDirty,
      [MERGE_DATA]: this.handleMergeData,
      [REPLACE_TX_TAGS_AND_NOTE]: this.handleReplaceAddressTagsAndNote,
      [REPLACE_ADDRESS_TAGS_AND_NOTE]: this.handleReplaceAddressTagsAndNote,
      [RESET_FROM_DATA]: this.handleResetFromData,
      [RESET_FROM_STORE]: this.handleResetFromStore,
      [SYNC_CHANGES]: this.handleSyncChanges,
      [UPDATE_DIRTY_STATUS]: this.handleUpdateDirtyStatus,
    }
  }

  createKey (data) {
    return String(data).toLowerCase()
  }

  setDescriptor (data) {
    this.descriptor = data
  }

  getInitialState () {
    const state = localStore.read(this.key)
    return (state?.items && typeof state.items === 'object' && !Array.isArray(state.items)) ? state : INITIAL_STATE
  }

  getStoreState () {
    const { items } = this.getState()
    return { items }
  }

  getExportJSON ({ types }) {
    if (Array.isArray(types)) {
      if (types.indexOf('tags') === -1) {
        return {}
      }
    }

    const state = this.getState()
    return {
      userTags: {
        items: Object.values(state.items)
          .filter(item => !item.removed)
          .map(item => ({
            tagName: item.tagName,
            tagUserNote: item.tagUserNote,
          }))
      }
    }
  }

  getItems () {
    const state = this.getState()
    return [].concat(
      Object.values(state?.items ?? {}).filter(item => !item.removed),
    )
  }

  getTags () {
    const state = this.getState()
    return Object.values(state.items)
      .filter(item => !item.removed)
      .map(item => item.tagName)
      .sort()
  }

  getTag (key) {
    const tag = ownItem(this.getState().items, this.createKey(key))
    return (tag && !tag.removed) ? tag : undefined
  }

  hasTag (key) {
    return Boolean(this.getTag(key))
  }

  getChanges (/* timestamp */) {
    const { insert, update, remove } = changeLists(this.getState().items, {
      entry: item => ({ tagName: item.tagName, tagUserNote: item.tagUserNote }),
      removal: item => ({ tagName: item.tagName }),
    })

    if (isEmpty(remove) && isEmpty(insert) && isEmpty(update)) {
      return
    }

    return {
      userTag: {
        update,
        insert,
        remove,
      }
    }
  }

  reduce (state, action) {
    if (action.type && typeof this.actions[action.type] === 'function') {
      return this.actions[action.type](state, action)
    }

    return state
  }

  handleMergeData = (state, action) => {
    let data = action?.payload?.data?.userTags?.items || []
    data = Array.isArray(data) ? data : []

    if (isEmpty(data)) {
      return state
    }

    let items = withItems({}, data.map(item => {
      const key = this.createKey(item.tagName)
      return [key, {
        tagName: item.tagName,
        tagUserNote: item.tagUserNote,
        dirty: ownItem(state?.items, key) ? 2 : 1,
      }]
    }))

    if (this.descriptor) {
      items = withItems({}, itemsWhere(items, item => validate(item, this.descriptor)))
    }

    return {
      ...state,
      items: withItems(state?.items, allItems(items)),
    }
  }

  handleResetFromData = (state, action) => {
    this.getDispatcher().waitFor([
      appStore.getDispatchToken(),
    ])

    let data = action.payload?.userTags?.items || []
    data = Array.isArray(data) ? data : []
    if (this.descriptor) {
      data = data.filter(item => validate(item, this.descriptor))
    }

    const prevData = Object.values(state.items || {})
    const created = differenceBy(data, prevData, item => this.createKey(item.tagName))
    const removed = differenceBy(prevData, data, item => this.createKey(item.tagName))
    const updated = intersectionBy(data, prevData, item => this.createKey(item.tagName))
    const create = (item, mark) => [this.createKey(item.tagName), {
      tagName: item.tagName,
      tagUserNote: item.tagUserNote,
      ...mark,
    }]

    return {
      items: withItems({}, [].concat(
        created.map(item => create(item, { dirty: 1 })),
        updated.map(item => create(item, { dirty: 2 })),
        removed.map(item => create(item, { removed: true })),
      )),
    }
  }

  handleClearDatabase = () => {
    this.getDispatcher().waitFor([
      appStore.getDispatchToken(),
    ])

    return INITIAL_STATE
  }

  handleResetFromStore = () => {
    this.getDispatcher().waitFor([
      appStore.getDispatchToken(),
    ])

    return this.getInitialState()
  }

  handleAddAddressTag = (state, action) => {
    const tagName = action.payload.tag
    const key = this.createKey(tagName)
    let prevData = ownItem(state?.items, key)
    prevData = prevData && !prevData.removed ? prevData : undefined

    return {
      ...state,
      items: withItems(state?.items, [[key, {
        tagName,
        tagUserNote: undefined,
        dirty: prevData ? (prevData.dirty || 2) : 1,
        removed: false,
      }]]),
    }
  }

  handleReplaceAddressTagsAndNote = (state, action) => {
    if (!action?.payload?.tags) {
      return state
    }

    const tags = []
    action.payload.tags.forEach(tagName => {
      const key = this.createKey(tagName)
      let prevData = ownItem(state?.items, key)
      prevData = prevData && !prevData.removed ? prevData : undefined

      if (prevData && prevData.tagName === tagName) {
        return
      }

      tags.push([key, {
        tagName,
        tagUserNote: undefined,
        dirty: prevData ? (prevData.dirty || 2) : 1,
        removed: false,
      }])
    })

    if (isEmpty(tags)) {
      return state
    }

    return {
      ...state,
      items: withItems(state?.items, tags),
    }
  }

  handleSyncChanges = (state, action) => {
    if (!action?.payload?.userTag) {
      return state
    }

    const {
      created,
      updated,
      deleted,
      update,
      insert,
      remove,
    } = action.payload.userTag

    if (!isEmpty(deleted) || !isEmpty(remove)) {
      const keys = (deleted || remove).map(item => this.createKey(item?.tagName ?? item))
      state = {
        ...state,
        items: withoutKeys(state.items, keys)
      }
    }

    const entries = [].concat(list(created || insert), list(updated || update))
      .map(item => [this.createKey(item.tagName), item])

    return {
      ...state,
      items: withItems(state?.items, entries),
    }
  }

  handleConfirmSentChanges = (state, action) => (!action.payload.changes?.userTag ? state : {
    ...state,
    items: confirmSent(state, action.payload.sent?.userTag, action.payload.changes.userTag, {
      keyOf: entry => this.createKey(entry.tagName),
      confirmed: entry => entry,
    }).items,
  })

  handleMarkAllAsDirty = (state) => {
    return {
      ...state,
      items: withItems({}, allItems(state.items).map(([key, item]) => [key, {
        ...item,
        dirty: item?.dirty ?? 1,
      }])),
    }
  }

  handleUpdateDirtyStatus = (state, action) => {
    let tags = action?.payload?.tags ?? []
    const from = action?.payload?.from
    const to = action?.payload?.to

    if (isEmpty(tags) || !from || !to) {
      return state
    }

    tags = tags.map(item => this.createKey(item))

    return {
      ...state,
      items: withItems({}, allItems(state.items).map(([key, item]) => [key, (
        item?.dirty === from && tags.indexOf(key) !== -1 ? { ...item, dirty: to } : item
      )])),
    }
  }

}

export default new UserTagsStore(dispatcher)
