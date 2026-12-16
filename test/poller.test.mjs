import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPoller } from '../lib/poller.js'

let testClock = 1_800_000_000_000
const now = () => testClock
const advanceClock = (ms) => { testClock += ms }

async function makeRoots() {
  const base = await mkdtemp(join(tmpdir(), 'bili-dm-test-'))
  const fish = join(base, 'fish')
  const plugin = join(base, 'plugin')
  await mkdir(fish, { recursive: true })
  await mkdir(plugin, { recursive: true })
  await writeFile(
    join(fish, 'owner.json'),
    JSON.stringify({ mid: '111', nickname: '鱼', cookie: 'SESSDATA=x; bili_jct=y' }),
    'utf8',
  )
  await writeFile(join(fish, 'home.json'), JSON.stringify({ sessionId: 'session-1', wsId: 'ws-1' }), 'utf8')
  await writeFile(join(fish, 'config.json'), JSON.stringify({ bili: { enabled: true } }), 'utf8')
  process.env.DSH_FISH_HOME = fish
  process.env.DSH_FISH_BILI_DM_HOME = plugin
  return { base, fish, plugin }
}

function makeCtx() {
  const prompts = []
  const sources = []
  return {
    prompts,
    sources,
    sessionController: {
      async prompt(req) {
        prompts.push(req)
      },
    },
    emit(name, payload) {
      if (name === 'dsh-fish/source') sources.push(payload)
    },
  }
}

function makeConfig(fishRoot, overrides = {}) {
  return {
    enabled: true,
    fishRoot,
    ownerUid: '111',
    ownerPollIntervalMin: 2,
    othersPollIntervalMin: 15,
    pollOnStartSec: 20,
    maxDeliverPerDay: 50,
    maxPerSenderPerHour: 2,
    maxSendPerDay: 10,
    minSendIntervalSec: 10,
    timeout: 30000,
    ...overrides,
  }
}

test('只投递互关的人；非互关与自己的消息不投', async () => {
  const { base, fish, plugin } = await makeRoots()
  try {
    let batch = {
      '222': [{ msgKey: '222-old', senderUid: '222', receiverUid: '111', type: 1, text: '旧消息', timestamp: testClock - 120_000 }],
      '333': [{ msgKey: '333-old', senderUid: '333', receiverUid: '111', type: 1, text: '旧消息', timestamp: testClock - 120_000 }],
    }
    const client = {
      uid: '111',
      async nav() {
        return { mid: '111' }
      },
      async relation(uid) {
        return { attribute: uid === '222' ? 6 : uid === '333' ? 2 : 0 }
      },
      async getSessions() {
        return [
          { talkerId: '222', displayName: '互关朋友', lastMsg: '在吗', timestamp: testClock },
          { talkerId: '333', displayName: '路人', lastMsg: '你好', timestamp: testClock },
        ]
      },
      async fetchMessages(talkerId) {
        return batch[talkerId] ?? []
      },
    }
    const ctx = makeCtx()
    const poller = createPoller({ ctx, client, config: makeConfig(fish), log: {}, now })
    await poller.tick()
    const baselineState = JSON.parse(await readFile(join(plugin, 'state.json'), 'utf8'))
    assert.equal(baselineState.seen.length, 0)
    advanceClock(15 * 60_000)
    batch = {
      '222': [{ msgKey: '222-new', senderUid: '222', receiverUid: '111', type: 1, text: '在吗', timestamp: testClock }],
      '333': [{ msgKey: '333-new', senderUid: '333', receiverUid: '111', type: 1, text: '你好', timestamp: testClock }],
    }
    await poller.tick()

    assert.equal(ctx.prompts.length, 1)
    assert.match(ctx.prompts[0].content[0].text, /在吗/)
    assert.equal(ctx.prompts[0].sessionId, 'session-1')
    assert.equal(ctx.sources.length, 1)
    assert.equal(ctx.sources[0].guest, true)
    assert.equal(ctx.sources[0].speakerId, '222')
    assert.equal(ctx.sources[0].speakerName, '互关朋友')
    assert.ok(ctx.prompts[0].clientTimeZone)
    await poller.stop()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('去重：同一批消息第二次轮询不重复投递', async () => {
  const { base, fish } = await makeRoots()
  try {
    let calls = 0
    let batch = [{ msgKey: 'old-1', senderUid: '222', receiverUid: '111', type: 1, text: '旧', timestamp: testClock - 120_000 }]
    const client = {
      uid: '111',
      async nav() {
        return { mid: '111' }
      },
      async relation() {
        return { attribute: 6 }
      },
      async getSessions() {
        return [{ talkerId: '222', displayName: '互关朋友', lastMsg: 'hi', timestamp: testClock }]
      },
      async fetchMessages() {
        calls += 1
        return batch
      },
    }
    const ctx = makeCtx()
    const poller = createPoller({ ctx, client, config: makeConfig(fish), log: {}, now })
    await poller.tick()
    advanceClock(15 * 60_000)
    batch = [{ msgKey: 'same-1', senderUid: '222', receiverUid: '111', type: 1, text: 'hi', timestamp: testClock }]
    await poller.tick()
    advanceClock(15 * 60_000)
    await poller.tick()
    assert.equal(ctx.prompts.length, 1)
    assert.ok(calls >= 3)
    await poller.stop()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('限额：同一个人每小时超过 2 条就不再投', async () => {
  const { base, fish } = await makeRoots()
  try {
    let batch = [{ msgKey: 'old', senderUid: '222', receiverUid: '111', type: 1, text: '旧', timestamp: testClock - 120_000 }]
    const client = {
      uid: '111',
      async nav() {
        return { mid: '111' }
      },
      async relation() {
        return { attribute: 6 }
      },
      async getSessions() {
        return [{ talkerId: '222', displayName: '互关朋友', lastMsg: 'hi', timestamp: testClock }]
      },
      async fetchMessages() {
        return batch
      },
    }
    const ctx = makeCtx()
    const poller = createPoller({ ctx, client, config: makeConfig(fish, { maxPerSenderPerHour: 2 }), log: {}, now })
    await poller.tick()
    advanceClock(15 * 60_000)
    batch = [
      { msgKey: 'a', senderUid: '222', receiverUid: '111', type: 1, text: '1', timestamp: testClock },
      { msgKey: 'b', senderUid: '222', receiverUid: '111', type: 1, text: '2', timestamp: testClock },
      { msgKey: 'c', senderUid: '222', receiverUid: '111', type: 1, text: '3', timestamp: testClock },
    ]
    await poller.tick()
    assert.equal(ctx.prompts.length, 2)
    await poller.stop()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('关系查询失败时不投（fail-closed）', async () => {
  const { base, fish } = await makeRoots()
  try {
    let batch = [{ msgKey: 'old', senderUid: '222', receiverUid: '111', type: 1, text: '旧', timestamp: testClock - 120_000 }]
    const client = {
      uid: '111',
      async nav() {
        return { mid: '111' }
      },
      async relation() {
        const err = new Error('network')
        err.code = 'NETWORK'
        throw err
      },
      async getSessions() {
        return [{ talkerId: '222', displayName: '谁', lastMsg: 'hi', timestamp: testClock }]
      },
      async fetchMessages() {
        return batch
      },
    }
    const ctx = makeCtx()
    const poller = createPoller({ ctx, client, config: makeConfig(fish), log: {}, now })
    await poller.tick()
    advanceClock(15 * 60_000)
    batch = [{ msgKey: 'x', senderUid: '222', receiverUid: '111', type: 1, text: 'hi', timestamp: testClock }]
    await poller.tick()
    assert.equal(ctx.prompts.length, 0)
    await poller.stop()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('分类轮询：主人和互关按各自间隔到期才拉消息', async () => {
  const { base, fish } = await makeRoots()
  try {
    let getSessionCalls = 0
    const fetched = { '999': 0, '222': 0 }
    const client = {
      uid: '111',
      async nav() {
        return { mid: '111' }
      },
      async relation() {
        return { attribute: 6 }
      },
      async getSessions() {
        getSessionCalls += 1
        return [
          { talkerId: '999', displayName: '主人', lastMsg: '主人消息', timestamp: testClock },
          { talkerId: '222', displayName: '互关朋友', lastMsg: '朋友消息', timestamp: testClock },
        ]
      },
      async fetchMessages(talkerId) {
        fetched[talkerId] += 1
        return []
      },
    }
    const ctx = makeCtx()
    const poller = createPoller({
      ctx,
      client,
      config: makeConfig(fish, { ownerUid: '999', ownerPollIntervalMin: 1, othersPollIntervalMin: 15 }),
      log: {},
      now,
    })
    await poller.tick()
    assert.equal(getSessionCalls, 1)
    assert.deepEqual(fetched, { '999': 1, '222': 1 })

    advanceClock(30_000)
    await poller.tick()
    assert.equal(getSessionCalls, 1)

    advanceClock(30_000)
    await poller.tick()
    assert.equal(getSessionCalls, 2)
    assert.deepEqual(fetched, { '999': 2, '222': 1 })

    advanceClock(14 * 60_000)
    await poller.tick()
    assert.equal(getSessionCalls, 3)
    assert.deepEqual(fetched, { '999': 3, '222': 2 })
    await poller.stop()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})
