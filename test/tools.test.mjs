import test from 'node:test'
import assert from 'node:assert/strict'
import { registerDmTools } from '../lib/tools.js'
import { todayKey } from '../lib/fish.js'

function makeCtx() {
  const defs = new Map()
  return {
    defs,
    tools: {
      register(def) {
        defs.set(def.name, def)
        return () => defs.delete(def.name)
      },
    },
  }
}

function makeConfig(overrides = {}) {
  return {
    enabled: true,
    ownerUid: '111',
    maxSendPerDay: 10,
    minSendIntervalSec: 10,
    ...overrides,
  }
}

test('bili_dm_send 拒绝非互关的人', async () => {
  const ctx = makeCtx()
  const client = {
    uid: '111',
    async relation() {
      return { attribute: 2 }
    },
    async sendMsg() {
      throw new Error('should not send')
    },
  }
  const state = { day: '', deliveredToday: 0, sentToday: 0, lastSendAt: 0, perSender: {} }
  registerDmTools(ctx, {
    getClient: () => client,
    config: makeConfig(),
    getState: async () => state,
    saveState: async () => {},
    log: {},
  })
  const out = await ctx.defs.get('bili_dm_send').execute({ talkerId: '222', text: '你好' })
  assert.equal(out.ok, false)
  assert.match(out.note, /不是互关/)
})

test('bili_dm_send 给互关的人发送并脱敏', async () => {
  const ctx = makeCtx()
  let sent = ''
  const client = {
    uid: '111',
    async fetchMessages() {
      return [{ msgKey: 'old' }]
    },
    async getSessions() {
      throw new Error('should not list recent sessions')
    },
    async relation() {
      return { attribute: 6 }
    },
    async sendMsg(_uid, text) {
      sent = text
      return { msgKey: 'k' }
    },
  }
  const state = { day: '', deliveredToday: 0, sentToday: 0, lastSendAt: 0, perSender: {} }
  registerDmTools(ctx, {
    getClient: () => client,
    config: makeConfig(),
    getState: async () => state,
    saveState: async () => {},
    log: {},
  })
  const out = await ctx.defs.get('bili_dm_send').execute({
    talkerId: '222',
    text: '我在 C:\\Users\\YAn\\.dsh-fish 这里',
  })
  assert.equal(out.ok, true)
  assert.ok(!sent.includes('C:\\Users'))
  assert.ok(sent.includes('[路径]'))
})

test('bili_dm_send 每日限额', async () => {
  const ctx = makeCtx()
  const client = {
    uid: '111',
    async fetchMessages() {
      return [{ msgKey: 'old' }]
    },
    async relation() {
      return { attribute: 6 }
    },
    async sendMsg() {
      throw new Error('should not send')
    },
  }
  const state = { day: todayKey(), deliveredToday: 0, sentToday: 10, lastSendAt: 0, perSender: {} }
  registerDmTools(ctx, {
    getClient: () => client,
    config: makeConfig({ maxSendPerDay: 10 }),
    getState: async () => state,
    saveState: async () => {},
    log: {},
  })
  const out = await ctx.defs.get('bili_dm_send').execute({ talkerId: '222', text: '你好' })
  assert.equal(out.ok, false)
  assert.match(out.note, /今天发得够多了/)
})

test('冷却按人算：刚回完 A，立刻回 B 不会被拦', async () => {
  const ctx = makeCtx()
  let sentTo = ''
  const client = {
    uid: '111',
    async fetchMessages() {
      return [{ msgKey: 'old' }]
    },
    async relation() {
      return { attribute: 6 }
    },
    async sendMsg(uid) {
      sentTo = uid
      return { msgKey: 'k' }
    },
  }
  const state = {
    day: todayKey(),
    deliveredToday: 0,
    sentToday: 1,
    lastSendAt: Date.now(),
    lastSendByTalker: { '222': Date.now() },
    perSender: {},
  }
  registerDmTools(ctx, {
    getClient: () => client,
    config: makeConfig({ minSendIntervalSec: 10 }),
    getState: async () => state,
    saveState: async () => {},
    log: {},
  })
  const out = await ctx.defs.get('bili_dm_send').execute({ talkerId: '333', text: '回别人' })
  assert.equal(out.ok, true)
  assert.equal(sentTo, '333')
})

test('bili_dm_send 没有历史会话时拒绝发送', async () => {
  const ctx = makeCtx()
  const client = {
    uid: '111',
    async relation() {
      return { attribute: 6 }
    },
    async fetchMessages() {
      return []
    },
    async sendMsg() {
      throw new Error('should not send')
    },
  }
  const state = { day: '', deliveredToday: 0, sentToday: 0, lastSendAt: 0, perSender: {} }
  registerDmTools(ctx, {
    getClient: () => client,
    config: makeConfig(),
    getState: async () => state,
    saveState: async () => {},
    log: {},
  })
  const out = await ctx.defs.get('bili_dm_send').execute({ talkerId: '222', text: '你好' })
  assert.equal(out.ok, false)
  assert.match(out.note, /没有私信往来/)
})

test('enabled=false 时三个工具都不访问接口并给出中文提示', async () => {
  const ctx = makeCtx()
  let calls = 0
  const client = new Proxy({}, { get: () => async () => { calls += 1; throw new Error('should not access') } })
  registerDmTools(ctx, {
    getClient: () => client,
    config: makeConfig({ enabled: false }),
    getState: async () => ({}),
    saveState: async () => {},
    log: {},
  })
  for (const [name, args] of [['bili_dm_send', { talkerId: '222', text: '你好' }], ['bili_dm_list', {}], ['bili_dm_read', { talkerId: '222' }]]) {
    const out = await ctx.defs.get(name).execute(args)
    assert.equal(out.ok, false)
    assert.match(out.note, /插件已关闭/)
  }
  assert.equal(calls, 0)
})

test('sendEnabled=false 只暂停发送，不访问发送接口', async () => {
  const ctx = makeCtx()
  let calls = 0
  const client = new Proxy({}, { get: () => async () => { calls += 1; throw new Error('should not access') } })
  registerDmTools(ctx, {
    getClient: () => client,
    config: makeConfig({ sendEnabled: false }),
    getState: async () => ({}),
    saveState: async () => {},
    log: {},
  })
  const out = await ctx.defs.get('bili_dm_send').execute({ talkerId: '222', text: '你好' })
  assert.equal(out.ok, false)
  assert.match(out.note, /发送已暂停/)
  assert.equal(calls, 0)
})
