import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'

function makeResponse() {
  return {
    code: 0,
    body: null,
    writeHead(code) {
      this.code = code
    },
    end(chunk) {
      const raw = String(chunk ?? '')
      this.body = raw ? JSON.parse(raw) : null
    },
  }
}

function makeRequest(method, body) {
  const req = { method }
  if (body !== undefined) {
    req[Symbol.asyncIterator] = async function* () {
      yield Buffer.from(JSON.stringify(body))
    }
  }
  return req
}

test('受保护路由可读取和保存开关，并拒绝非布尔值', async () => {
  const base = await mkdtemp(join(tmpdir(), 'bili-dm-routes-'))
  const oldFishHome = process.env.DSH_FISH_HOME
  const oldPluginHome = process.env.DSH_FISH_BILI_DM_HOME
  const routes = new Map()
  const disposers = []
  let savedConfig = { enabled: false }
  let editCount = 0
  try {
    process.env.DSH_FISH_HOME = join(base, 'fish')
    process.env.DSH_FISH_BILI_DM_HOME = join(base, 'plugin')
    const ctx = {
      logger: { info() {}, warn() {} },
      fiber: { entry: { id: 'entry' } },
      tools: { register: () => () => {} },
      webServer: {
        register(route) {
          routes.set(route.path, route.handler)
          return () => routes.delete(route.path)
        },
      },
      get(name) {
        if (name !== 'configEditor') return undefined
        return {
          async edit(entry, update) {
            assert.equal(entry, ctx.fiber.entry)
            editCount += 1
            savedConfig = update(savedConfig)
          },
        }
      },
      effect(factory) {
        const dispose = factory()
        if (typeof dispose === 'function') disposers.push(dispose)
      },
    }
    apply(ctx, {
      enabled: false,
      receiveEnabled: true,
      sendEnabled: true,
      showMessagePreviews: false,
      ownerPollIntervalMin: 2,
      othersPollIntervalMin: 15,
    })
    await new Promise((resolve) => setTimeout(resolve, 0))

    const statusRes = makeResponse()
    await routes.get('/dsh-fish-bili-dm/status')(makeRequest('GET'), statusRes)
    assert.equal(statusRes.code, 200)
    assert.deepEqual(statusRes.body.controls, { enabled: false, receiveEnabled: true, sendEnabled: true })

    const configRes = makeResponse()
    await routes.get('/dsh-fish-bili-dm/config')(makeRequest('GET'), configRes)
    assert.equal(configRes.code, 200)
    assert.equal(configRes.body.receiveEnabled, true)
    assert.equal(configRes.body.sendEnabled, true)

    const saveRes = makeResponse()
    await routes.get('/dsh-fish-bili-dm/config')(makeRequest('POST', {
      receiveEnabled: false,
      sendEnabled: false,
      showMessagePreviews: true,
      ownerPollIntervalMin: 5,
    }), saveRes)
    assert.equal(saveRes.code, 200)
    assert.equal(editCount, 1)
    assert.equal(savedConfig.receiveEnabled, false)
    assert.equal(savedConfig.sendEnabled, false)
    assert.equal(savedConfig.showMessagePreviews, true)
    assert.equal(savedConfig.ownerPollIntervalMin, 5)
    assert.equal(savedConfig.othersPollIntervalMin, 15)

    const badRes = makeResponse()
    await routes.get('/dsh-fish-bili-dm/config')(makeRequest('POST', { sendEnabled: 'false' }), badRes)
    assert.equal(badRes.code, 400)
    assert.equal(editCount, 1)

    const checkRes = makeResponse()
    await routes.get('/dsh-fish-bili-dm/check')(makeRequest('POST'), checkRes)
    assert.equal(checkRes.code, 409)
    assert.match(checkRes.body.error, /总开关/)
  } finally {
    for (const dispose of disposers) dispose()
    if (oldFishHome === undefined) delete process.env.DSH_FISH_HOME
    else process.env.DSH_FISH_HOME = oldFishHome
    if (oldPluginHome === undefined) delete process.env.DSH_FISH_BILI_DM_HOME
    else process.env.DSH_FISH_BILI_DM_HOME = oldPluginHome
    await rm(base, { recursive: true, force: true })
  }
})
