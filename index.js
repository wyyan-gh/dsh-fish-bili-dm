/**
 * dsh-fish-bili-dm —— 让大肥鱼收、回 B 站私信。
 *
 * 只做通道：不生成任何一句话，不碰她的人格 / 记忆 / 说话风格。
 * 收：轮询 B 站私信，只投递「主人 + 互关」的新消息，经 dsh-fish 官方桥接契约
 *     的 in-process 路径（dsh-fish/source + sessionController.prompt）送进她的会话。
 * 发：只提供 bili_dm_send 等工具；是否回、回什么，由她自己决定。
 */
import { join } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import Schema from '@deepseek-ai/schemastery'
import { BiliClient } from './lib/bili.js'
import {
  readOwner,
  readState,
  saveState,
  normalizeState,
  readStatus,
  saveStatus,
  hideStatusPreviews,
  createStateLock,
} from './lib/fish.js'
import { createPoller } from './lib/poller.js'
import { registerDmTools } from './lib/tools.js'

export const name = 'dsh-fish-bili-dm'
export const inject = ['sessionController', 'tools']

const DEFAULT_FISH_ROOT = process.env.DSH_FISH_HOME ?? join(homedir(), '.dsh-fish')

export const Config = Schema.object({
  enabled: Schema.boolean().default(true).description('总开关：关闭后停止轮询，也不能发送私信。'),
  showMessagePreviews: Schema.boolean().default(false).description('在状态快照和设置页显示私信正文预览（默认关闭）。'),
  fishRoot: Schema.string().default(DEFAULT_FISH_ROOT).description('dsh-fish 的数据目录（默认 ~/.dsh-fish）。'),
  ownerUid: Schema.string().default('').description('主人的 B 站 UID；留空时从 owner.json 的 mid 读取。'),
  ownerPollIntervalMin: Schema.number().min(1).max(1440).step(1).default(2).description('主人的轮询间隔（分钟）。'),
  othersPollIntervalMin: Schema.number().min(1).max(1440).step(1).default(15).description('其他互关的人的轮询间隔（分钟）。'),
  pollOnStartSec: Schema.number().min(5).max(600).step(1).default(20).description('启动后第一次轮询的延迟（秒）。'),
  maxDeliverPerDay: Schema.number().min(1).max(500).step(1).default(50).description('每天最多投递多少条私信。'),
  maxPerSenderPerHour: Schema.number().min(1).max(20).step(1).default(2).description('同一个人每小时最多投递几条。'),
  maxSendPerDay: Schema.number().min(1).max(100).step(1).default(10).description('每天最多发送多少条。'),
  minSendIntervalSec: Schema.number().min(3).max(600).step(1).default(10).description('给同一个人两次发送的最小间隔（秒）。'),
  timeout: Schema.number().min(5000).max(120000).step(1000).default(30000).description('B 站接口请求超时（毫秒）。'),
})

function normalizeConfig(c = {}) {
  return {
    enabled: c.enabled !== false,
    showMessagePreviews: c.showMessagePreviews === true,
    fishRoot: String(c.fishRoot ?? DEFAULT_FISH_ROOT),
    ownerUid: String(c.ownerUid ?? '').trim(),
    ownerPollIntervalMin: Number(c.ownerPollIntervalMin ?? 2),
    othersPollIntervalMin: Number(c.othersPollIntervalMin ?? 15),
    pollOnStartSec: Number(c.pollOnStartSec ?? 20),
    maxDeliverPerDay: Number(c.maxDeliverPerDay ?? 50),
    maxPerSenderPerHour: Number(c.maxPerSenderPerHour ?? 2),
    maxSendPerDay: Number(c.maxSendPerDay ?? 10),
    minSendIntervalSec: Number(c.minSendIntervalSec ?? 10),
    timeout: Number(c.timeout ?? 30000),
  }
}

export function validatePollIntervalMin(v) {
  const n = Number(v)
  return Number.isInteger(n) && n >= 1 && n <= 1440 ? n : null
}

export function apply(ctx, rawConfig = {}) {
  const config = normalizeConfig(rawConfig)
  const log = {
    info: (m) => ctx.logger?.info?.(m),
    warn: (m) => ctx.logger?.warn?.(m),
  }

  let client = null
  let poller = null
  let disposed = false
  let statePromise = readState()
  const withStateLock = createStateLock()

  const getState = async () => {
    const s = await statePromise
    return s
  }
  const save = async (s) => {
    const next = normalizeState(s)
    statePromise = Promise.resolve(next)
    await saveState(next)
  }

  // 工具同步注册，执行时再要求 client 就绪。
  const disposeTools = registerDmTools(ctx, {
    getClient: () => client,
    config,
    getState,
    saveState: save,
    log,
    withStateLock,
  })

  // 设置页「B 站私信桥」那一节的只读状态接口（同源 fetch）。
  const webServer = ctx.get?.('webServer') ?? ctx.webServer
  if (webServer?.register) {
    try {
      const d = webServer.register({
        kind: 'exact',
        path: '/dsh-fish-bili-dm/status',
        auth: 'required',
        handler: async (_req, res) => {
          const current = await readStatus()
          const s = config.showMessagePreviews ? current : hideStatusPreviews(current)
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
          res.end(JSON.stringify(s ?? { ok: false, lastError: '还没有状态快照' }))
        },
      })
      if (typeof ctx.effect === 'function') {
        ctx.effect(() => () => { try { typeof d === 'function' ? d() : d?.dispose?.() } catch { /* ignore */ } }, 'dsh-fish-bili-dm.status-route')
      }
    } catch (err) {
      log.warn(`[bili-dm] 状态路由注册失败：${String(err?.message ?? err).slice(0, 160)}`)
    }
    try {
      const d = webServer.register({
        kind: 'exact',
        path: '/dsh-fish-bili-dm/config',
        auth: 'required',
        handler: async (req, res) => {
          const send = (code, payload) => {
            res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
            res.end(JSON.stringify(payload))
          }
          const now = { ownerPollIntervalMin: config.ownerPollIntervalMin, othersPollIntervalMin: config.othersPollIntervalMin }
          if (req.method === 'GET') return send(200, { ok: true, ...now })
          if (req.method !== 'POST') return send(405, { ok: false, error: 'method not allowed' })
          let data
          try {
            const chunks = []
            for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
            data = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
          } catch {
            return send(400, { ok: false, error: '请求体不是 JSON' })
          }
          const nextOwner = data?.ownerPollIntervalMin === undefined ? now.ownerPollIntervalMin : validatePollIntervalMin(data.ownerPollIntervalMin)
          const nextOthers = data?.othersPollIntervalMin === undefined ? now.othersPollIntervalMin : validatePollIntervalMin(data.othersPollIntervalMin)
          if (nextOwner === null || nextOthers === null) return send(400, { ok: false, error: '轮询间隔必须是 1–1440 的整数分钟' })
          const editor = ctx.get?.('configEditor')
          const entry = ctx.fiber?.entry
          if (!editor || !entry) return send(500, { ok: false, error: '当前 profile 没有可用的配置编辑器' })
          try {
            await editor.edit(entry, (current) => ({ ...current, ownerPollIntervalMin: nextOwner, othersPollIntervalMin: nextOthers }))
            return send(200, { ok: true, ownerPollIntervalMin: nextOwner, othersPollIntervalMin: nextOthers })
          } catch (err) {
            return send(500, { ok: false, error: String(err?.message ?? err).slice(0, 200) })
          }
        },
      })
      if (typeof ctx.effect === 'function') {
        ctx.effect(() => () => { try { typeof d === 'function' ? d() : d?.dispose?.() } catch { /* ignore */ } }, 'dsh-fish-bili-dm.config-route')
      }
    } catch (err) {
      log.warn(`[bili-dm] 配置路由注册失败：${String(err?.message ?? err).slice(0, 160)}`)
    }
  }

  const boot = async () => {
    try {
      if (!config.showMessagePreviews) {
        try {
          const current = await readStatus()
          const safe = hideStatusPreviews(current)
          if (current && JSON.stringify(safe) !== JSON.stringify(current)) await saveStatus(safe)
        } catch (err) {
          log.warn(`[bili-dm] 清理旧状态预览失败：${String(err?.message ?? err).slice(0, 120)}`)
        }
      }
      if (!config.enabled) {
        log.info('[bili-dm] 已关闭（enabled=false），不启动轮询')
        return
      }
      const owner = await readOwner(config.fishRoot)
      if (!owner) {
        log.warn('[bili-dm] 没找到 ~/.dsh-fish/owner.json（B 站登录），插件待命')
        return
      }
      if (!config.ownerUid) config.ownerUid = owner.ownerUid

      await withStateLock(async () => {
        const st = await getState()
        if (!st.devId) {
          st.devId = randomUUID()
          await save(st)
        }
      })

      client = new BiliClient({
        cookies: owner.cookies,
        uid: owner.mid,
        timeout: config.timeout,
        devId: (await getState()).devId,
      })
      try {
        const me = await client.nav()
        log.info(`[bili-dm] 已连接 B 站账号 uid=${me.mid}`)
      } catch (err) {
        log.warn(`[bili-dm] 登录态检查失败：${err?.code ?? err?.message ?? 'UNKNOWN'}`)
      }
      if (disposed) return
      poller = createPoller({ ctx, client, config, log, getState, saveState: save, withStateLock })
      poller.start()
      log.info(`[bili-dm] 私信轮询已启动（主人每 ${config.ownerPollIntervalMin} 分钟，其他互关每 ${config.othersPollIntervalMin} 分钟）`)
    } catch (err) {
      log.warn(`[bili-dm] 启动失败：${String(err?.message ?? err).slice(0, 160)}`)
    }
  }
  void boot()

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => {
      disposed = true
      poller?.stop()
      disposeTools()
    }, 'dsh-fish-bili-dm')
  }
}
