import test from 'node:test'
import assert from 'node:assert/strict'
import { sanitizeIncoming, sanitizeOutgoing, isMutual, relationLabel } from '../lib/guard.js'

test('入站：去掉控制字符、压掉多余空白、超长截断', () => {
  assert.equal(sanitizeIncoming('  你好\u0000\u0007世界  '), '你好世界')
  const long = 'a'.repeat(1200)
  const out = sanitizeIncoming(long, 1000)
  assert.equal(out.length, 1000)
  assert.ok(out.endsWith('…'))
})

test('出站：抹掉 Windows / POSIX 路径与凭据样式', () => {
  const out = sanitizeOutgoing('我在 C:\\Users\\YAn\\.dsh-fish\\home 看到 SESSDATA=abc123; bili_jct=xyz')
  assert.ok(!out.includes('C:\\Users'))
  assert.ok(!out.includes('abc123'))
  assert.ok(!out.includes('xyz'))
  assert.ok(out.includes('[路径]'))
  assert.ok(out.includes('[已抹掉]'))
})

test('互关：attribute 6 才算互关', () => {
  assert.equal(isMutual(6), true)
  assert.equal(isMutual(7), true)
  assert.equal(isMutual(2), false)
  assert.equal(isMutual(1), false)
  assert.equal(isMutual(0), false)
})

test('关系标签', () => {
  assert.equal(relationLabel(6), 'mutual')
  assert.equal(relationLabel(2), 'other')
  assert.equal(relationLabel(0, true), 'owner')
})
