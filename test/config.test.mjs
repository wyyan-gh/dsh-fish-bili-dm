import test from 'node:test'
import assert from 'node:assert/strict'
import { Config, validateEditableConfig, validatePollIntervalMin } from '../index.js'

test('Config schema 填默认值并拒绝超范围值', () => {
  const value = Config({})
  assert.equal(value.enabled, true)
  assert.equal(value.receiveEnabled, true)
  assert.equal(value.sendEnabled, true)
  assert.equal(value.showMessagePreviews, false)
  assert.equal(value.ownerPollIntervalMin, 2)
  assert.equal(value.othersPollIntervalMin, 15)
  assert.equal(value.pollIntervalSec, undefined)
  assert.equal(value.timeout, 30000)
  assert.equal(value.maxDeliverPerDay, 50)
  assert.throws(() => Config({ ownerPollIntervalMin: 0 }), /ownerPollIntervalMin/)
  assert.throws(() => Config({ othersPollIntervalMin: 1441 }), /othersPollIntervalMin/)
  assert.equal(Config({ receiveEnabled: false, sendEnabled: false }).receiveEnabled, false)
  assert.equal(Config({ receiveEnabled: false, sendEnabled: false }).sendEnabled, false)
  assert.equal(validatePollIntervalMin('2'), 2)
  assert.equal(validatePollIntervalMin(1440), 1440)
  assert.equal(validatePollIntervalMin(0), null)
  assert.equal(validatePollIntervalMin(1.5), null)
})

test('设置页只更新允许编辑的开关并拒绝错误类型', () => {
  const current = {
    ownerPollIntervalMin: 2,
    othersPollIntervalMin: 15,
    receiveEnabled: true,
    sendEnabled: true,
    showMessagePreviews: false,
  }
  const ok = validateEditableConfig(current, {
    ownerPollIntervalMin: '5',
    receiveEnabled: false,
    sendEnabled: false,
    showMessagePreviews: true,
  })
  assert.equal(ok.ok, true)
  assert.deepEqual(ok.value, {
    ownerPollIntervalMin: 5,
    othersPollIntervalMin: 15,
    receiveEnabled: false,
    sendEnabled: false,
    showMessagePreviews: true,
  })
  assert.equal(validateEditableConfig(current, { sendEnabled: 'false' }).ok, false)
  assert.equal(validateEditableConfig(current, { ownerPollIntervalMin: 0 }).ok, false)
})
