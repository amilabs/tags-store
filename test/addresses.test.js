'use strict'

const { loadBundle, syncOptions } = require('./helpers/bundle')

// An address that came from the service: no dirty mark, not removed.
function withSynced (items) {
  return {
    storage: [
      ['ethpuuid', '"u1"'],
      ['u1.userAddresses', JSON.stringify({ items })],
      ['u1.userTags', JSON.stringify({ items: { t: { tagName: 'T' } } })],
    ],
  }
}

const SYNCED = { '0x1': { address: '0x1', addressTags: ['T'], addressUserNote: '' } }

describe('Local edits and their dirty marks: addresses', () => {
  test('adding a tag keys the address in lower case, marks it dirty: 1 and adds the tag', () => {
    const { lib } = loadBundle()
    lib.actions.boundAddAddressTag('0xAbC', 'MyTag')
    const item = lib.userAddressesStore.getState().items['0xabc']
    expect(item).toMatchObject({ address: '0xAbC', addressTags: ['MyTag'], dirty: 1, removed: false })
    expect(lib.userTagsStore.getState().items.mytag).toMatchObject({ tagName: 'MyTag', dirty: 1, removed: false })
  })

  test('the same tag in another letter case is not added twice', () => {
    const { lib } = loadBundle()
    lib.actions.boundAddAddressTag('0x1', 'Tag')
    lib.actions.boundAddAddressTag('0x1', 'TAG')
    expect(lib.userAddressesStore.getState().items['0x1'].addressTags).toEqual(['Tag'])
    expect(Object.keys(lib.userTagsStore.getState().items)).toEqual(['tag'])
  })

  test('removing the last tag of an unsynced address drops it into tmpRemoved', () => {
    const { lib } = loadBundle()
    lib.actions.boundAddAddressTag('0xAbC', 'T')
    lib.actions.boundRemoveAddressTag('0xAbC', 'T')
    const state = lib.userAddressesStore.getState()
    expect(state.items).not.toHaveProperty('0xabc')
    expect(state.tmpRemoved['0xabc']).toMatchObject({ address: '0xAbC', addressTags: [], removed: true })
    expect(lib.userAddressesStore.getItems()).toEqual([state.tmpRemoved['0xabc']])
    expect(lib.userTagsStore.getState().items.t).toMatchObject({ tagName: 'T', dirty: 1 })
  })

  test('removing the last tag of a synced address keeps it in items as removed', () => {
    const { lib } = loadBundle(withSynced(SYNCED))
    lib.actions.boundRemoveAddressTag('0x1', 'T')
    const state = lib.userAddressesStore.getState()
    expect(state.items['0x1']).toMatchObject({ addressTags: [], removed: true })
    expect(state.items['0x1'].dirty).toBeUndefined()
    expect(state.tmpRemoved['0x1']).toMatchObject({ removed: true })
    expect(lib.userTagsStore.getState().items.t).toEqual({ tagName: 'T' })
  })

  test('a note on a synced address marks it dirty: 2', () => {
    const { lib } = loadBundle(withSynced(SYNCED))
    lib.actions.boundReplaceAddressTagsAndNote('0x1', { tags: ['T'], note: 'n' })
    expect(lib.userAddressesStore.getState().items['0x1']).toMatchObject({ addressUserNote: 'n', dirty: 2 })
    expect(lib.userAddressesStore.getItemStatus('0x1').isUpdated).toBe(true)
  })

  test('an existing mark is kept by a later edit', () => {
    const { lib } = loadBundle()
    lib.actions.boundAddAddressTag('0x1', 'T')
    lib.actions.boundReplaceAddressTagsAndNote('0x1', { tags: ['T'], note: 'n' })
    expect(lib.userAddressesStore.getState().items['0x1'].dirty).toBe(1)
  })

  test('an edit that changes nothing leaves the state object as it is', () => {
    const { lib } = loadBundle(withSynced(SYNCED))
    const before = lib.userAddressesStore.getState()
    lib.actions.boundReplaceAddressTagsAndNote('0x1', { tags: ['T'], note: '' })
    expect(lib.userAddressesStore.getState()).toBe(before)
    lib.actions.boundRemoveAddressTag('0x1', 'Absent')
    expect(lib.userAddressesStore.getState()).toBe(before)
  })

  test('the replace action de-duplicates tags case-insensitively', () => {
    const { lib } = loadBundle()
    lib.actions.boundReplaceAddressTagsAndNote('0x1', { tags: ['A', 'a', 'B'], note: '' })
    expect(lib.userAddressesStore.getState().items['0x1'].addressTags).toEqual(['A', 'B'])
  })

  test('replacing with no tags and no note empties the address', () => {
    const { lib } = loadBundle(withSynced(SYNCED))
    lib.actions.boundAddAddressTag('0x2', 'T')
    lib.actions.boundReplaceAddressTagsAndNote('0x1', { tags: [], note: '' })
    lib.actions.boundReplaceAddressTagsAndNote('0x2', { tags: [], note: '' })
    const state = lib.userAddressesStore.getState()
    expect(state.items['0x1']).toMatchObject({ removed: true })
    expect(state.items).not.toHaveProperty('0x2')
    expect(state.tmpRemoved['0x2']).toMatchObject({ removed: true })
  })

  test('watching disabled when watching or watchingChannels is empty', () => {
    const { lib } = loadBundle()
    lib.actions.boundReplaceAddressWatch('0x1', { watching: [], watchingChannels: ['email'] })
    lib.actions.boundReplaceAddressWatch('0x2', { watching: ['in'], watchingChannels: [] })
    lib.actions.boundReplaceAddressWatch('0x3', { watching: ['in'], watchingChannels: ['email'] })
    expect(lib.userAddressesStore.getAddressWatch('0x1').isWatchingDisabled).toBe(true)
    expect(lib.userAddressesStore.getAddressWatch('0x2')).toEqual({
      isWatchingDisabled: true, watching: ['in'], watchingChannels: [],
    })
    expect(lib.userAddressesStore.getAddressWatch('0x3').isWatchingDisabled).toBe(false)
  })

  test('validateValue disables watching when watchingChannels is empty', () => {
    const { lib } = loadBundle()
    lib.actions.boundReplaceAddressWatch('0x1', { watching: ['in'], watchingChannels: [] })
    const [exported] = lib.exportStoreToJSON().userAddresses.items
    expect(exported).toMatchObject({ address: '0x1', isWatchingDisabled: true, watching: ['in'], watchingChannels: [] })
  })

  test('an address watched with no channel is sent disabled', async () => {
    jest.useFakeTimers({ now: 1000 })
    try {
      const { lib, requests } = loadBundle()
      await lib.initDatabase(null, syncOptions())
      lib.actions.boundReplaceAddressWatch('0x5', { isWatchingDisabled: false, watching: ['in'], watchingChannels: [] })
      await lib.syncChangesQueue()
      const post = requests.find(request => request.method === 'POST')
      expect(JSON.parse(post.options.body).userAddress.insert[0].isWatchingDisabled).toBe(true)
    } finally {
      jest.useRealTimers()
    }
  })

  test('isWatching needs both lists, watching enabled and notification channels', () => {
    const { lib } = loadBundle()
    lib.actions.boundReplaceAddressWatch('0x1', { watching: ['in'], watchingChannels: ['email'] })
    lib.actions.boundReplaceAddressWatch('0x2', { watching: ['in'], watchingChannels: [] })
    lib.actions.boundReplaceAddressWatch('0x3', { isWatchingDisabled: true, watching: ['in'], watchingChannels: ['email'] })
    expect(lib.userAddressesStore.getItemStatus('0x1').isWatching).toBe(false)

    lib.actions.boundUpdateNotificationChannels(['email'])
    expect(lib.userAddressesStore.getItemStatus('0x1').isWatching).toBe(true)
    expect(lib.userAddressesStore.getItemStatus('0x2').isWatching).toBe(false)
    expect(lib.userAddressesStore.getItemStatus('0x3').isWatching).toBe(false)

    lib.actions.boundRemoveAddress('0x1')
    expect(lib.userAddressesStore.getItemStatus('0x1').isWatching).toBe(false)
  })

  test('boundRemoveAddress drops an unsynced address and marks a synced one removed', () => {
    const { lib } = loadBundle(withSynced(SYNCED))
    lib.actions.boundAddAddressTag('0x2', 'T')
    lib.actions.boundRemoveAddress('0x2')
    lib.actions.boundRemoveAddress('0x1')
    const state = lib.userAddressesStore.getState()
    expect(state.items).not.toHaveProperty('0x2')
    expect(state.tmpRemoved['0x2']).toMatchObject({ removed: true, dirty: 1 })
    expect(state.items['0x1']).toMatchObject({ addressTags: ['T'], removed: true })
    expect(state.tmpRemoved['0x1']).toMatchObject({ removed: true })
  })
})
