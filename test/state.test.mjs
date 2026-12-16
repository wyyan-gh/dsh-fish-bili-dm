import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStateLock, hideStatusPreviews, normalizeState, writeJson } from '../lib/fish.js'

test('createStateLock 串行化并发读改写，不互相覆盖', async () => {
  const lock = createStateLock()
  let state = { a: 0, b: 0 }
  const bump = (key) => lock(async () => {
    const next = { ...state }
    await new Promise((r) => setTimeout(r, 10))
    next[key] += 1
    state = next
  })
  await Promise.all([bump('a'), bump('b')])
  assert.deepEqual(state, { a: 1, b: 1 })
})

test('writeJson 用临时文件原子替换，失败不破坏旧文件', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bili-dm-state-'))
  try {
    const file = join(dir, 'state.json')
    await writeJson(file, { old: true })
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { old: true })
    assert.deepEqual(await readdir(dir), ['state.json'])

    await assert.rejects(() => writeJson(file, { n: 1n }))
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { old: true })
    assert.deepEqual(await readdir(dir), ['state.json'])

    await writeJson(file, { n: 1 })
    assert.equal(JSON.parse(await readFile(file, 'utf8')).n, 1)
    assert.deepEqual(await readdir(dir), ['state.json'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('normalizeState 清理旧版去重键里的私信正文', () => {
  const state = normalizeState({ seen: ['123:456:这是私信正文', 'normal-key'] })
  assert.match(state.seen[0], /^legacy:[a-f0-9]{64}$/)
  assert.ok(!state.seen[0].includes('私信正文'))
  assert.equal(state.seen[1], 'normal-key')
})

test('hideStatusPreviews 保留消息结构但移除正文', () => {
  const status = {
    sessions: [{
      talkerId: '222',
      lastMsg: '私信正文',
      lastReceived: { text: '收到的正文', timestamp: 1 },
      lastReplied: null,
    }],
  }
  const safe = hideStatusPreviews(status)
  assert.equal(safe.sessions[0].lastMsg, null)
  assert.deepEqual(safe.sessions[0].lastReceived, { text: null, hidden: true, timestamp: 1 })
  assert.equal(safe.sessions[0].lastReplied, null)
  assert.equal(status.sessions[0].lastMsg, '私信正文')
})
