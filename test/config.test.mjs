import test from 'node:test'
import assert from 'node:assert/strict'
import { Config, validatePollIntervalMin } from '../index.js'

test('Config schema 填默认值并拒绝超范围值', () => {
  const value = Config({})
  assert.equal(value.enabled, true)
  assert.equal(value.showMessagePreviews, false)
  assert.equal(value.ownerPollIntervalMin, 2)
  assert.equal(value.othersPollIntervalMin, 15)
  assert.equal(value.pollIntervalSec, undefined)
  assert.equal(value.timeout, 30000)
  assert.equal(value.maxDeliverPerDay, 50)
  assert.throws(() => Config({ ownerPollIntervalMin: 0 }), /ownerPollIntervalMin/)
  assert.throws(() => Config({ othersPollIntervalMin: 1441 }), /othersPollIntervalMin/)
  assert.equal(validatePollIntervalMin('2'), 2)
  assert.equal(validatePollIntervalMin(1440), 1440)
  assert.equal(validatePollIntervalMin(0), null)
  assert.equal(validatePollIntervalMin(1.5), null)
})
