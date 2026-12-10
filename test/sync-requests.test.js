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

describe('The requests of a synchronisation: an edit while the POST is in flight', () => {
  async function inFlight (delay) {
    const delayed = () => new Promise(resolve => {
      setTimeout(() => resolve(answer({ lastSyncedAt: 6, changes: {} })), delay)
    })
    // Every GET answers {lastSyncedAt: 6, changes: {}}: the helper's default.
    const loaded = await load(syncOptions(), { storage: [['ethpuuid', '"u1"']], service: [put(), get(6), delayed] })
    loaded.lib.actions.boundAddAddressTag('0x1', 'A')
    await jest.advanceTimersByTimeAsync(500)
    await settle()
    expect(methods(loaded.requests)).toEqual(['PUT', 'GET', 'POST'])
    loaded.lib.actions.boundAddAddressTag('0x1', 'B')
    return loaded
  }

  test('the POST answers 100 ms after the edit: the edit is lost and nothing follows', async () => {
    const { lib, requests } = await inFlight(100)
    await jest.advanceTimersByTimeAsync(1000)
    await settle()
    const item = lib.userAddressesStore.getState().items['0x1']
    expect(item.addressTags).toEqual(['A'])
    expect(item).not.toHaveProperty('dirty')
    const stored = JSON.parse(localStorage.getItem('u1.userAddresses')).items['0x1']
    expect(stored.addressTags).toEqual(['A'])
    expect(stored).not.toHaveProperty('dirty')
    expect(lib.userTagsStore.getState().items.b).toMatchObject({ tagName: 'B', dirty: 1 })
    expect(requests).toHaveLength(3)
  })

  test('the POST answers 1 000 ms after the edit: one more synchronisation sends only tag B', async () => {
    const { lib, requests } = await inFlight(1000)
    for (let i = 0; i < 20; i++) {
      await jest.advanceTimersByTimeAsync(100)
      await settle()
    }
    expect(methods(requests)).toEqual(['PUT', 'GET', 'POST', 'PUT', 'GET', 'POST'])
    expect(requests[4].url).toBe('https://tags.test/sync/U1/6')
    expect(requests[5].options.body).toBe('{"userTag":{"update":[],"insert":[{"tagName":"B"}],"remove":[]}}')
    expect(lib.userAddressesStore.getAddressTags('0x1')).toEqual(['A'])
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
