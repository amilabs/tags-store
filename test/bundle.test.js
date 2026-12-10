'use strict'

const fs = require('fs')
const { bundlePath, loadBundle } = require('./helpers/bundle')

describe('The package is one prebuilt bundle', () => {
  test('exports exactly the fifteen names of the baseline', () => {
    const { lib } = loadBundle()
    expect(Object.keys(lib).sort()).toEqual([
      'actions',
      'appStore',
      'differenceStore',
      'dispatcher',
      'exportStoreToJSON',
      'importStoreFromJSON',
      'initDatabase',
      'localStore',
      'registerStore',
      'syncChanges',
      'syncChangesQueue',
      'userAddressesStore',
      'userInfoStore',
      'userTagsStore',
      'userTxsStore',
    ])
  })

  test('requires nothing but util', () => {
    const text = fs.readFileSync(bundlePath, 'utf8')
    expect(text.match(/require\(/g)).toHaveLength(1)
    expect(text).toContain('require("util")')
  })

  test('loads with an empty localStorage', () => {
    const { lib } = loadBundle()
    expect(typeof lib.initDatabase).toBe('function')
  })
})
