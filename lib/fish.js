/**
 * fish.js —— 读 dsh-fish 的家（只读）与本插件自己的状态（可写）。
 *
 * 重要边界：这里只读取 ~/.dsh-fish 下的 owner.json / home.json / config.json，
 * 从不改写、复制或记录 cookie 原文。插件自己的状态落在 ~/.dsh-fish-bili-dm/。
 */
import { readFile, writeFile, mkdir, rename, rm } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'

export function fishRoot() {
  return process.env.DSH_FISH_HOME || join(homedir(), '.dsh-fish')
}

export function pluginRoot() {
  return process.env.DSH_FISH_BILI_DM_HOME || join(homedir(), '.dsh-fish-bili-dm')
}

export async function readJson(file, fallback = null) {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch {
    return fallback
  }
}

export async function writeJson(file, value) {
  const text = JSON.stringify(value, null, 2)
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`
  try {
    await writeFile(tmp, text, 'utf8')
    await rename(tmp, file)
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => {})
    throw err
  }
}

export function parseCookie(raw) {
  const out = {}
  for (const part of String(raw ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i <= 0) continue
    const k = part.slice(0, i).trim()
    const v = part.slice(i + 1).trim()
    if (k) out[k] = v
  }
  return out
}

/**
 * 读她的 B 站登录态。没登录 / 文件坏了都返回 null。
 * 返回值里带 cookie 的键值表，但调用方绝不可把它写进日志。
 */
export async function readOwner(root = fishRoot()) {
  const o = await readJson(join(root, 'owner.json'))
  if (!o || !o.cookie) return null
  const cookies = parseCookie(o.cookie)
  // owner.json 的顶层 mid 是「主人」的 UID；真正登录的账号在 account.mid /
  // cookie 的 DedeUserID 里（大肥鱼自己的号）。两个不是一回事。
  const accountMid = String(o.account?.mid ?? cookies.DedeUserID ?? o.mid ?? '').trim()
  const ownerMid = String(o.mid ?? '').trim()
  if (!accountMid) return null
  return {
    mid: accountMid,
    ownerUid: ownerMid,
    nickname: String(o.account?.name ?? o.nickname ?? '').trim(),
    cookies,
    hasCsrf: Boolean(cookies.bili_jct),
  }
}

/** 她住的那条会话（home.json）。找不到就 null。 */
export async function readHome(root = fishRoot()) {
  const h = await readJson(join(root, 'home.json'))
  const sessionId = String(h?.sessionId ?? '').trim()
  if (!sessionId) return null
  return { sessionId, wsId: String(h?.wsId ?? '') }
}

export async function readFishConfig(root = fishRoot()) {
  return (await readJson(join(root, 'config.json'), {})) ?? {}
}

export function normalizeState(s) {
  return {
    seen: Array.isArray(s?.seen)
      ? s.seen
          .map(String)
          .map((key) => (/^\d+:\d+:/.test(key) ? `legacy:${createHash('sha256').update(key).digest('hex')}` : key))
          .slice(-3000)
      : [],
    lastPollAt: Number(s?.lastPollAt) || 0,
    lastPollByGroup: {
      owner: Number(s?.lastPollByGroup?.owner ?? s?.lastPollAt) || 0,
      others: Number(s?.lastPollByGroup?.others ?? s?.lastPollAt) || 0,
    },
    day: String(s?.day ?? ''),
    startedAt: Number(s?.startedAt) || 0,
    deliveredToday: Number(s?.deliveredToday) || 0,
    sentToday: Number(s?.sentToday) || 0,
    lastSendAt: Number(s?.lastSendAt) || 0,
    lastSendByTalker:
      s && typeof s.lastSendByTalker === 'object' && s.lastSendByTalker ? s.lastSendByTalker : {},
    perSender: s && typeof s.perSender === 'object' && s.perSender ? s.perSender : {},
    devId: String(s?.devId ?? ''),
  }
}

export async function readState() {
  return normalizeState(await readJson(join(pluginRoot(), 'state.json'), null))
}

export async function saveState(s) {
  await writeJson(join(pluginRoot(), 'state.json'), s)
}

/** 给图形面板读的状态快照（只写摘要，不写 cookie/正文全文）。 */
export async function saveStatus(s) {
  await writeJson(join(pluginRoot(), 'status.json'), s)
}

export async function readStatus() {
  return await readJson(join(pluginRoot(), 'status.json'), null)
}

/** 隐藏状态快照里的私信正文，保留“这里有消息”的结构供界面显示占位文字。 */
export function hideStatusPreviews(status) {
  if (!status || !Array.isArray(status.sessions)) return status
  const hidden = (item) => (item ? { ...item, text: null, hidden: true } : null)
  return {
    ...status,
    sessions: status.sessions.map((session) => ({
      ...session,
      lastMsg: null,
      lastReceived: hidden(session.lastReceived),
      lastReplied: hidden(session.lastReplied),
    })),
  }
}

/** 把 state 的读-改-写串行化，避免轮询与工具并发互相覆盖。 */
export function createStateLock() {
  let tail = Promise.resolve()
  return (fn) => {
    const run = tail.then(fn, fn)
    tail = run.then(() => undefined, () => undefined)
    return run
  }
}

/** 本地时区的 YYYY-MM-DD（不依赖 locale 实现）。 */
export function todayKey(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
