'use strict'

// Loads a fresh instance of the bundle for each case, over a chosen
// localStorage and with a scripted sync service. Tests reach the package
// only through its exports, localStorage and the requests recorded here.

const path = require('path')

const bundlePath = process.env.TAGS_STORE_BUNDLE ||
  path.resolve(__dirname, '..', '..', 'lib', 'index.js')

// The lastSyncedAt every GET and POST answers when a case does not script
// it. It is above every value a case starts from, so a default answer never
// makes the bundle mark all items dirty.
const DEFAULT_LAST_SYNCED_AT = 6

function answer (body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  }
}

function defaultAnswer (method) {
  if (method === 'PUT') {
    return Promise.resolve(answer({ idUser: 'U1', notificationChannels: [] }))
  }
  return Promise.resolve(answer({ lastSyncedAt: DEFAULT_LAST_SYNCED_AT, changes: {} }))
}

let syncEvents = []

function syncOptions (overrides) {
  return {
    syncApi: 'https://tags.test/sync',
    syncUserApi: 'https://tags.test/user',
    accessTagsNotes: true,
    onSync: (error, isRunning) => { syncEvents.push([error, isRunning]) },
    ...overrides,
  }
}

function loadBundle ({ storage, service } = {}) {
  jest.resetModules()
  localStorage.clear()
  for (const [key, value] of storage || []) {
    localStorage.setItem(key, value)
  }

  const requests = []
  const answers = (service || []).slice()
  const fetch = jest.fn((url, options) => {
    requests.push({ method: options && options.method, url, options })
    const next = answers.shift()
    return next ? next(url, options) : defaultAnswer(options && options.method)
  })
  window.fetch = fetch
  globalThis.fetch = fetch

  syncEvents = []
  const events = syncEvents
  const lib = require(bundlePath)
  return { lib, requests, syncEvents: events }
}

// Drains pending promise callbacks without moving timers.
async function settle (rounds = 50) {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve()
  }
}

module.exports = {
  bundlePath,
  loadBundle,
  answer,
  syncOptions,
  settle,
  DEFAULT_LAST_SYNCED_AT,
}
