'use strict'

const { loadBundle } = require('./helpers/bundle')

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

function entries () {
  return Object.keys(localStorage).map(key => [key, localStorage.getItem(key)])
}

function stored (key) {
  return JSON.parse(localStorage.getItem(key))
}

describe('The browser identity and the storage layout', () => {
  test('an empty storage gets a JSON-quoted v4 UUID as the identity', () => {
    const { lib } = loadBundle()
    const raw = localStorage.getItem('ethpuuid')
    expect(raw).toMatch(/^".*"$/)
    const id = JSON.parse(raw)
    expect(id).toMatch(UUID_V4)
    expect(lib.localStore.userId()).toBe(id)
  })

  test('an existing JSON identity is reused', () => {
    const { lib } = loadBundle({ storage: [['ethpuuid', '"known-id"']] })
    expect(lib.localStore.userId()).toBe('known-id')
    expect(localStorage.getItem('ethpuuid')).toBe('"known-id"')
  })

  test('an identity that is not JSON is used as it is', () => {
    const { lib } = loadBundle({ storage: [['ethpuuid', 'plain-id']] })
    expect(lib.localStore.userId()).toBe('plain-id')
  })

  test.each([
    ['userAddresses', 'userAddressesStore'],
    ['userTags', 'userTagsStore'],
    ['userTxs', 'userTxsStore'],
  ])('a %s key that is not JSON starts the store from {items: {}}', (key, store) => {
    const { lib } = loadBundle({ storage: [['ethpuuid', '"u1"'], [`u1.${key}`, 'notjson']] })
    expect(lib[store].getStoreState()).toEqual({ items: {} })
    expect(localStorage.getItem(`u1.${key}`)).toBe('notjson')
  })

  test('app holding text that is not JSON starts from its defaults', () => {
    const { lib } = loadBundle({ storage: [['ethpuuid', '"u1"'], ['u1.app', 'notjson']] })
    expect(lib.appStore.getState()).not.toHaveProperty('0')
    expect(lib.appStore.getState()).toEqual({
      showDialogHelp: true,
      pushChanges: true,
      lastSyncedAt: 1,
      lastSyncCall: 0,
      syncTagsAndNotes: true,
      notificationChannels: [],
    })
  })

  test('userInfo holding text that is not JSON loads', () => {
    const load = () => loadBundle({ storage: [['ethpuuid', '"u1"'], ['u1.userInfo', 'notjson']] })
    expect(load).not.toThrow()
    const state = load().lib.userInfoStore.getState()
    expect(Object.keys(state)).toEqual(['dateCreated'])
    expect(typeof state.dateCreated).toBe('number')
  })

  test('JSON of the wrong shape counts as absent', () => {
    for (const value of ['[1,2]', '{"items":"x"}']) {
      const { lib } = loadBundle({ storage: [['ethpuuid', '"u1"'], ['u1.userTags', value]] })
      expect(lib.userTagsStore.getStoreState()).toEqual({ items: {} })
    }
    const { lib } = loadBundle({ storage: [['ethpuuid', '"u1"'], ['u1.userInfo', '42']] })
    const state = lib.userInfoStore.getState()
    expect(Object.keys(state)).toEqual(['dateCreated'])
    expect(typeof state.dateCreated).toBe('number')
  })

  test('a damaged value is replaced by the next write', () => {
    const { lib } = loadBundle({ storage: [['ethpuuid', '"u1"'], ['u1.userInfo', 'notjson']] })
    lib.actions.boundUpdateUserName('Ann')
    expect(stored('u1.userInfo')).toMatchObject({ userName: 'Ann' })
    const again = loadBundle({ storage: entries() })
    expect(again.lib.userInfoStore.getState().userName).toBe('Ann')
  })

  test('switch keeps the old namespace, reset clears it, clear empties the current one', () => {
    const { lib } = loadBundle({ storage: [['ethpuuid', '"u1"']] })
    lib.actions.boundAddAddressTag('0x1', 'T')
    expect(localStorage.getItem('u1.userAddresses')).not.toBeNull()

    lib.localStore.switch('u2')
    expect(lib.localStore.userId()).toBe('u2')
    expect(localStorage.getItem('ethpuuid')).toBe('"u2"')
    expect(localStorage.getItem('u1.userAddresses')).not.toBeNull()

    lib.localStore.store('probe', 1)
    expect(localStorage.getItem('u2.probe')).toBe('1')
    lib.localStore.reset('u3')
    expect(lib.localStore.userId()).toBe('u3')
    expect(localStorage.getItem('ethpuuid')).toBe('"u3"')
    expect(localStorage.getItem('u2.probe')).toBeNull()
    expect(localStorage.getItem('u1.userAddresses')).not.toBeNull()

    lib.localStore.store('probe', 2)
    lib.localStore.clear()
    expect(localStorage.getItem('u3.probe')).toBeNull()
    expect(lib.localStore.userId()).toBe('u3')
  })

  test('reset without an id moves to a new UUID', () => {
    const { lib } = loadBundle({ storage: [['ethpuuid', '"u1"']] })
    lib.localStore.reset()
    expect(lib.localStore.userId()).toMatch(UUID_V4)
    expect(JSON.parse(localStorage.getItem('ethpuuid'))).toBe(lib.localStore.userId())
  })

  test('switch with a falsy id changes nothing', () => {
    const { lib } = loadBundle({ storage: [['ethpuuid', '"u1"']] })
    lib.localStore.switch(null)
    expect(lib.localStore.userId()).toBe('u1')
    expect(localStorage.getItem('ethpuuid')).toBe('"u1"')
  })
})

describe('Every store change is written to localStorage', () => {
  test('the app key is written only when the app state changes', async () => {
    const { lib } = loadBundle({ storage: [['ethpuuid', '"u1"']] })
    lib.actions.boundAddAddressTag('0x1', 'T')
    expect(localStorage.getItem('u1.app')).toBeNull()
    await lib.initDatabase(null)
    expect(stored('u1.app')).toEqual(lib.appStore.getState())
  })

  test('one address tag edit writes app, userAddresses and userTags in their shapes', async () => {
    const { lib } = loadBundle({ storage: [['ethpuuid', '"u1"']] })
    await lib.initDatabase(null)
    lib.actions.boundAddAddressTag('0xAbC', 'T')

    const addresses = stored('u1.userAddresses')
    expect(Object.keys(addresses)).toEqual(['items'])
    expect(addresses.items['0xabc']).toMatchObject({
      address: '0xAbC', addressTags: ['T'], dirty: 1, removed: false,
    })
    expect(stored('u1.userTags')).toEqual({
      items: { t: { tagName: 'T', dirty: 1, removed: false } },
    })
    expect(stored('u1.app')).toEqual({
      showDialogHelp: true,
      pushChanges: true,
      lastSyncedAt: 1,
      lastSyncCall: 0,
      syncTagsAndNotes: true,
      notificationChannels: [],
    })
  })

  test('a removed address is kept out of the stored userAddresses', () => {
    const { lib } = loadBundle({ storage: [['ethpuuid', '"u1"']] })
    lib.actions.boundAddAddressTag('0x1', 'T')
    lib.actions.boundRemoveAddressTag('0x1', 'T')
    expect(lib.userAddressesStore.getState().tmpRemoved['0x1']).toBeDefined()
    expect(stored('u1.userAddresses')).toEqual({ items: {} })
  })

  test('the user name is written to userInfo', () => {
    const { lib } = loadBundle({ storage: [['ethpuuid', '"u1"']] })
    lib.actions.boundUpdateUserName('n')
    expect(stored('u1.userInfo')).toMatchObject({ userName: 'n' })
    expect(typeof stored('u1.userInfo').dateCreated).toBe('number')
  })

  test('the app defaults on an empty storage', () => {
    const { lib } = loadBundle()
    expect(lib.appStore.getState()).toEqual({
      showDialogHelp: true,
      pushChanges: true,
      lastSyncedAt: 1,
      lastSyncCall: 0,
      syncTagsAndNotes: true,
      notificationChannels: [],
    })
    expect(lib.userAddressesStore.getStoreState()).toEqual({ items: {} })
    expect(lib.userTagsStore.getStoreState()).toEqual({ items: {} })
    expect(lib.userTxsStore.getStoreState()).toEqual({ items: {} })
  })

  test('a reload over the same storage shows the same items and dirty marks', () => {
    const first = loadBundle({ storage: [['ethpuuid', '"u1"']] }).lib
    first.actions.boundAddAddressTag('0xAbC', 'T')
    first.actions.boundAddTxTag('0xTx', 'X')
    const before = {
      addresses: first.userAddressesStore.getStoreState(),
      tags: first.userTagsStore.getStoreState(),
      txs: first.userTxsStore.getStoreState(),
    }

    const second = loadBundle({ storage: entries() }).lib
    expect(second).not.toBe(first)
    expect(second.userAddressesStore.getStoreState()).toEqual(before.addresses)
    expect(second.userTagsStore.getStoreState()).toEqual(before.tags)
    expect(second.userTxsStore.getStoreState()).toEqual(before.txs)
    expect(second.userAddressesStore.getAddressTags('0xabc')).toEqual(['T'])
    expect(second.userAddressesStore.getItemStatus('0xabc').isInserted).toBe(true)
  })

  test('boundResetFromStore picks up a value written behind the store', () => {
    const { lib } = loadBundle({ storage: [['ethpuuid', '"u1"']] })
    expect(lib.userTagsStore.getTags()).toEqual([])
    localStorage.setItem('u1.userTags', JSON.stringify({ items: { w: { tagName: 'W' } } }))
    expect(lib.userTagsStore.getTags()).toEqual([])
    lib.actions.boundResetFromStore()
    expect(lib.userTagsStore.getTags()).toEqual(['W'])
  })
})
