'use strict'

const { bundlePath, loadBundle, answer, syncOptions, settle } = require('./helpers/bundle')

const OPTIONS = { mode: 'cors', cache: 'no-cache', credentials: 'same-origin', redirect: 'follow', referrer: 'no-referrer' }
const put = (body = { idUser: 'U1', notificationChannels: [] }) => () => Promise.resolve(answer(body))
const get = (lastSyncedAt, changes = {}) => () => Promise.resolve(answer({ lastSyncedAt, changes }))

async function load (options = syncOptions(), bundle = {}) {
  const loaded = loadBundle(bundle)
  await loaded.lib.initDatabase(null, options)
  return loaded
}

const methods = requests => requests.map(request => request.method)

beforeEach(() => { jest.useFakeTimers({ now: 1000 }) })
afterEach(() => { jest.useRealTimers() })

describe('The requests of a synchronisation', () => {
  test('the PUT, GET and POST URLs and options, with no headers', async () => {
    const { lib, requests } = await load()
    lib.actions.boundAddAddressTag('0x1', 'A')
    await lib.syncChangesQueue()
    const id = lib.localStore.userId()
    expect(requests.map(({ method, url }) => [method, url])).toEqual([
      ['PUT', `https://tags.test/user/${id}`],
      ['GET', 'https://tags.test/sync/U1/1'],
      ['POST', 'https://tags.test/sync/U1/6'],
    ])
    expect(requests[0].options).toEqual({ ...OPTIONS, method: 'PUT' })
    expect(requests[1].options).toEqual({ ...OPTIONS, method: 'GET' })
    expect(requests[2].options).toEqual({ ...OPTIONS, method: 'POST', body: expect.any(String) })
    for (const request of requests) {
      expect(request.options).not.toHaveProperty('headers')
    }
  })

  test('the POST body for one new address tag', async () => {
    const { lib, requests } = await load()
    lib.actions.boundAddAddressTag('0xAbC', 'MyTag')
    await lib.syncChangesQueue()
    expect(requests[2].options.body).toBe(
      '{"userTag":{"update":[],"insert":[{"tagName":"MyTag"}],"remove":[]},' +
      '"userAddress":{"update":[],"insert":[{"address":"0xAbC","addressTags":["MyTag"],"addressUserNote":"",' +
      '"isWatchingDisabled":true,"watching":[],"watchingChannels":[],"clientCreatedTime":1000,"clientUpdatedTime":1000}],"remove":[]}}'
    )
  })

  test("the POST uses the GET's lastSyncedAt", async () => {
    const { lib, requests } = await load(syncOptions(), { service: [put(), get(42)] })
    lib.actions.boundAddAddressTag('0x1', 'A')
    await lib.syncChangesQueue()
    expect(requests[2].url).toBe('https://tags.test/sync/U1/42')
  })

  test.each([
    ['without accessTagsNotes', () => { const { accessTagsNotes, ...rest } = syncOptions(); return rest }, null],
    ['with accessTagsNotes false', () => syncOptions({ accessTagsNotes: false }), null],
    ['after boundToggleSyncTagsAndNotes(false)', () => syncOptions(), lib => lib.actions.boundToggleSyncTagsAndNotes(false)],
  ])('%s: PUT and GET only', async (name, options, before) => {
    const { lib, requests } = await load(options())
    if (before) before(lib)
    lib.actions.boundAddAddressTag('0x1', 'A')
    await lib.syncChangesQueue()
    expect(methods(requests)).toEqual(['PUT', 'GET'])
  })

  test('no local change: no POST', async () => {
    const { lib, requests } = await load()
    await lib.syncChangesQueue()
    expect(methods(requests)).toEqual(['PUT', 'GET'])
  })

  test("the user's notificationChannels replace the app's", async () => {
    const { lib } = await load(syncOptions(), { service: [put({ idUser: 'U1', notificationChannels: ['email', 'tg'] })] })
    lib.actions.boundUpdateNotificationChannels(['old'])
    await lib.syncChangesQueue()
    expect(lib.appStore.getNotificationChannels()).toEqual(['email', 'tg'])
  })

  test('a GET lastSyncedAt of 0 is stored as 1', async () => {
    const { lib } = await load(syncOptions(), { service: [put(), get(0)] })
    await lib.syncChangesQueue()
    expect(lib.appStore.getState().lastSyncedAt).toBe(1)
    expect(JSON.parse(localStorage.getItem(`${lib.localStore.userId()}.app`)).lastSyncedAt).toBe(1)
  })

  test('a GET lastSyncedAt below the local one: the same POST inserts every synced item', async () => {
    const { lib, requests } = await load(syncOptions(), {
      storage: [
        ['ethpuuid', '"u1"'],
        ['u1.app', JSON.stringify({ lastSyncedAt: 10 })],
        ['u1.userAddresses', JSON.stringify({ items: { '0x1': { address: '0x1', addressTags: ['T'], addressUserNote: '' } } })],
        ['u1.userTags', JSON.stringify({ items: { t: { tagName: 'T' } } })],
      ],
      service: [put(), get(5)],
    })
    await lib.syncChangesQueue()
    expect(requests[1].url).toBe('https://tags.test/sync/U1/10')
    expect(requests[2].url).toBe('https://tags.test/sync/U1/5')
    const body = JSON.parse(requests[2].options.body)
    expect(body.userTag).toEqual({ update: [], insert: [{ tagName: 'T' }], remove: [] })
    expect(body.userAddress.insert).toEqual([expect.objectContaining({ address: '0x1', addressTags: ['T'] })])
    expect(body.userAddress.update).toEqual([])
  })

  test("after a successful POST the sent items carry no mark and lastSyncedAt is the answer's", async () => {
    const { lib } = await load(syncOptions(), { service: [put(), get(6), get(9)] })
    lib.actions.boundAddAddressTag('0x1', 'A')
    await lib.syncChangesQueue()
    expect(lib.userAddressesStore.getState().items['0x1']).not.toHaveProperty('dirty')
    expect(lib.userAddressesStore.getAddressTags('0x1')).toEqual(['A'])
    expect(lib.userTagsStore.getState().items.a).not.toHaveProperty('dirty')
    expect(lib.appStore.getLastSyncedAt()).toBe(9)
  })
})

describe('The requests of a synchronisation: a sent item the answer cannot confirm', () => {
  // The tag is stored under "X" while its key from tagName is "x", so the
  // confirmation finds no item for it and its mark stays. The POST already
  // carried it, so no further synchronisation is scheduled for it.
  test('a stored tag whose key differs from its name does not start a request loop', async () => {
    const tag = { tagName: 'X', dirty: 1, removed: false }
    const { lib, requests } = await load(syncOptions(), {
      storage: [['ethpuuid', '"u1"'], ['u1.userTags', JSON.stringify({ items: { X: tag } })]],
    })
    await lib.syncChangesQueue()
    expect(methods(requests)).toEqual(['PUT', 'GET', 'POST'])
    expect(JSON.parse(requests[2].options.body).userTag.insert).toEqual([{ tagName: 'X' }])

    for (let i = 0; i < 20; i++) {
      await jest.advanceTimersByTimeAsync(100)
      await settle()
    }
    expect(methods(requests)).toEqual(['PUT', 'GET', 'POST'])

    // It is sent again by the next synchronisation.
    await lib.syncChangesQueue()
    expect(methods(requests)).toEqual(['PUT', 'GET', 'POST', 'PUT', 'GET', 'POST'])
    expect(JSON.parse(requests[5].options.body).userTag.insert).toEqual([{ tagName: 'X' }])
  })

  test('with such a tag present, an edit made while the POST is in flight gets exactly one more synchronisation', async () => {
    const tag = { tagName: 'X', dirty: 1, removed: false }
    const delayed = () => new Promise(resolve => {
      setTimeout(() => resolve(answer({ lastSyncedAt: 6, changes: {} })), 100)
    })
    const { lib, requests } = await load(syncOptions(), {
      storage: [['ethpuuid', '"u1"'], ['u1.userTags', JSON.stringify({ items: { X: tag } })]],
      service: [put(), get(6), delayed],
    })
    lib.syncChangesQueue()
    await settle()
    expect(methods(requests)).toEqual(['PUT', 'GET', 'POST'])
    lib.actions.boundAddAddressTag('0x1', 'B')

    for (let i = 0; i < 20; i++) {
      await jest.advanceTimersByTimeAsync(100)
      await settle()
    }
    expect(methods(requests)).toEqual(['PUT', 'GET', 'POST', 'PUT', 'GET', 'POST'])
    const body = JSON.parse(requests[5].options.body)
    expect(body.userTag.insert).toEqual(expect.arrayContaining([{ tagName: 'B' }]))
    expect(body.userAddress.insert).toEqual([expect.objectContaining({ address: '0x1', addressTags: ['B'] })])
  })
})

describe('The requests of a synchronisation: an edit while the POST is in flight', () => {
  // The first POST answers `delay` ms after it is sent; every other request
  // gets the helper's default answer. `before` makes the change the first
  // POST carries, `during` the edit made while it is in flight.
  async function inFlight (delay, { storage = [], before, during }) {
    const delayed = () => new Promise(resolve => {
      setTimeout(() => resolve(answer({ lastSyncedAt: 6, changes: {} })), delay)
    })
    const loaded = await load(syncOptions(), { storage: [['ethpuuid', '"u1"'], ...storage], service: [put(), get(6), delayed] })
    before(loaded.lib)
    await jest.advanceTimersByTimeAsync(500)
    await settle()
    expect(methods(loaded.requests)).toEqual(['PUT', 'GET', 'POST'])
    during(loaded.lib)
    return loaded
  }

  async function steps (count = 20) {
    for (let i = 0; i < count; i++) {
      await jest.advanceTimersByTimeAsync(100)
      await settle()
    }
  }

  async function toAnswer () {
    await jest.advanceTimersByTimeAsync(100)
    await settle()
  }

  const lastBody = requests => JSON.parse(requests[requests.length - 1].options.body)
  const tagB = {
    before: lib => lib.actions.boundAddAddressTag('0x1', 'A'),
    during: lib => lib.actions.boundAddAddressTag('0x1', 'B'),
  }
  const synced = (address, tags) => ['u1.userAddresses', JSON.stringify({ items: { [address]: { address, addressTags: tags } } })]

  function expectTagBSent (lib, requests) {
    expect(methods(requests)).toEqual(['PUT', 'GET', 'POST', 'PUT', 'GET', 'POST'])
    const body = lastBody(requests)
    expect(body.userTag.insert).toEqual([{ tagName: 'B' }])
    expect(body.userAddress.update).toEqual([expect.objectContaining({ address: '0x1', addressTags: ['A', 'B'] })])
    expect(body.userAddress.update).toHaveLength(1)
  }

  test('the POST answers 100 ms after the edit: the edit is kept and a second synchronisation sends it', async () => {
    const { lib, requests } = await inFlight(100, tagB)
    await toAnswer()
    const item = lib.userAddressesStore.getState().items['0x1']
    expect(item).toMatchObject({ addressTags: ['A', 'B'], dirty: 2 })
    const stored = JSON.parse(localStorage.getItem('u1.userAddresses')).items['0x1']
    expect(stored).toMatchObject({ addressTags: ['A', 'B'], dirty: 2 })
    expect(lib.userTagsStore.getState().items.b).toMatchObject({ tagName: 'B', dirty: 1 })

    await steps()
    expectTagBSent(lib, requests)
    expect(lib.userAddressesStore.getState().items['0x1']).not.toHaveProperty('dirty')
    expect(lib.userTagsStore.getState().items.b).not.toHaveProperty('dirty')
  })

  test('the POST answers 1 000 ms after the edit: one more synchronisation sends tag B and the edited address', async () => {
    const { lib, requests } = await inFlight(1000, tagB)
    await steps()
    expectTagBSent(lib, requests)
    expect(requests[4].url).toBe('https://tags.test/sync/U1/6')
    expect(lib.userAddressesStore.getAddressTags('0x1')).toEqual(['A', 'B'])
  })

  test('a removal undone while the POST is in flight', async () => {
    const { lib, requests } = await inFlight(100, {
      storage: [synced('0x2', ['S'])],
      before: lib => lib.actions.boundRemoveAddress('0x2'),
      during: lib => lib.actions.boundAddAddressTag('0x2', 'C'),
    })
    expect(lastBody(requests).userAddress.remove).toEqual([{ address: '0x2' }])
    await toAnswer()
    expect(lib.userAddressesStore.getState().items['0x2']).toMatchObject({ addressTags: ['S', 'C'], dirty: 1 })

    await steps()
    expect(methods(requests)).toEqual(['PUT', 'GET', 'POST', 'PUT', 'GET', 'POST'])
    expect(lastBody(requests).userAddress.insert).toEqual([expect.objectContaining({ address: '0x2', addressTags: ['S', 'C'] })])
  })

  test('an unsynced address removed while its insert is in flight', async () => {
    const { lib, requests } = await inFlight(100, {
      before: lib => lib.actions.boundAddAddressTag('0x3', 'D'),
      during: lib => lib.actions.boundRemoveAddress('0x3'),
    })
    await toAnswer()
    expect(lib.userAddressesStore.getState().items['0x3']).toMatchObject({ removed: true })

    await steps()
    expect(methods(requests)).toEqual(['PUT', 'GET', 'POST', 'PUT', 'GET', 'POST'])
    expect(lastBody(requests).userAddress.remove).toEqual([{ address: '0x3' }])
    expect(lib.userAddressesStore.getState().items).not.toHaveProperty('0x3')
    expect(lib.userAddressesStore.getItems()).toEqual([expect.objectContaining({ address: '0x3', removed: true })])
  })

  test('a transaction note edited while its insert is in flight', async () => {
    const { lib, requests } = await inFlight(100, {
      before: lib => lib.actions.boundAddTxTag('0xT1', 'X'),
      during: lib => lib.actions.boundReplaceTxNote('0xT1', 'n'),
    })
    await toAnswer()
    expect(lib.userTxsStore.getState().items['0xt1']).toMatchObject({ txUserNote: 'n', dirty: 2 })

    await steps()
    expect(methods(requests)).toEqual(['PUT', 'GET', 'POST', 'PUT', 'GET', 'POST'])
    expect(lastBody(requests).userTx.update).toEqual([expect.objectContaining({ txHash: '0xT1', txUserNote: 'n' })])
    const item = lib.userTxsStore.getState().items['0xt1']
    expect(item).not.toHaveProperty('dirty')
    expect(item.txUserNote).toBe('n')
  })

  test('a synced address emptied while its update is in flight', async () => {
    const { lib, requests } = await inFlight(100, {
      storage: [synced('0x6', ['S'])],
      before: lib => lib.actions.boundAddAddressTag('0x6', 'U'),
      during: lib => lib.actions.boundRemoveAddress('0x6'),
    })
    expect(lastBody(requests).userAddress.update).toEqual([expect.objectContaining({ address: '0x6', addressTags: ['S', 'U'] })])
    await toAnswer()
    expect(lib.userAddressesStore.getState().items['0x6']).toMatchObject({ removed: true })

    await steps()
    expect(methods(requests)).toEqual(['PUT', 'GET', 'POST', 'PUT', 'GET', 'POST'])
    expect(lastBody(requests).userAddress.remove).toEqual([{ address: '0x6' }])
  })

  test('a clear while an insert is in flight', async () => {
    const { lib, requests } = await inFlight(100, {
      before: lib => lib.actions.boundAddAddressTag('0x8', 'W'),
      during: lib => lib.actions.boundClearDatabase(),
    })
    await toAnswer()
    expect(lib.userAddressesStore.getState().items).toEqual({})
    expect(lib.userTagsStore.getState().items).toEqual({})

    await steps()
    expect(methods(requests)).toEqual(['PUT', 'GET', 'POST'])
  })

  test('an import replacing the stores while a removal is in flight', async () => {
    const { lib, requests } = await inFlight(100, {
      storage: [synced('0x2', ['S']), ['u1.userTags', JSON.stringify({ items: {} })]],
      before: lib => lib.actions.boundRemoveAddress('0x2'),
      during: lib => lib.importStoreFromJSON({ userAddresses: { items: [] } }, false),
    })
    expect(lastBody(requests).userAddress.remove).toEqual([{ address: '0x2' }])
    expect(lib.userAddressesStore.getState().items['0x2']).toMatchObject({ removed: true })
    await toAnswer()
    expect(lib.userAddressesStore.getState().items).not.toHaveProperty('0x2')

    await steps()
    expect(methods(requests)).toEqual(['PUT', 'GET', 'POST'])
  })
})

describe("Applying the service's changes", () => {
  test('created/updated/deleted and insert/update/remove, bare-string and object deletions', async () => {
    const storage = [
      ['ethpuuid', '"u1"'],
      ['u1.userAddresses', JSON.stringify({ items: { '0xd': { address: '0xD', addressTags: ['T'] }, '0xe': { address: '0xE', addressTags: ['T'] } } })],
      ['u1.userTags', JSON.stringify({ items: { old: { tagName: 'Old' }, gone: { tagName: 'Gone' }, t: { tagName: 'T' } } })],
      ['u1.userTxs', JSON.stringify({ items: { '0xt': { txHash: '0xT', txTags: ['T'] } } })],
    ]
    const first = {
      userTag: { created: [{ tagName: 'New' }], updated: [{ tagName: 'T', tagUserNote: 'n' }], deleted: ['old'] },
      userAddress: { created: [{ address: '0xC', addressTags: ['New'] }], updated: [{ address: '0xE', addressTags: ['T2'] }], deleted: [{ address: '0xd' }] },
      userTx: { created: [{ txHash: '0xN', txTags: ['New'] }], deleted: ['0xt'] },
    }
    const second = {
      userTag: { insert: [{ tagName: 'Ins' }], update: [{ tagName: 'New', tagUserNote: 'u' }], remove: [{ tagName: 'Gone' }] },
      userAddress: { insert: [{ address: '0xI', addressTags: ['Ins'] }], update: [{ address: '0xC', addressTags: ['X'] }], remove: ['0xe'] },
      userTx: { insert: [{ txHash: '0xJ', txTags: ['Ins'] }], update: [{ txHash: '0xN', txTags: ['Y'] }], remove: [{ txHash: '0xn' }] },
    }
    const { lib } = await load(syncOptions(), { storage, service: [put(), get(6, first), put(), get(7, second)] })
    await lib.syncChangesQueue()
    expect(Object.keys(lib.userTagsStore.getState().items).sort()).toEqual(['gone', 'new', 't'])
    expect(lib.userTagsStore.getTag('t')).toEqual({ tagName: 'T', tagUserNote: 'n' })
    expect(Object.keys(lib.userAddressesStore.getState().items).sort()).toEqual(['0xc', '0xe'])
    expect(lib.userAddressesStore.getAddressTags('0xe')).toEqual(['T2'])
    expect(Object.keys(lib.userTxsStore.getState().items)).toEqual(['0xn'])

    await lib.syncChangesQueue()
    expect(Object.keys(lib.userTagsStore.getState().items).sort()).toEqual(['ins', 'new', 't'])
    expect(lib.userTagsStore.getTag('new')).toEqual({ tagName: 'New', tagUserNote: 'u' })
    expect(Object.keys(lib.userAddressesStore.getState().items).sort()).toEqual(['0xc', '0xi'])
    expect(lib.userAddressesStore.getAddressTags('0xc')).toEqual(['X'])
    expect(Object.keys(lib.userTxsStore.getState().items).sort()).toEqual(['0xj', '0xn'])
    expect(lib.userTxsStore.getTxTags('0xn')).toEqual(['Y'])
  })

  test('clientCreatedTime and clientUpdatedTime win over createdTime and updatedTime', async () => {
    const changes = {
      userAddress: {
        created: [
          { address: '0xA', addressTags: ['T'], createdTime: 1, updatedTime: 2, clientCreatedTime: 11, clientUpdatedTime: 12 },
          { address: '0xB', addressTags: ['T'], createdTime: 3, updatedTime: 4 },
        ],
      },
      userTx: {
        updated: [
          { txHash: '0xT', txTags: ['T'], createdTime: 5, updatedTime: 6, clientCreatedTime: 15, clientUpdatedTime: 16 },
          { txHash: '0xU', txTags: ['T'], createdTime: 7, updatedTime: 8 },
        ],
      },
    }
    const { lib } = await load(syncOptions(), { service: [put(), get(6, changes)] })
    await lib.syncChangesQueue()
    const addresses = lib.userAddressesStore.getState().items
    const txs = lib.userTxsStore.getState().items
    expect(addresses['0xa']).toMatchObject({ createdTime: 11, updatedTime: 12 })
    expect(addresses['0xb']).toMatchObject({ createdTime: 3, updatedTime: 4 })
    expect(txs['0xt']).toMatchObject({ createdTime: 15, updatedTime: 16 })
    expect(txs['0xu']).toMatchObject({ createdTime: 7, updatedTime: 8 })
  })
})

describe('The requests of a synchronisation: the fetch used', () => {
  test('with no fetch on the page before load, the bundle installs one', () => {
    jest.resetModules()
    delete window.fetch
    delete globalThis.fetch
    expect(typeof window.fetch).toBe('undefined')
    require(bundlePath)
    expect(typeof window.fetch).toBe('function')
  })
})
