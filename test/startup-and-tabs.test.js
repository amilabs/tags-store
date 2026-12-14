'use strict'

const { loadBundle, answer, syncOptions, settle } = require('./helpers/bundle')

let visibility

beforeEach(() => {
  jest.useFakeTimers({ now: 1000 })
  visibility = { state: 'visible' }
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility.state })
})

afterEach(() => {
  jest.useRealTimers()
  delete document.visibilityState
})

const tagsOf = items => JSON.stringify({ items })

describe('Start-up and other tabs: initDatabase', () => {
  test('initDatabase with a namespace switches to it and reloads the stores from it', async () => {
    const { lib } = loadBundle({
      storage: [
        ['ethpuuid', '"u1"'],
        ['u1.userTags', tagsOf({ a: { tagName: 'A' } })],
        ['ns2.userTags', tagsOf({ w: { tagName: 'W' } })],
      ],
    })
    expect(lib.userTagsStore.getTags()).toEqual(['A'])
    await lib.initDatabase('ns2', syncOptions())
    expect(lib.localStore.userId()).toBe('ns2')
    expect(localStorage.getItem('ethpuuid')).toBe('"ns2"')
    expect(lib.userTagsStore.getTags()).toEqual(['W'])
  })

  test('initDatabase with no namespace keeps the identity', async () => {
    const { lib } = loadBundle({ storage: [['ethpuuid', '"u1"'], ['u1.userTags', tagsOf({ a: { tagName: 'A' } })]] })
    await lib.initDatabase(null, syncOptions())
    expect(lib.localStore.userId()).toBe('u1')
    expect(lib.userTagsStore.getTags()).toEqual(['A'])
  })

  test('mergeWithCurrent: one synchronisation first, then the earlier export merged with the target priority', async () => {
    const changes = { userAddress: { created: [{ address: '0x1', addressTags: ['S'], addressUserNote: 'server' }] } }
    const { lib, requests } = loadBundle({
      storage: [['ethpuuid', '"u1"']],
      service: [
        () => Promise.resolve(answer({ idUser: 'U2' })),
        () => Promise.resolve(answer({ lastSyncedAt: 6, changes })),
      ],
    })
    lib.actions.boundReplaceAddressTagsAndNote('0x1', { tags: ['A'], note: 'local' })
    let resolved = false
    const done = lib.initDatabase('ns2', { ...syncOptions(), mergeWithCurrent: true }).then(() => { resolved = true })
    await done
    expect(resolved).toBe(true)
    expect(requests.map(request => request.method)).toEqual(['PUT', 'GET'])
    expect(requests[0].url).toBe('https://tags.test/user/ns2')
    const item = lib.userAddressesStore.getState().items['0x1']
    expect(item).toMatchObject({ addressTags: ['S', 'A'], addressUserNote: 'server', dirty: 2 })
  })

  test('mergeWithCurrent with a failing synchronisation rejects and does not merge', async () => {
    // initDatabase handles the failed synchronisation and rejects with it, so
    // no rejection is left unhandled. Node would report one on the runner's
    // own process object, which the test environment's `process` is not; the
    // case records every such report there, asserts the record empty first,
    // and puts the runner's listeners back after.
    const outer = name => new (require('vm').Script)(name).runInThisContext()
    const nodeProcess = outer('process')
    const listeners = nodeProcess.listeners('unhandledRejection')
    const unhandled = []
    nodeProcess.removeAllListeners('unhandledRejection')
    nodeProcess.on('unhandledRejection', reason => { unhandled.push(reason) })
    try {
      const { lib, requests } = loadBundle({
        storage: [['ethpuuid', '"u1"']],
        service: [() => Promise.resolve(answer({}, 500))],
      })
      lib.actions.boundReplaceAddressTagsAndNote('0x1', { tags: ['A'], note: 'local' })
      const earlier = () => Object.keys(localStorage).filter(key => key.startsWith('u1.')).sort()
        .map(key => [key, localStorage.getItem(key)])
      const before = earlier()
      expect(before).toContainEqual(['u1.userAddresses', expect.any(String)])
      const settled = []
      lib.initDatabase('ns2', { ...syncOptions(), mergeWithCurrent: true })
        .then(() => settled.push(['resolved']), error => settled.push(['rejected', error]))
      await jest.advanceTimersByTimeAsync(10000)
      await settle()
      await new Promise(resolve => outer('setImmediate')(resolve))
      expect(unhandled).toStrictEqual([])
      expect(settled).toEqual([['rejected', expect.any(Error)]])
      expect(settled[0][1].message).toBe('Remote sync error')
      expect(requests.map(request => request.method)).toEqual(['PUT'])
      expect(lib.userAddressesStore.getItems()).toEqual([])
      expect(earlier()).toEqual(before)
    } finally {
      nodeProcess.removeAllListeners('unhandledRejection')
      for (const listener of listeners) nodeProcess.on('unhandledRejection', listener)
    }
  })
})

describe('Start-up and other tabs: storage events', () => {
  async function loaded (app) {
    const result = loadBundle({
      storage: [['ethpuuid', '"u1"'], ['u1.app', JSON.stringify(app)]],
    })
    await result.lib.initDatabase(null)
    return result.lib
  }

  function otherTab (key, oldValue, newValue) {
    window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue }))
  }

  test('a new ethpuuid from another tab switches the identity', async () => {
    const lib = await loaded({ lastSyncedAt: 5 })
    localStorage.setItem('ethpuuid', '"u9"')
    otherTab('ethpuuid', '"u1"', '"u9"')
    expect(lib.localStore.userId()).toBe('u9')
  })

  test('100 ms after an event, a newer app.lastSyncedAt in storage reloads the stores', async () => {
    const lib = await loaded({ lastSyncedAt: 5 })
    localStorage.setItem('u1.app', JSON.stringify({ lastSyncedAt: 8 }))
    localStorage.setItem('u1.userTags', tagsOf({ w: { tagName: 'W' } }))
    otherTab('u1.app', null, '{}')
    await jest.advanceTimersByTimeAsync(99)
    expect(lib.userTagsStore.getTags()).toEqual([])
    await jest.advanceTimersByTimeAsync(1)
    expect(lib.userTagsStore.getTags()).toEqual(['W'])
    expect(lib.appStore.getLastSyncedAt()).toBe(8)
  })

  test('an older app.lastSyncedAt does not reload while the document is visible', async () => {
    const lib = await loaded({ lastSyncedAt: 5 })
    localStorage.setItem('u1.app', JSON.stringify({ lastSyncedAt: 3 }))
    localStorage.setItem('u1.userTags', tagsOf({ w: { tagName: 'W' } }))
    otherTab('u1.app', null, '{}')
    await jest.advanceTimersByTimeAsync(200)
    expect(lib.userTagsStore.getTags()).toEqual([])
  })

  test('a hidden document reloads even for an older value', async () => {
    const lib = await loaded({ lastSyncedAt: 5 })
    visibility.state = 'hidden'
    localStorage.setItem('u1.app', JSON.stringify({ lastSyncedAt: 3 }))
    localStorage.setItem('u1.userTags', tagsOf({ w: { tagName: 'W' } }))
    otherTab('u1.app', null, '{}')
    await jest.advanceTimersByTimeAsync(200)
    expect(lib.userTagsStore.getTags()).toEqual(['W'])
  })
})
