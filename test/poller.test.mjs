import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPoller } from '../lib/poller.js'
import { createStateLock } from '../lib/fish.js'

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
  const { base, fish, plugin } = await makeRoots()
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
    const limited = JSON.parse(await readFile(join(plugin, 'state.json'), 'utf8'))
    assert.ok(!limited.seen.includes('c'))
    advanceClock(3600_000)
    await poller.tick()
    assert.equal(ctx.prompts.length, 3)
    await poller.stop()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('enabled=false 时不轮询、不访问 B 站接口', async () => {
  const { base, fish } = await makeRoots()
  try {
    let touched = 0
    const boom = async () => { touched += 1; throw new Error('should not call') }
    const client = { uid: '111', nav: boom, relation: boom, getSessions: boom, fetchMessages: boom, nameOf: boom }
    const ctx = makeCtx()
    const poller = createPoller({ ctx, client, config: makeConfig(fish, { enabled: false }), log: {}, now })
    await poller.tick()
    poller.start()
    await new Promise((r) => setTimeout(r, 10))
    await poller.stop()
    assert.equal(touched, 0)
    assert.equal(ctx.prompts.length, 0)
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('receiveEnabled=false 时停止自动轮询，不访问 B 站接口', async () => {
  const { base, fish } = await makeRoots()
  try {
    let touched = 0
    const boom = async () => { touched += 1; throw new Error('should not call') }
    const client = { uid: '111', nav: boom, relation: boom, getSessions: boom, fetchMessages: boom, nameOf: boom }
    const ctx = makeCtx()
    const poller = createPoller({ ctx, client, config: makeConfig(fish, { receiveEnabled: false }), log: {}, now })
    const result = await poller.tick()
    assert.equal(result.ok, false)
    assert.equal(result.reason, 'receive-disabled')
    poller.start()
    await new Promise((r) => setTimeout(r, 10))
    await poller.stop()
    assert.equal(touched, 0)
    assert.equal(ctx.prompts.length, 0)
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('手动检查不受轮询间隔限制，但仍走同一套去重与投递逻辑', async () => {
  const { base, fish } = await makeRoots()
  try {
    let getSessionCalls = 0
    const client = {
      uid: '111',
      async nav() { return { mid: '111' } },
      async relation() { return { attribute: 6 } },
      async getSessions() {
        getSessionCalls += 1
        return [{ talkerId: '222', displayName: '互关朋友', lastMsg: 'hi', timestamp: testClock }]
      },
      async fetchMessages() { return [] },
    }
    const ctx = makeCtx()
    const poller = createPoller({ ctx, client, config: makeConfig(fish), log: {}, now })
    await poller.tick()
    assert.equal(getSessionCalls, 1)

    advanceClock(30_000)
    const regular = await poller.tick()
    assert.equal(regular.checked, false)
    assert.equal(getSessionCalls, 1)

    const manual = await poller.checkNow()
    assert.equal(manual.ok, true)
    assert.equal(manual.checked, true)
    assert.equal(getSessionCalls, 2)
    await poller.stop()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('停止时正在进行的轮询不再投递，也不写入正文预览', async () => {
  const { base, fish, plugin } = await makeRoots()
  try {
    let fetchCalls = 0
    let releaseFetch
    let markFetchStarted
    const fetchStarted = new Promise((resolve) => { markFetchStarted = resolve })
    const client = {
      uid: '111',
      async nav() { return { mid: '111' } },
      async relation() { return { attribute: 6 } },
      async getSessions() {
        return [{ talkerId: '222', displayName: '互关朋友', lastMsg: '基线', timestamp: testClock }]
      },
      async fetchMessages() {
        fetchCalls += 1
        if (fetchCalls === 1) return []
        markFetchStarted()
        await new Promise((resolve) => { releaseFetch = resolve })
        return [{ msgKey: 'after-stop', senderUid: '222', receiverUid: '111', type: 1, text: '停止后的隐私正文', timestamp: testClock }]
      },
    }
    const ctx = makeCtx()
    const poller = createPoller({ ctx, client, config: makeConfig(fish, { showMessagePreviews: true }), log: {}, now })
    await poller.tick()
    advanceClock(15 * 60_000)

    const running = poller.tick()
    await fetchStarted
    poller.stop()
    releaseFetch()
    const result = await running

    assert.equal(result.ok, false)
    assert.equal(result.reason, 'stopped')
    assert.equal(ctx.prompts.length, 0)
    assert.ok(!(await readFile(join(plugin, 'status.json'), 'utf8')).includes('停止后的隐私正文'))
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('投递失败不写 seen，下一轮可重试', async () => {
  const { base, fish, plugin } = await makeRoots()
  try {
    let batch = [{ msgKey: 'old', senderUid: '222', receiverUid: '111', type: 1, text: '旧', timestamp: testClock - 120_000 }]
    const client = {
      uid: '111',
      async nav() { return { mid: '111' } },
      async relation() { return { attribute: 6 } },
      async getSessions() { return [{ talkerId: '222', displayName: '互关朋友', lastMsg: 'hi', timestamp: testClock }] },
      async fetchMessages() { return batch },
    }
    const ctx = makeCtx()
    let tries = 0
    ctx.sessionController.prompt = async (req) => {
      tries += 1
      if (tries === 1) throw new Error('temporary network error')
      ctx.prompts.push(req)
    }
    const poller = createPoller({ ctx, client, config: makeConfig(fish), log: {}, now })
    await poller.tick()
    advanceClock(15 * 60_000)
    batch = [{ msgKey: 'm-retry', senderUid: '222', receiverUid: '111', type: 1, text: '重试消息', timestamp: testClock }]
    await poller.tick()
    assert.equal(tries, 1)
    assert.equal(ctx.prompts.length, 0)
    assert.ok(!JSON.parse(await readFile(join(plugin, 'state.json'), 'utf8')).seen.includes('m-retry'))
    await poller.tick()
    assert.equal(ctx.prompts.length, 1)
    assert.ok(JSON.parse(await readFile(join(plugin, 'state.json'), 'utf8')).seen.includes('m-retry'))
    await poller.stop()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('读取失败不推进组进度，恢复后仍能收到消息', async () => {
  const { base, fish, plugin } = await makeRoots()
  try {
    let batch = [{ msgKey: 'old', senderUid: '222', receiverUid: '111', type: 1, text: '旧', timestamp: testClock - 120_000 }]
    let fail = false
    const client = {
      uid: '111',
      async nav() { return { mid: '111' } },
      async relation() { return { attribute: 6 } },
      async getSessions() { return [{ talkerId: '222', displayName: '互关朋友', lastMsg: 'hi', timestamp: testClock }] },
      async fetchMessages() {
        if (fail) throw new Error('temporary read error')
        return batch
      },
    }
    const ctx = makeCtx()
    const poller = createPoller({ ctx, client, config: makeConfig(fish), log: {}, now })
    await poller.tick()
    const baseline = JSON.parse(await readFile(join(plugin, 'state.json'), 'utf8')).lastPollByGroup.others
    advanceClock(15 * 60_000)
    batch = [{ msgKey: 'm-after-read', senderUid: '222', receiverUid: '111', type: 1, text: '读取恢复', timestamp: testClock }]
    fail = true
    await poller.tick()
    assert.equal(ctx.prompts.length, 0)
    assert.equal(JSON.parse(await readFile(join(plugin, 'state.json'), 'utf8')).lastPollByGroup.others, baseline)
    fail = false
    await poller.tick()
    assert.equal(ctx.prompts.length, 1)
    assert.match(ctx.prompts[0].content[0].text, /读取恢复/)
    await poller.stop()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('首次读取失败后恢复：不投递启用前历史，但保留启用后的新消息', async () => {
  const { base, fish } = await makeRoots()
  try {
    const startedAt = testClock
    let fail = true
    let batch = [{ msgKey: 'old-before-start', senderUid: '222', receiverUid: '111', type: 1, text: '启用前历史', timestamp: startedAt - 120_000 }]
    const client = {
      uid: '111',
      async nav() { return { mid: '111' } },
      async relation() { return { attribute: 6 } },
      async getSessions() { return [{ talkerId: '222', displayName: '互关朋友', lastMsg: 'hi', timestamp: testClock }] },
      async fetchMessages() {
        if (fail) throw new Error('temporary read error')
        return batch
      },
    }
    const ctx = makeCtx()
    const poller = createPoller({ ctx, client, config: makeConfig(fish), log: {}, now })
    await poller.tick()
    assert.equal(ctx.prompts.length, 0)

    advanceClock(15 * 60_000)
    fail = false
    batch = [
      { msgKey: 'old-before-start', senderUid: '222', receiverUid: '111', type: 1, text: '启用前历史', timestamp: startedAt - 120_000 },
      { msgKey: 'new-after-start', senderUid: '222', receiverUid: '111', type: 1, text: '启用后的新消息', timestamp: testClock },
    ]
    await poller.tick()
    assert.equal(ctx.prompts.length, 1)
    assert.match(ctx.prompts[0].content[0].text, /启用后的新消息/)
    assert.doesNotMatch(ctx.prompts[0].content[0].text, /启用前历史/)
    await poller.stop()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('投递新消息时不持有状态锁，角色可立即调用发送工具', async () => {
  const { base, fish } = await makeRoots()
  try {
    let batch = [{ msgKey: 'old', senderUid: '222', receiverUid: '111', type: 1, text: '旧', timestamp: testClock - 120_000 }]
    const client = {
      uid: '111',
      async nav() { return { mid: '111' } },
      async relation() { return { attribute: 6 } },
      async getSessions() { return [{ talkerId: '222', displayName: '互关朋友', lastMsg: 'hi', timestamp: testClock }] },
      async fetchMessages() { return batch },
    }
    const lock = createStateLock()
    const ctx = makeCtx()
    let lockAcquired = false
    ctx.sessionController.prompt = async (req) => {
      let timer
      await Promise.race([
        lock(async () => { lockAcquired = true }),
        new Promise((resolve) => { timer = setTimeout(resolve, 100) }),
      ])
      clearTimeout(timer)
      ctx.prompts.push(req)
    }
    const poller = createPoller({ ctx, client, config: makeConfig(fish), log: {}, now, withStateLock: lock })
    await poller.tick()
    advanceClock(15 * 60_000)
    batch = [{ msgKey: 'new', senderUid: '222', receiverUid: '111', type: 1, text: '新消息', timestamp: testClock }]
    await poller.tick()
    assert.equal(ctx.prompts.length, 1)
    assert.equal(lockAcquired, true)
    await poller.stop()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('状态快照默认隐藏正文预览，显式开启才包含', async () => {
  const { base, fish, plugin } = await makeRoots()
  try {
    const batch = [{ msgKey: 'secret-1', senderUid: '222', receiverUid: '111', type: 1, text: '这是隐私正文', timestamp: testClock }]
    const client = {
      uid: '111',
      async nav() { return { mid: '111' } },
      async relation() { return { attribute: 6 } },
      async getSessions() { return [{ talkerId: '222', displayName: '互关朋友', lastMsg: '这是隐私正文', timestamp: testClock, lastFromMe: false }] },
      async fetchMessages() { return batch },
    }
    const ctx = makeCtx()
    const poller = createPoller({ ctx, client, config: makeConfig(fish), log: {}, now })
    await poller.tick()
    const raw = await readFile(join(plugin, 'status.json'), 'utf8')
    assert.ok(!raw.includes('这是隐私正文'))
    const snapshot = JSON.parse(raw)
    assert.equal(snapshot.sessions[0].lastReceived.hidden, true)
    assert.equal(snapshot.sessions[0].lastReceived.text, null)
    assert.equal(snapshot.sessions[0].lastMsg, null)

    advanceClock(15 * 60_000)
    const poller2 = createPoller({ ctx, client, config: makeConfig(fish, { showMessagePreviews: true }), log: {}, now })
    await poller2.tick()
    assert.ok((await readFile(join(plugin, 'status.json'), 'utf8')).includes('这是隐私正文'))
    await poller.stop()
    await poller2.stop()
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('开启预览后会补拉被旧快照隐藏的接收方向正文', async () => {
  const { base, fish, plugin } = await makeRoots()
  try {
    const baseTime = testClock
    let fetchCalls = 0
    const batch = [
      { msgKey: 'received-1', senderUid: '222', receiverUid: '111', type: 1, text: '之前收到的正文', timestamp: baseTime },
      { msgKey: 'replied-1', senderUid: '111', receiverUid: '222', type: 1, text: '后来回复的正文', timestamp: baseTime },
    ]
    const client = {
      uid: '111',
      async nav() { return { mid: '111' } },
      async relation() { return { attribute: 6 } },
      async getSessions() {
        return [{
          talkerId: '222',
          displayName: '互关朋友',
          lastMsg: '后来回复的正文',
          timestamp: baseTime,
          unread: 0,
          lastFromMe: true,
        }]
      },
      async fetchMessages() {
        fetchCalls += 1
        return batch
      },
    }
    const ctx = makeCtx()
    const poller = createPoller({
      ctx,
      client,
      config: makeConfig(fish, { othersPollIntervalMin: 1 }),
      log: {},
      now,
    })
    await poller.tick()
    advanceClock(2 * 60_000)
    await poller.tick()
    assert.equal(fetchCalls, 2)

    advanceClock(2 * 60_000)
    const poller2 = createPoller({
      ctx,
      client,
      config: makeConfig(fish, { othersPollIntervalMin: 1, showMessagePreviews: true }),
      log: {},
      now,
    })
    await poller2.tick()

    assert.equal(fetchCalls, 3)
    const snapshot = JSON.parse(await readFile(join(plugin, 'status.json'), 'utf8'))
    assert.equal(snapshot.sessions[0].lastReceived.text, '之前收到的正文')
    assert.equal(snapshot.sessions[0].lastReceived.hidden, undefined)
    assert.equal(snapshot.sessions[0].lastReplied.text, '后来回复的正文')
    assert.equal(snapshot.sessions[0].lastReplied.hidden, undefined)
    await poller.stop()
    await poller2.stop()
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
