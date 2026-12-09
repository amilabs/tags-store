'use strict'

const { loadBundle, syncOptions, settle } = require('./helpers/bundle')

const STORAGE = [
  ['ethpuuid', '"u1"'],
  ['u1.userTags', JSON.stringify({ items: { a: { tagName: 'A', tagUserNote: 'na' }, r: { tagName: 'R', removed: true } } })],
  ['u1.userAddresses', JSON.stringify({
    items: {
      '0x1': { address: '0x1', addressTags: ['A'], addressUserNote: 'mine', watching: ['in'], watchingChannels: ['email'], createdTime: 1, updatedTime: 2 },
      '0x2': { address: '0x2', addressTags: ['A'], removed: true },
    },
  })],
  ['u1.userTxs', JSON.stringify({
    items: {
      '0xt': { txHash: '0xT', txTags: ['A'], txUserNote: 'nt', createdTime: 3, updatedTime: 4 },
      '0xe': { txHash: '0xE', txTags: [], txUserNote: '' },
    },
  })],
  ['u1.userInfo', JSON.stringify({ userName: 'Ann', dateCreated: 1 })],
]

async function load (options = {}) {
  const loaded = loadBundle({ storage: STORAGE })
  await loaded.lib.initDatabase(null, { ...syncOptions(), ...options })
  return loaded
}

beforeEach(() => { jest.useFakeTimers({ now: 1000 }) })
afterEach(() => { jest.useRealTimers() })

describe('Export, import and difference: export', () => {
  test('the four collections, without a removed tag, a removed address or an empty transaction', async () => {
    const { lib } = await load()
    expect(lib.exportStoreToJSON()).toEqual({
      userTags: { items: [{ tagName: 'A', tagUserNote: 'na' }] },
      userAddresses: {
        items: [{
          address: '0x1', addressTags: ['A'], addressUserNote: 'mine',
          isWatchingDisabled: false, watching: ['in'], watchingChannels: ['email'], createdTime: 1, updatedTime: 2,
        }],
      },
      userInfo: { userName: 'Ann' },
      userTxs: { items: [{ txHash: '0xT', txTags: ['A'], txUserNote: 'nt', createdTime: 3, updatedTime: 4 }] },
    })
  })

  test("types ['notes'] drops the tag fields and userTags; types ['tags'] drops the notes and watch fields", async () => {
    const { lib } = await load()
    const notes = lib.exportStoreToJSON({ types: ['notes'] })
    expect(Object.keys(notes).sort()).toEqual(['userAddresses', 'userInfo', 'userTxs'])
    expect(notes.userAddresses.items).toEqual([{ address: '0x1', addressUserNote: 'mine', createdTime: 1, updatedTime: 2 }])
    expect(notes.userTxs.items).toEqual([{ txHash: '0xT', txUserNote: 'nt', createdTime: 3, updatedTime: 4 }])

    const tags = lib.exportStoreToJSON({ types: ['tags'] })
    expect(tags.userTags.items).toEqual([{ tagName: 'A', tagUserNote: 'na' }])
    expect(tags.userAddresses.items).toEqual([{ address: '0x1', addressTags: ['A'], createdTime: 1, updatedTime: 2 }])
    expect(tags.userTxs.items).toEqual([{ txHash: '0xT', txTags: ['A'], createdTime: 3, updatedTime: 4 }])
  })
})

describe('Export, import and difference: import', () => {
  test('a reset import marks created, kept and missing items and starts one synchronisation 500 ms later', async () => {
    const { lib, requests } = await load()
    lib.importStoreFromJSON({
      userTags: { items: [{ tagName: 'A' }, { tagName: 'N' }] },
      userAddresses: { items: [{ address: '0x1', addressTags: ['A', 'Unknown'] }, { address: '0xN', addressTags: ['N'] }] },
      userTxs: { items: [{ txHash: '0xU', txTags: ['N', 'Unknown'], txUserNote: 'u' }] },
    }, false)

    const tags = lib.userTagsStore.getState().items
    expect(tags.a).toMatchObject({ tagName: 'A', dirty: 2 })
    expect(tags.n).toMatchObject({ tagName: 'N', dirty: 1 })
    expect(tags.r).toMatchObject({ removed: true })

    const addresses = lib.userAddressesStore.getState().items
    expect(addresses['0x1']).toMatchObject({ addressTags: ['A'], dirty: 2 })
    expect(addresses['0xn']).toMatchObject({ addressTags: ['N'], dirty: 1 })
    expect(addresses['0x2']).toMatchObject({ removed: true })

    const txs = lib.userTxsStore.getState().items
    expect(txs['0xu']).toMatchObject({ txTags: ['N'], txUserNote: 'u', dirty: 1 })
    expect(txs['0xt']).toMatchObject({ removed: true })
    expect(txs['0xe']).toMatchObject({ removed: true })

    await jest.advanceTimersByTimeAsync(499)
    expect(requests).toEqual([])
    await jest.advanceTimersByTimeAsync(1)
    await settle()
    expect(requests.map(request => request.method)).toEqual(['PUT', 'GET', 'POST'])
    await jest.advanceTimersByTimeAsync(2000)
    expect(requests).toHaveLength(3)
  })

  test.each([
    [true, 'mine'],
    [false, 'theirs'],
  ])('a merge with isTargetPriority %s keeps the note %s', async (isTargetPriority, note) => {
    const { lib } = await load()
    lib.importStoreFromJSON({ userAddresses: { items: [{ address: '0x1', addressTags: ['A'], addressUserNote: 'theirs' }] } }, true, isTargetPriority)
    expect(lib.userAddressesStore.getAddressNote('0x1')).toBe(note)
  })

  test('a merge joins tags', async () => {
    const { lib } = await load()
    lib.importStoreFromJSON({
      userTags: { items: [{ tagName: 'B' }] },
      userAddresses: { items: [{ address: '0x1', addressTags: ['a', 'B', 'Free'] }] },
    }, true, true)
    expect(lib.userAddressesStore.getAddressTags('0x1')).toEqual(['A', 'B', 'Free'])
    expect(lib.userAddressesStore.getState().items['0x1'].dirty).toBe(2)
    expect(lib.userTagsStore.getTags()).toEqual(['A', 'B'])
  })

  test('a descriptor that rejects a field drops the item on import and on merge', async () => {
    const { lib } = await load({ descriptors: { userAddresses: { addressUserNote: value => value !== 'bad' } } })
    lib.importStoreFromJSON({
      userTags: { items: [{ tagName: 'A' }] },
      userAddresses: { items: [{ address: '0xGood', addressTags: ['A'] }, { address: '0xBad', addressTags: ['A'], addressUserNote: 'bad' }] },
    }, false)
    expect(Object.keys(lib.userAddressesStore.getState().items).sort()).toEqual(['0x1', '0x2', '0xgood'])

    lib.importStoreFromJSON({
      userAddresses: { items: [{ address: '0xMerged', addressTags: ['A'] }, { address: '0xBad2', addressTags: ['A'], addressUserNote: 'bad' }] },
    }, true)
    const keys = Object.keys(lib.userAddressesStore.getState().items)
    expect(keys).toContain('0xmerged')
    expect(keys).not.toContain('0xbad2')
  })

  test('with a descriptor set, a merge drops an address tag absent from userTags', async () => {
    const { lib } = await load({ descriptors: { userAddresses: { address: () => true } } })
    lib.importStoreFromJSON({ userAddresses: { items: [{ address: '0x1', addressTags: ['A', 'Zed'] }] } }, true, true)
    expect(lib.userAddressesStore.getAddressTags('0x1')).toEqual(['A'])
  })
})

describe('Export, import and difference: difference', () => {
  test('differenceStore of an export with itself is null', async () => {
    const { lib } = await load()
    const x = lib.exportStoreToJSON()
    expect(lib.differenceStore(x, x)).toBeNull()
  })

  test('a new transaction note, a new address note, a new address tag and a new transaction tag', async () => {
    const { lib } = await load()
    const target = {
      userAddresses: { items: [{ address: '0x1', addressTags: ['A'], addressUserNote: '' }] },
      userTxs: { items: [{ txHash: '0xT', txTags: ['A'], txUserNote: '' }] },
    }
    const value = {
      userAddresses: { items: [{ address: '0x1', addressTags: ['A', 'B'], addressUserNote: '' }, { address: '0x3', addressTags: [], addressUserNote: 'n' }] },
      userTxs: { items: [{ txHash: '0xT', txTags: ['A', 'C'], txUserNote: '' }, { txHash: '0xU', txTags: [], txUserNote: 'm' }] },
    }
    expect(lib.differenceStore(target, value)).toEqual({ txNotes: 1, addressNotes: 1, tags: 2 })
  })
})
