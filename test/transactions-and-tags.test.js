'use strict'

const { loadBundle } = require('./helpers/bundle')

// A transaction that came from the service: no dirty mark, not removed.
const SYNCED = {
  storage: [
    ['ethpuuid', '"u1"'],
    ['u1.userTxs', JSON.stringify({ items: { '0xt1': { txHash: '0xT1', txTags: ['T'], txUserNote: '' } } })],
    ['u1.userTags', JSON.stringify({ items: { t: { tagName: 'T' } } })],
  ],
}

describe('Local edits and their dirty marks: transactions and tags', () => {
  test('adding a transaction tag marks it dirty: 1 and adds the tag', () => {
    const { lib } = loadBundle()
    lib.actions.boundAddTxTag('0xAbC', 'MyTag')
    expect(lib.userTxsStore.getState().items['0xabc']).toMatchObject({
      txHash: '0xAbC', txTags: ['MyTag'], dirty: 1, removed: false,
    })
    expect(lib.userTagsStore.getState().items.mytag).toMatchObject({ tagName: 'MyTag', dirty: 1, removed: false })
  })

  test('removing the last tag of an unsynced transaction drops it into tmpRemoved', () => {
    const { lib } = loadBundle()
    lib.actions.boundAddTxTag('0xAbC', 'T')
    lib.actions.boundRemoveTxTag('0xAbC', 'T')
    const state = lib.userTxsStore.getState()
    expect(state.items).not.toHaveProperty('0xabc')
    expect(state.tmpRemoved['0xabc']).toMatchObject({ txHash: '0xAbC', txTags: [], removed: true })
    expect(lib.userTxsStore.getItems()).toEqual([state.tmpRemoved['0xabc']])
    expect(lib.userTagsStore.getState().items.t).toMatchObject({ tagName: 'T', dirty: 1 })
  })

  test('removing the last tag of a synced transaction keeps it in items as removed', () => {
    const { lib } = loadBundle(SYNCED)
    lib.actions.boundRemoveTxTag('0xT1', 'T')
    expect(lib.userTxsStore.getState().items['0xt1']).toMatchObject({ txTags: [], removed: true })
  })

  test('a note alone keeps a transaction', () => {
    const { lib } = loadBundle(SYNCED)
    lib.actions.boundReplaceTxNote('0xT1', 'n')
    lib.actions.boundRemoveTxTag('0xT1', 'T')
    expect(lib.userTxsStore.getState().items['0xt1']).toMatchObject({
      txTags: [], txUserNote: 'n', dirty: 2, removed: false,
    })
    expect(lib.userTxsStore.getTxNote('0xt1')).toBe('n')
  })

  test('boundReplaceTxTagsAndNote replaces tags and note, de-duplicated, and adds the tags', () => {
    const { lib } = loadBundle(SYNCED)
    lib.actions.boundReplaceTxTagsAndNote('0xT1', { tags: ['A', 'a', 'B'], note: 'n' })
    expect(lib.userTxsStore.getState().items['0xt1']).toMatchObject({
      txTags: ['A', 'B'], txUserNote: 'n', dirty: 2, removed: false,
    })
    expect(lib.userTagsStore.getState().items.a).toMatchObject({ dirty: 1 })
    expect(lib.userTagsStore.getState().items.b).toMatchObject({ tagName: 'B', dirty: 1 })

    const before = lib.userTxsStore.getState()
    lib.actions.boundReplaceTxTagsAndNote('0xT1', { tags: ['A', 'B'], note: 'n' })
    expect(lib.userTxsStore.getState()).toBe(before)

    lib.actions.boundReplaceTxTagsAndNote('0xT1', { tags: [], note: '' })
    expect(lib.userTxsStore.getState().items['0xt1']).toMatchObject({ removed: true })
  })

  test('boundReplaceTxNote sets the note of a new and of a synced transaction', () => {
    const { lib } = loadBundle(SYNCED)
    lib.actions.boundReplaceTxNote('0xNew', 'first')
    lib.actions.boundReplaceTxNote('0xT1', 'second')
    expect(lib.userTxsStore.getState().items['0xnew']).toMatchObject({ txHash: '0xNew', txUserNote: 'first', dirty: 1 })
    expect(lib.userTxsStore.getState().items['0xt1']).toMatchObject({ txTags: ['T'], txUserNote: 'second', dirty: 2 })
  })

  test('boundRemoveTx drops an unsynced transaction and marks a synced one removed', () => {
    const { lib } = loadBundle(SYNCED)
    lib.actions.boundAddTxTag('0xT2', 'T')
    lib.actions.boundRemoveTx('0xT2')
    lib.actions.boundRemoveTx('0xT1')
    const state = lib.userTxsStore.getState()
    expect(state.items).not.toHaveProperty('0xt2')
    expect(state.tmpRemoved['0xt2']).toMatchObject({ removed: true, dirty: 1 })
    expect(state.items['0xt1']).toMatchObject({ txTags: ['T'], removed: true })
    expect(state.tmpRemoved['0xt1']).toMatchObject({ removed: true })
  })
})
