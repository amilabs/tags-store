'use strict'

const { loadBundle, answer, syncOptions, settle } = require('./helpers/bundle')

let lib
let requests
let visibility

function setHidden (hidden) {
  visibility.hidden = hidden
  document.dispatchEvent(new Event('visibilitychange'))
}

async function advance (ms) {
  await jest.advanceTimersByTimeAsync(ms)
  await settle()
}

async function start (options = syncOptions(), load = {}) {
  ;({ lib, requests } = loadBundle(load))
  await lib.initDatabase(null, options)
}

// Moves the clock to `ms` after `t0`, returning the methods of the requests
// sent meanwhile; a synchronisation that starts runs to its end (settle).
async function until (t0, ms) {
  const before = requests.length
  await advance(t0 + ms - Date.now())
  return requests.slice(before).map(request => request.method)
}

beforeEach(() => {
  jest.useFakeTimers({ now: 0 })
  visibility = { hidden: false }
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => visibility.hidden })
  Object.defineProperty(document, 'visibilityState', {
    configurable: true, get: () => (visibility.hidden ? 'hidden' : 'visible'),
  })
})

afterEach(() => {
  lib?.syncChanges.stop()
  lib = undefined
  jest.useRealTimers()
  delete document.hidden
  delete document.visibilityState
})

describe('When a synchronisation runs: the debounce and its conditions', () => {
  test('two edits in a row: nothing at 499 ms, one PUT at 500 ms', async () => {
    await start()
    lib.actions.boundAddAddressTag('0x1', 'A')
    lib.actions.boundAddAddressTag('0x2', 'B')
    expect(await until(0, 499)).toEqual([])
    expect(await until(0, 500)).toEqual(['PUT', 'GET', 'POST'])
    await advance(1000)
    expect(requests).toHaveLength(3)
  })

  test('no syncApi: an edit sends nothing', async () => {
    await start(syncOptions({ syncApi: undefined }))
    lib.actions.boundAddAddressTag('0x1', 'A')
    await advance(600)
    expect(requests).toEqual([])
  })

  test('syncChanges() before any initDatabase sends nothing', async () => {
    ;({ lib, requests } = loadBundle())
    lib.syncChanges()
    lib.actions.boundAddAddressTag('0x1', 'A')
    await advance(600)
    expect(requests).toEqual([])
  })

  test('togglePushChanges(false) dispatched directly: an edit sends nothing', async () => {
    await start()
    lib.dispatcher.dispatch(lib.actions.togglePushChanges(false))
    lib.actions.boundAddAddressTag('0x1', 'A')
    await advance(600)
    expect(requests).toEqual([])
    expect(lib.appStore.canPushChanges()).toBe(false)
  })

  test('syncChanges(true) sends nothing while lastSyncedAt is 1', async () => {
    await start()
    lib.syncChanges(true)
    await advance(600)
    expect(requests).toEqual([])
  })

  test('syncChanges(false, 10000) sends nothing 2 s after a synchronisation ended', async () => {
    await start()
    await lib.syncChangesQueue()
    expect(requests.map(request => request.method)).toEqual(['PUT', 'GET'])
    await advance(2000)
    lib.syncChanges(false, 10000)
    await advance(600)
    expect(requests).toHaveLength(2)
  })
})

describe('When a synchronisation runs: the periodic schedule', () => {
  test('start() while lastSyncedAt is 1 sends nothing for 400 s', async () => {
    await start()
    lib.syncChanges.start()
    await advance(400000)
    expect(requests).toEqual([])
  })

  async function afterOneSync () {
    await start(syncOptions(), {
      service: [
        () => Promise.resolve(answer({ idUser: 'U1' })),
        () => Promise.resolve(answer({ lastSyncedAt: 5, changes: {} })),
      ],
    })
    await lib.syncChangesQueue()
    expect(lib.appStore.getLastSyncedAt()).toBe(5)
    requests.length = 0
    return Date.now()
  }

  test('after one synchronisation: PUTs at 10 500, 70 500, 190 500 and 310 500 ms', async () => {
    const t0 = await afterOneSync()
    lib.syncChanges.start()
    expect(await until(t0, 10499)).toEqual([])
    expect(await until(t0, 10500)).toEqual(['PUT', 'GET'])
    expect(await until(t0, 70499)).toEqual([])
    expect(await until(t0, 70500)).toEqual(['PUT', 'GET'])
    expect(await until(t0, 190499)).toEqual([])
    expect(await until(t0, 190500)).toEqual(['PUT', 'GET'])
    expect(await until(t0, 310499)).toEqual([])
    expect(await until(t0, 310500)).toEqual(['PUT', 'GET'])
  })

  test('a hidden document stops the schedule; visible again, the next PUT comes 10 500 ms later', async () => {
    const t0 = await afterOneSync()
    lib.syncChanges.start()
    expect(await until(t0, 10500)).toEqual(['PUT', 'GET'])
    await advance(5000)
    setHidden(true)
    expect(await until(t0, 415500)).toEqual([])
    const t1 = Date.now()
    setHidden(false)
    expect(await until(t1, 10499)).toEqual([])
    expect(await until(t1, 10500)).toEqual(['PUT', 'GET'])
  })

  test('stop() ends the schedule', async () => {
    const t0 = await afterOneSync()
    lib.syncChanges.start()
    lib.syncChanges.stop()
    expect(await until(t0, 400000)).toEqual([])
    setHidden(false)
    expect(await until(t0, 420000)).toEqual([])
  })
})

describe('When a synchronisation runs: the queue', () => {
  test('a PUT that never settles: a second syncChangesQueue() sends nothing and neither settles', async () => {
    await start(syncOptions(), { service: [() => new Promise(() => {})] })
    const settled = []
    lib.syncChangesQueue().then(() => settled.push('first'), () => settled.push('first'))
    await settle()
    lib.syncChangesQueue().then(() => settled.push('second'), () => settled.push('second'))
    await advance(10000)
    expect(requests.map(request => request.method)).toEqual(['PUT'])
    expect(settled).toEqual([])
  })
})
