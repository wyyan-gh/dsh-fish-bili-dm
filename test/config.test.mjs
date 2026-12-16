import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

test('Config schema 填默认值并拒绝超范围值', { skip: !process.env.DSH_INSTALL_DIR }, async () => {
  const { registerHooks } = await import('node:module')
  const schemaPath = path.join(path.dirname(process.env.DSH_INSTALL_DIR), 'schemastery', 'lib', 'index.mjs')
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === '@deepseek-ai/schemastery') return { url: pathToFileURL(schemaPath).href, shortCircuit: true }
      return nextResolve(specifier, context)
    },
  })
  const { Config, validatePollIntervalMin } = await import('../index.js')
  const value = Config({})
  assert.equal(value.enabled, true)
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
