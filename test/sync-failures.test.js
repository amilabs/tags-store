'use strict'

const { loadBundle, answer, syncOptions } = require('./helpers/bundle')

const ok = body => () => Promise.resolve(answer(body))
const status = (code, body = {}) => () => Promise.resolve(answer(body, code))
const put = (body = { idUser: 'U1', notificationChannels: [] }) => ok(body)
const get = (lastSyncedAt = 6, changes = {}) => ok({ lastSyncedAt, changes })

async function load (service, storage) {
  const loaded = loadBundle({ service, storage })
  await loaded.lib.initDatabase(null, syncOptions())
  return loaded
}

// Runs one synchronisation; returns how its promise ended.
function run (lib) {
  return lib.syncChangesQueue().then(
    value => ({ resolved: value }),
    error => ({ rejected: error }),
  )
}

const methods = requests => requests.map(request => request.method)
const body = request => JSON.parse(request.options.body)
const remoteError = [[null, true], [new Error('Remote sync error'), false]]

beforeEach(() => { jest.useFakeTimers({ now: 1000 }) })
afterEach(() => { jest.useRealTimers() })

describe('Failures of a synchronisation: the user call and the GET', () => {
  test('PUT 500: no GET, Remote sync error, rejects undefined, the mark kept', async () => {
    const { lib, requests, syncEvents } = await load([status(500)])
    lib.actions.boundAddAddressTag('0x1', 'A')
    expect(await run(lib)).toEqual({ rejected: undefined })
    expect(methods(requests)).toEqual(['PUT'])
    expect(syncEvents).toEqual(remoteError)
    expect(lib.appStore.getLastSyncCall()).toBe(1000)
    expect(lib.userAddressesStore.getState().items['0x1'].dirty).toBe(1)
  })

  test('PUT rejecting a TypeError: onSync gets that error and the promise rejects with it', async () => {
    const error = new TypeError('Failed to fetch')
    const { lib, requests, syncEvents } = await load([() => Promise.reject(error)])
    expect(await run(lib)).toEqual({ rejected: error })
    expect(methods(requests)).toEqual(['PUT'])
    expect(syncEvents).toEqual([[null, true], [error, false]])
    expect(syncEvents[1][0]).toBe(error)
    expect(lib.appStore.getLastSyncCall()).toBe(1000)
  })

  test("PUT ok, then GET 500: the user's channels stay replaced", async () => {
    const { lib, requests, syncEvents } = await load([put({ idUser: 'U1', notificationChannels: ['email'] }), status(500)])
    lib.actions.boundAddAddressTag('0x1', 'A')
    expect(await run(lib)).toEqual({ rejected: undefined })
    expect(methods(requests)).toEqual(['PUT', 'GET'])
    expect(syncEvents).toEqual(remoteError)
    expect(lib.appStore.getNotificationChannels()).toEqual(['email'])
    expect(lib.appStore.getLastSyncCall()).toBe(1000)
    expect(lib.userAddressesStore.getState().items['0x1'].dirty).toBe(1)
  })

  test.each([
    ['without lastSyncedAt', { changes: {} }],
    ['of null', null],
  ])('a GET answer %s fails before any POST', async (name, getBody) => {
    const { lib, requests, syncEvents } = await load([put(), ok(getBody)])
    lib.actions.boundAddAddressTag('0x1', 'A')
    expect(await run(lib)).toEqual({ rejected: undefined })
    expect(methods(requests)).toEqual(['PUT', 'GET'])
    expect(syncEvents).toEqual(remoteError)
    expect(lib.appStore.getLastSyncCall()).toBe(1000)
    expect(lib.appStore.getLastSyncedAt()).toBe(1)
    expect(lib.userAddressesStore.getState().items['0x1'].dirty).toBe(1)
  })
})

describe('Failures of a synchronisation: the POST', () => {
  test("POST 500 after an empty GET: marks kept, the GET's lastSyncedAt, the next POST sends the item again", async () => {
    // The second synchronisation's GET answers 7 as well, so it does not take
    // the branch that marks every item dirty (a lower lastSyncedAt).
    const { lib, requests, syncEvents } = await load([put(), get(7), status(500), put(), get(7)])
    lib.actions.boundAddAddressTag('0x1', 'A')
    expect(await run(lib)).toEqual({ rejected: undefined })
    expect(methods(requests)).toEqual(['PUT', 'GET', 'POST'])
    expect(syncEvents).toEqual(remoteError)
    expect(lib.appStore.getLastSyncCall()).toBe(1000)
    expect(lib.appStore.getLastSyncedAt()).toBe(7)
    expect(lib.userAddressesStore.getState().items['0x1'].dirty).toBe(1)
    expect(lib.userTagsStore.getState().items.a.dirty).toBe(1)

    expect(await run(lib)).toEqual({ resolved: undefined })
    expect(methods(requests)).toEqual(['PUT', 'GET', 'POST', 'PUT', 'GET', 'POST'])
    expect(body(requests[5]).userAddress.insert).toEqual([expect.objectContaining({ address: '0x1', addressTags: ['A'] })])
    expect(body(requests[5]).userAddress.insert).toEqual(body(requests[2]).userAddress.insert)
  })

  test("the service's change wins over a local edit, then the POST fails", async () => {
    const changes = { userAddress: { updated: [{ address: '0x1', addressTags: ['Server'] }] } }
    const { lib, requests, syncEvents } = await load([put(), get(100, changes), status(500)])
    lib.actions.boundAddAddressTag('0x1', 'Local')
    expect(await run(lib)).toEqual({ rejected: undefined })
    expect(methods(requests)).toEqual(['PUT', 'GET', 'POST'])
    expect(syncEvents).toEqual(remoteError)
    const item = lib.userAddressesStore.getState().items['0x1']
    expect(item.addressTags).toEqual(['Server'])
    expect(item).not.toHaveProperty('dirty')
    expect(lib.appStore.getLastSyncedAt()).toBe(100)
    expect(lib.appStore.getLastSyncCall()).toBe(1000)
  })

  test('a POST answer without lastSyncedAt fails and keeps the marks', async () => {
    const { lib, requests, syncEvents } = await load([put(), get(6), ok({ changes: {} })])
    lib.actions.boundAddAddressTag('0x1', 'A')
    expect(await run(lib)).toEqual({ rejected: undefined })
    expect(methods(requests)).toEqual(['PUT', 'GET', 'POST'])
    expect(syncEvents).toEqual(remoteError)
    expect(lib.appStore.getLastSyncCall()).toBe(1000)
    expect(lib.userAddressesStore.getState().items['0x1'].dirty).toBe(1)
  })

  test.each([
    ['userAddress', '0xabc', lib => lib.userAddressesStore.getState().items['0xabc'], 'userAddress', { address: '0xAbC' }],
    ['userTag', 't', lib => lib.userTagsStore.getState().items.t, 'userTag', { tagName: 'T' }],
    ['userTx', '0xabc', lib => lib.userTxsStore.getState().items['0xabc'], 'userTx', { txHash: '0xAbC' }],
  ])('POST 409 for %s: the item moves to dirty: 2, one repeat lists it under update, a second 409 rejects',
    async (collection, key, item, part, match) => {
      const conflict = status(409, { info: { collection, shouldNotExists: [key] } })
      const { lib, requests, syncEvents } = await load([put(), get(), conflict, put(), get(), conflict])
      if (collection === 'userTx') {
        lib.actions.boundAddTxTag('0xAbC', 'T')
      } else {
        lib.actions.boundAddAddressTag('0xAbC', 'T')
      }
      expect(await run(lib)).toEqual({ rejected: undefined })
      expect(methods(requests)).toEqual(['PUT', 'GET', 'POST', 'PUT', 'GET', 'POST'])
      expect(body(requests[2])[part].insert).toEqual([expect.objectContaining(match)])
      expect(body(requests[5])[part].update).toEqual([expect.objectContaining(match)])
      expect(body(requests[5])[part].insert).toEqual([])
      expect(item(lib).dirty).toBe(2)
      expect(syncEvents).toEqual(remoteError)
      expect(lib.appStore.getLastSyncCall()).toBe(1000)
    })

  test('POST 409 then a successful repeat: data applied, lastSyncedAt moved, the synchronisation succeeds', async () => {
    const conflict = status(409, { info: { collection: 'userAddress', shouldNotExists: ['0xabc'] } })
    const { lib, requests, syncEvents } = await load([put(), get(), conflict, put(), get(), get(9)])
    lib.actions.boundAddAddressTag('0xAbC', 'T')
    expect(await run(lib)).toStrictEqual({ resolved: undefined })
    expect(methods(requests)).toEqual(['PUT', 'GET', 'POST', 'PUT', 'GET', 'POST'])
    expect(body(requests[5]).userAddress.update).toEqual([expect.objectContaining({ address: '0xAbC' })])
    expect(lib.appStore.getLastSyncedAt()).toBe(9)
    expect(lib.userAddressesStore.getState().items['0xabc']).not.toHaveProperty('dirty')
    expect(syncEvents).toEqual([[null, true], [null, false]])
    expect(lib.appStore.getLastSyncCall()).toBe(1000)
  })

  test('POST 412: stores cleared, the repeat GETs from 1 and sends no POST, the synchronisation succeeds', async () => {
    const storage = [
      ['ethpuuid', '"u1"'],
      ['u1.userAddresses', JSON.stringify({ items: { '0x9': { address: '0x9', addressTags: ['S'] } } })],
    ]
    const { lib, requests, syncEvents } = await load([put(), get(6), status(412)], storage)
    lib.actions.boundAddAddressTag('0x1', 'A')
    expect(await run(lib)).toStrictEqual({ resolved: undefined })
    expect(methods(requests)).toEqual(['PUT', 'GET', 'POST', 'PUT', 'GET'])
    expect(requests[4].url).toBe('https://tags.test/sync/U1/1')
    expect(lib.userAddressesStore.getState().items).toEqual({})
    expect(lib.userTagsStore.getState().items).toEqual({})
    expect(lib.userTxsStore.getState().items).toEqual({})
    expect(syncEvents[syncEvents.length - 1]).toEqual([null, false])
    expect(lib.appStore.getLastSyncCall()).toBe(1000)
  })

  test('POST 412 whose repeat GET brings a dirty item: the repeat POSTs and a second 412 rejects', async () => {
    const changes = { userTag: { created: [{ tagName: 'S', dirty: 1 }] } }
    const { lib, requests, syncEvents } = await load([put(), get(6), status(412), put(), get(6, changes), status(412)])
    lib.actions.boundAddAddressTag('0x1', 'A')
    expect(await run(lib)).toEqual({ rejected: undefined })
    expect(methods(requests)).toEqual(['PUT', 'GET', 'POST', 'PUT', 'GET', 'POST'])
    expect(body(requests[5])).toEqual({ userTag: { update: [], insert: [{ tagName: 'S' }], remove: [] } })
    expect(syncEvents).toEqual(remoteError)
    expect(lib.appStore.getLastSyncCall()).toBe(1000)
  })

  test('a success: onSync gets [null, true] then [null, false]', async () => {
    const { lib, syncEvents } = await load()
    lib.actions.boundAddAddressTag('0x1', 'A')
    expect(await run(lib)).toEqual({ resolved: undefined })
    expect(syncEvents).toEqual([[null, true], [null, false]])
    expect(lib.appStore.getLastSyncCall()).toBe(1000)
  })
})
