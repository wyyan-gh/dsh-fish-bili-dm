import test from 'node:test'
import assert from 'node:assert/strict'
import { previewOf, applyLatestMessage } from '../lib/poller.js'

test('previewOf 分别给出最近收到与最近回复的消息', () => {
  const messages = [
    { senderUid: '123', type: 1, text: '旧的收到', timestamp: 1 },
    { senderUid: '999', type: 1, text: '她回了', timestamp: 2 },
    { senderUid: '123', type: 1, text: '新的收到', timestamp: 3 },
    { senderUid: '123', type: 2, text: '（图片）', timestamp: 4 },
  ]
  const preview = previewOf(messages, '999')
  assert.equal(preview.lastReceived.text, '新的收到')
  assert.equal(preview.lastReplied.text, '她回了')
})

test('previewOf 没有某方向时返回 null', () => {
  const receivedOnly = previewOf([{ senderUid: '123', type: 1, text: '你好', timestamp: 1 }], '999')
  assert.equal(receivedOnly.lastReceived.text, '你好')
  assert.equal(receivedOnly.lastReplied, null)
})

test('previewOf 忽略 since 之前的启用前历史', () => {
  const messages = [
    { senderUid: '123', type: 1, text: '启用前的旧消息', timestamp: 10 },
    { senderUid: '123', type: 1, text: '启用后的新消息', timestamp: 30 },
  ]
  const preview = previewOf(messages, '999', 20)
  assert.equal(preview.lastReceived.text, '启用后的新消息')
})

test('applyLatestMessage 用更新的 lastMsg 修正对应方向', () => {
  const preview = {
    lastReceived: { text: '[打call][打call][打call]最近在忙啥呢', timestamp: 100 },
    lastReplied: { text: '嗯，回来了。谢谢你还惦记着。', timestamp: 50 },
  }
  const next = applyLatestMessage(preview, '没忙什么大事。', 200, true)
  assert.equal(next.lastReplied.text, '没忙什么大事。')
  assert.equal(next.lastReceived.text, '[打call][打call][打call]最近在忙啥呢')
})
