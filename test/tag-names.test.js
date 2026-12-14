'use strict'

const { loadBundle, answer, syncOptions, settle } = require('./helpers/bundle')

const ok = body => () => Promise.resolve(answer(body))
const status = (code, body = {}) => () => Promise.resolve(answer(body, code))
const put = (body = { idUser: 'U1', notificationChannels: [] }) => ok(body)
const get = (lastSyncedAt = 6, changes = {}) => ok({ lastSyncedAt, changes })

// Tag names whose lower-cased key is, or is not, an Object.prototype key.
const NAMES = ['Foo', 'Constructor', 'prototype', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']
const KEYS = NAMES.map(name => name.toLowerCase())

async function load ({ storage = [], service } = {}) {
  const loaded = loadBundle({ storage: [['ethpuuid', '"u1"'], ...storage], service })
  await loaded.lib.initDatabase(null, syncOptions())
  return loaded
}

// Runs one synchronisation and settles it, whatever its outcome.
function run (lib) {
  return lib.syncChangesQueue().then(() => undefined, () => undefined)
}

const tagItems = lib => lib.userTagsStore.getState().items
const own = (items, key) => Object.prototype.hasOwnProperty.call(items, key)
const postBody = requests => JSON.parse(requests.filter(request => request.method === 'POST').pop().options.body)

// Written by hand: JSON.stringify of an object literal cannot hold a
// "__proto__" key, which would set the literal's prototype instead.
const SYNCED_THREE = '{"items":{"constructor":{"tagName":"Constructor"},"prototype":{"tagName":"prototype"},"__proto__":{"tagName":"__proto__"}}}'

beforeEach(() => { jest.useFakeTimers({ now: 1000 }) })
afterEach(() => { jest.useRealTimers() })

describe('Local edits and their dirty marks: tag names that are Object.prototype keys', () => {
  test('each name added before any sync is kept, exported, stored, sent and confirmed', async () => {
    const { lib, requests } = await load()
    NAMES.forEach((name, i) => lib.actions.boundAddAddressTag(`0x${i}`, name))

    expect(Object.keys(tagItems(lib))).toEqual(KEYS)
    expect(lib.userTagsStore.getTags()).toEqual([...NAMES].sort())
    expect(lib.exportStoreToJSON().userTags.items.map(item => item.tagName)).toEqual(NAMES)
    expect(Object.keys(JSON.parse(localStorage.getItem('u1.userTags')).items)).toEqual(KEYS)

    await lib.syncChangesQueue()
    expect(postBody(requests).userTag.insert.map(item => item.tagName)).toEqual(NAMES)
    const items = tagItems(lib)
    for (const key of KEYS) {
      expect(own(items, key)).toBe(true)
      expect(items[key]).not.toHaveProperty('dirty')
    }
    expect(Object.getPrototypeOf(items)).toBe(Object.prototype)
  })

  test("the service's GET creates the seven, then a second GET deletes them", async () => {
    const created = { userTag: { created: NAMES.map(tagName => ({ tagName })) } }
    const deleted = { userTag: { deleted: NAMES.map(tagName => ({ tagName })) } }
    const { lib } = await load({ service: [put(), get(6, created), put(), get(7, deleted)] })

    await lib.syncChangesQueue()
    const items = tagItems(lib)
    for (const key of KEYS) {
      expect(own(items, key)).toBe(true)
    }
    expect(lib.userTagsStore.getTags()).toEqual([...NAMES].sort())

    await lib.syncChangesQueue()
    expect(tagItems(lib)).toEqual({})
  })

  test('an import replacing the stores marks the seven dirty: 1 and sends them', async () => {
    const { lib, requests } = await load()
    lib.importStoreFromJSON({ userTags: { items: NAMES.map(tagName => ({ tagName })) } }, false)

    const items = tagItems(lib)
    for (const key of KEYS) {
      expect(own(items, key)).toBe(true)
      expect(items[key].dirty).toBe(1)
    }

    await lib.syncChangesQueue()
    expect(postBody(requests).userTag.insert.map(item => item.tagName)).toEqual(NAMES)
  })

  test('removals of Constructor and prototype are sent and confirmed, __proto__ stays', async () => {
    const { lib, requests } = await load({ storage: [['u1.userTags', SYNCED_THREE]] })
    lib.importStoreFromJSON({ userTags: { items: [{ tagName: '__proto__' }] } }, false)

    await lib.syncChangesQueue()
    expect(postBody(requests).userTag.remove).toEqual([{ tagName: 'Constructor' }, { tagName: 'prototype' }])

    const items = tagItems(lib)
    expect(own(items, 'constructor')).toBe(false)
    expect(own(items, 'prototype')).toBe(false)
    expect(lib.userTagsStore.getTags()).toEqual(['__proto__'])
    expect(own(items, '__proto__')).toBe(true)
    expect(items.__proto__).not.toHaveProperty('dirty')
  })

  test.each([
    ['merge', {}, async ({ lib }) => {
      lib.importStoreFromJSON({ userTags: { items: [{ tagName: '__proto__' }] } }, true)
    }],
    ['replace', {}, async ({ lib }) => {
      lib.actions.boundReplaceAddressTagsAndNote('0x9', { tags: ['__proto__'], note: '' })
    }],
    ['mark-all-dirty', {
      storage: [
        ['u1.userTags', '{"items":{"__proto__":{"tagName":"__proto__"}}}'],
        ['u1.app', JSON.stringify({ lastSyncedAt: 10 })],
      ],
      service: [put(), get(5), ok({ lastSyncedAt: 6, changes: {} })],
    }, async ({ lib }) => {
      await run(lib)
      await settle()
    }],
    ['dirty-status', {
      storage: [['u1.userTags', '{"items":{"__proto__":{"tagName":"__proto__","dirty":1}}}']],
      service: [
        put(), get(5), status(409, { info: { collection: 'userTag', shouldNotExists: ['__proto__'] } }),
        put(), get(6), ok({ lastSyncedAt: 7, changes: {} }),
      ],
    }, async ({ lib }) => {
      lib.actions.boundAddAddressTag('0x1', 'A')
      await run(lib)
      await settle()
    }],
  ])('%s keeps __proto__ an own key of the tag items', async (name, start, act) => {
    const loaded = await load(start)
    await act(loaded)
    const items = tagItems(loaded.lib)
    expect(own(items, '__proto__')).toBe(true)
    expect(Object.getPrototypeOf(items)).toBe(Object.prototype)
  })
})

describe('Reading the stores: tag names that are Object.prototype keys', () => {
  test('an empty store has no constructor, __proto__ or toString tag', async () => {
    const { lib } = await load()
    expect(lib.userTagsStore.hasTag('constructor')).toBe(false)
    expect(lib.userTagsStore.getTag('constructor')).toBeUndefined()
    expect(lib.userTagsStore.getTag('__proto__')).toBeUndefined()
    expect(lib.userTagsStore.getTag('toString')).toBeUndefined()
  })
})
