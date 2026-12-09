'use strict'

const { loadBundle } = require('./helpers/bundle')

const ADDRESSES = {
  '0xa': {
    address: '0xA', addressTags: ['T1', 'T2', 'T3'], addressUserNote: 'na',
    isWatchingDisabled: false, watching: ['in'], watchingChannels: ['email'], dirty: 1, updatedTime: 5,
  },
  '0xb': { address: '0xB', addressTags: ['T1'], addressUserNote: '' },
  '0xr': {
    address: '0xR', addressTags: ['X'], addressUserNote: 'nr',
    watching: ['out'], watchingChannels: ['email'], removed: true, updatedTime: 7,
  },
}

const TXS = {
  '0xt': { txHash: '0xT', txTags: ['T1'], txUserNote: 'nt', dirty: 2, updatedTime: 9 },
  '0xu': { txHash: '0xU', txTags: ['T2'], txUserNote: '' },
  '0xq': { txHash: '0xQ', txTags: ['X'], txUserNote: 'nq', removed: true },
}

const TAGS = {
  t1: { tagName: 'T1' },
  beta: { tagName: 'beta' },
  alpha: { tagName: 'Alpha', tagUserNote: 'first' },
  gone: { tagName: 'Gone', removed: true },
}

function load () {
  return loadBundle({
    storage: [
      ['ethpuuid', '"u1"'],
      ['u1.userAddresses', JSON.stringify({ items: ADDRESSES })],
      ['u1.userTxs', JSON.stringify({ items: TXS })],
      ['u1.userTags', JSON.stringify({ items: TAGS })],
    ],
  }).lib
}

describe('Reading the stores: addresses', () => {
  test('getAddressTags and getAddressNote: absent, present, removed, withRemoved', () => {
    const store = load().userAddressesStore
    expect(store.getAddressTags('0xNone')).toEqual([])
    expect(store.getAddressTags('0XA')).toEqual(['T1', 'T2', 'T3'])
    expect(store.getAddressTags('0xR')).toEqual([])
    expect(store.getAddressTags('0xR', true)).toEqual(['X'])
    expect(store.getAddressNote('0xNone')).toBe('')
    expect(store.getAddressNote('0XA')).toBe('na')
    expect(store.getAddressNote('0xR')).toBe('')
    expect(store.getAddressNote('0xR', true)).toBe('nr')
  })

  test('getAddressWatch: absent, present, removed, withRemoved', () => {
    const store = load().userAddressesStore
    expect(store.getAddressWatch('0xNone')).toBeUndefined()
    expect(store.getAddressWatch('0XA')).toEqual({ isWatchingDisabled: false, watching: ['in'], watchingChannels: ['email'] })
    expect(store.getAddressWatch('0xB')).toEqual({ isWatchingDisabled: true, watching: [], watchingChannels: [] })
    expect(store.getAddressWatch('0xR')).toBeUndefined()
    expect(store.getAddressWatch('0xR', true)).toEqual({ isWatchingDisabled: false, watching: ['out'], watchingChannels: ['email'] })
  })

  test('getItemStatus: absent, inserted, synced, removed', () => {
    const store = load().userAddressesStore
    const none = { updatedTime: 0, isExists: false, isInserted: false, isUpdated: false, isRemoved: false, isWatching: false }
    expect(store.getItemStatus('0xNone')).toEqual(none)
    expect(store.getItemStatus('0XA')).toEqual({ ...none, updatedTime: 5, isExists: true, isInserted: true })
    expect(store.getItemStatus('0xB')).toEqual({ ...none, isExists: true })
    expect(store.getItemStatus('0xR')).toEqual({ ...none, updatedTime: 7, isExists: true, isRemoved: true })
  })

  test('canRemove: only a present item that is not removed', () => {
    const store = load().userAddressesStore
    expect(store.canRemove('0xNone')).toBe(false)
    expect(store.canRemove('0XA')).toBe(true)
    expect(store.canRemove('0xR')).toBe(false)
  })

  test('getAllAddressTagsCount counts addresses, not tags', () => {
    const store = load().userAddressesStore
    expect(store.getAllAddressTagsCount()).toBe(2)
  })

  test('getItems lists the items not removed, then tmpRemoved', () => {
    const lib = load()
    lib.actions.boundRemoveAddress('0xB')
    const items = lib.userAddressesStore.getItems()
    expect(items.map(item => item.address)).toEqual(['0xA', '0xB'])
    expect(items[1]).toMatchObject({ removed: true })
  })
})

describe('Reading the stores: transactions', () => {
  test('getTxTags: absent, present, removed, withRemoved', () => {
    const store = load().userTxsStore
    expect(store.getTxTags('0xNone')).toEqual([])
    expect(store.getTxTags('0XT')).toEqual(['T1'])
    expect(store.getTxTags('0xQ')).toEqual([])
    expect(store.getTxTags('0xQ', true)).toEqual(['X'])
  })

  test('getTxNote takes no withRemoved', () => {
    const store = load().userTxsStore
    expect(store.getTxNote('0xNone')).toBe('')
    expect(store.getTxNote('0XT')).toBe('nt')
    expect(store.getTxNote('0xQ')).toBe('')
    expect(store.getTxNote('0xQ', true)).toBe('')
  })

  test('getAllTxsCount, getItemStatus and getItems', () => {
    const lib = load()
    const store = lib.userTxsStore
    expect(store.getAllTxsCount()).toBe(2)
    expect(store.getItemStatus('0XT')).toEqual({
      updatedTime: 9, isExists: true, isInserted: false, isUpdated: true, isRemoved: false, isWatching: false,
    })
    expect(store.getItemStatus('0xQ')).toMatchObject({ isExists: true, isRemoved: true, isWatching: false })
    lib.actions.boundRemoveTx('0xU')
    expect(store.getItems().map(item => item.txHash)).toEqual(['0xT', '0xU'])
  })
})

describe('Reading the stores: tags, app and user info', () => {
  test('getTags is sorted and leaves a removed tag out', () => {
    expect(load().userTagsStore.getTags()).toEqual(['Alpha', 'T1', 'beta'])
  })

  test('getTag and hasTag ignore the letter case and removed tags', () => {
    const store = load().userTagsStore
    expect(store.getTag('ALPHA')).toEqual({ tagName: 'Alpha', tagUserNote: 'first' })
    expect(store.hasTag('aLPHA')).toBe(true)
    expect(store.getTag('gone')).toBeUndefined()
    expect(store.hasTag('Gone')).toBe(false)
    expect(store.getTag('none')).toBeUndefined()
    expect(store.hasTag('none')).toBe(false)
    expect(store.getItems().map(item => item.tagName)).toEqual(['T1', 'beta', 'Alpha'])
  })

  test('the app reads on an empty storage and after its toggles', () => {
    const { lib } = loadBundle()
    const app = lib.appStore
    expect(app.getLastSyncedAt()).toBe(1)
    expect(app.getLastSyncCall()).toBe(0)
    expect(app.getNotificationChannels()).toEqual([])
    expect(app.canSyncTagsAndNotes()).toBe(true)
    expect(app.hidePrivateTags()).toBeUndefined()
    expect(app.canShowDialogHelp()).toBe(true)
    expect(app.canPushChanges()).toBe(true)

    lib.actions.boundToggleSyncTagsAndNotes(false)
    lib.actions.boundToggleHidePrivateTags(true)
    lib.actions.boundToggleShowDialogHelp(false)
    lib.actions.boundUpdateNotificationChannels(['email'])
    expect(app.canSyncTagsAndNotes()).toBe(false)
    expect(app.hidePrivateTags()).toBe(true)
    expect(app.canShowDialogHelp()).toBe(false)
    expect(app.getNotificationChannels()).toEqual(['email'])
  })

  test('the user name comes from boundUpdateUserName', () => {
    const { lib } = loadBundle()
    expect(lib.userInfoStore.getState().userName).toBeUndefined()
    lib.actions.boundUpdateUserName('Ann')
    expect(lib.userInfoStore.getState().userName).toBe('Ann')
  })
})
