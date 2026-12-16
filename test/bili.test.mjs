import test from 'node:test'
import assert from 'node:assert/strict'
import { BiliClient, isSystemNotice } from '../lib/bili.js'

test('getSessions 过滤系统通知会话，只留真正私信', async () => {
  const client = new BiliClient({ uid: '999' })
  client.request = async () => ({
    session_list: [
      {
        talker_id: 123,
        session_type: 1,
        system_msg_type: 0,
        unread_count: 1,
        last_msg: { msg_type: 1, content: JSON.stringify({ content: '你好' }), timestamp: 10 },
      },
      {
        talker_id: 456,
        session_type: 1,
        system_msg_type: 0,
        unread_count: 0,
        last_msg: { sender_uid: '999', msg_type: 1, content: JSON.stringify({ content: '我回复了' }), timestamp: 40 },
      },
      {
        talker_id: 844424930131965,
        session_type: 1,
        system_msg_type: 7,
        last_msg: { msg_type: 10, content: JSON.stringify({ title: '大会员服务开通成功通知' }), timestamp: 20 },
      },
      {
        talker_id: 844424930131964,
        session_type: 1,
        system_msg_type: 0,
        last_msg: { msg_type: 10, content: JSON.stringify({ title: '登录操作通知' }), timestamp: 30 },
      },
    ],
  })
  const rows = await client.getSessions(20)
  assert.deepEqual(rows.map((x) => x.talkerId), ['123', '456'])
  assert.equal(rows[0].lastMsg, '你好')
  assert.equal(rows[0].lastFromMe, false)
  assert.equal(rows[1].lastFromMe, true)
})

test('isSystemNotice 按 system_msg_type 或 msg_type=10 判定', () => {
  assert.equal(isSystemNotice({ system_msg_type: 7, last_msg: { msg_type: 1 } }), true)
  assert.equal(isSystemNotice({ system_msg_type: 0, last_msg: { msg_type: 10 } }), true)
  assert.equal(isSystemNotice({ system_msg_type: 0, last_msg: { msg_type: 1 } }), false)
})
