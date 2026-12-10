'use strict'

const { loadBundle } = require('./helpers/bundle')

const STORES = ['appStore', 'userAddressesStore', 'userInfoStore', 'userTagsStore', 'userTxsStore']

describe('The exported dispatcher serves other stores', () => {
  test('a registered callback receives clear_database when the database is cleared', () => {
    const { lib } = loadBundle()
    const types = []
    const token = lib.dispatcher.register((payload) => types.push(payload.type))
    lib.actions.boundClearDatabase()
    lib.dispatcher.unregister(token)
    expect(types).toContain('clear_database')
  })

  test('isDispatching() is true inside the callback and false after the dispatch', () => {
    const { lib } = loadBundle()
    const seen = []
    const token = lib.dispatcher.register((payload) => seen.push([payload.type, lib.dispatcher.isDispatching()]))
    lib.actions.boundClearDatabase()
    const afterClear = lib.dispatcher.isDispatching()
    lib.dispatcher.dispatch({ type: 'update_entities_info' })
    lib.dispatcher.unregister(token)
    expect(seen).toContainEqual(['clear_database', true])
    expect(seen.every(([, dispatching]) => dispatching)).toBe(true)
    expect(seen).toContainEqual(['update_entities_info', true])
    expect(afterClear).toBe(false)
    expect(lib.dispatcher.isDispatching()).toBe(false)
  })

  test('a foreign action reaches the callback and leaves the five stores unchanged', () => {
    const { lib } = loadBundle()
    const before = STORES.map((name) => lib[name].getState())
    const types = []
    const token = lib.dispatcher.register((payload) => types.push(payload.type))
    lib.dispatcher.dispatch({ type: 'update_entities_info' })
    lib.dispatcher.unregister(token)
    expect(types).toEqual(['update_entities_info'])
    STORES.forEach((name, i) => expect(lib[name].getState()).toBe(before[i]))
  })

  test('an unregistered callback receives nothing', () => {
    const { lib } = loadBundle()
    const types = []
    const token = lib.dispatcher.register((payload) => types.push(payload.type))
    expect(typeof token).toBe('string')
    lib.dispatcher.unregister(token)
    lib.dispatcher.dispatch({ type: 'update_entities_info' })
    lib.actions.boundClearDatabase()
    expect(types).toEqual([])
  })
})
