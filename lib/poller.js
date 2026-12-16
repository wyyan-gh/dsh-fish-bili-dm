/**
 * poller.js —— 轮询 B 站私信，把主人 / 互关的人的新消息投进她的会话。
 *
 * 投递走 dsh-fish 官方桥接契约里的 in-process 路径：
 *   1. ctx.emit('dsh-fish/source', { rpcId, scene:'private', guest, speakerId, speakerName })
 *   2. sessionController.prompt({ requestId: rpcId, sessionId: home.sessionId, mode:'queue', content })
 * 这样 fish 会把陌生人按“外客”处理：不算主人来过、不涨轮数、不触发换房。
 */
import { readHome, readFishConfig, readState, saveState, saveStatus, readStatus, todayKey } from './fish.js'
import { isMutual, sanitizeIncoming } from './guard.js'
import { createHash } from 'node:crypto'

const RELATION_TTL_MS = 10 * 60_000
const HEARTBEAT_MS = 60_000

function messageKey(talkerId, message) {
  const explicit = String(message?.msgKey ?? '').trim()
  if (explicit) return explicit
  const material = JSON.stringify([
    String(talkerId ?? ''),
    String(message?.senderUid ?? ''),
    Number(message?.type ?? 0),
    Number(message?.timestamp ?? 0),
    String(message?.text ?? ''),
  ])
  return `h:${createHash('sha256').update(material).digest('hex')}`
}

/** 从 B 站消息里取最近一条收到的和最近一条本账号发出的；供设置页区分方向。 */
export function previewOf(messages, selfUid, since = 0) {
  let lastReceived = null
  let lastReplied = null
  for (const m of messages ?? []) {
    if (!m || Number(m.type) !== 1) continue
    const text = sanitizeIncoming(m.text, 240)
    if (!text) continue
    const entry = { text, timestamp: Number(m.timestamp) || 0 }
    if (since > 0 && entry.timestamp > 0 && entry.timestamp < since) continue
    if (String(m.senderUid ?? '') === String(selfUid ?? '')) {
      if (!lastReplied || entry.timestamp >= lastReplied.timestamp) lastReplied = entry
    } else if (!lastReceived || entry.timestamp >= lastReceived.timestamp) {
      lastReceived = entry
    }
  }
  return { lastReceived, lastReplied }
}

/** 用 getSessions 的 lastMsg 兜正预览：它比缓存新时，同步到对应方向。 */
export function applyLatestMessage(preview, lastMsg, timestamp, fromMe) {
  const next = { lastReceived: preview?.lastReceived ?? null, lastReplied: preview?.lastReplied ?? null }
  if (!lastMsg) return next
  const latest = { text: sanitizeIncoming(lastMsg, 240), timestamp: Number(timestamp) || 0 }
  const key = fromMe === true ? 'lastReplied' : 'lastReceived'
  const cur = next[key]
  if (!cur || latest.timestamp >= (cur.timestamp || 0)) next[key] = latest
  return next
}

export function createPoller({ ctx, client, config, log, now = () => Date.now(), getState: sharedGet, saveState: sharedSave, withStateLock = (fn) => fn() }) {
  let timer = null
  let firstTimer = null
  let stopped = false
  let running = false
  let state = null
  let statePromise = null
  const relationCache = new Map()
  const previewCache = new Map()
  let previewCacheLoaded = false
  let backoffUntil = 0

  async function getState() {
    if (typeof sharedGet === 'function') return sharedGet()
    if (!statePromise) {
      statePromise = readState().then((s) => {
        state = s
        return s
      })
    }
    if (state) return state
    return statePromise
  }

  async function persist(next) {
    if (typeof sharedSave === 'function') {
      await sharedSave(next)
      return
    }
    state = next
    statePromise = Promise.resolve(next)
    await saveState(next)
  }

  async function ensurePreviewCacheLoaded() {
    if (previewCacheLoaded) return
    previewCacheLoaded = true
    const prev = await readStatus()
    for (const x of prev?.sessions ?? []) {
      previewCache.set(x.talkerId, { lastReceived: x.lastReceived ?? null, lastReplied: x.lastReplied ?? null })
    }
  }

  function previewNeedsRefresh(preview) {
    return !preview || preview.lastReceived?.hidden === true || preview.lastReplied?.hidden === true
  }

  async function relationOf(uid) {
    const hit = relationCache.get(uid)
    if (hit && now() - hit.at < RELATION_TTL_MS) return hit.attribute
    const r = await client.relation(uid)
    relationCache.set(uid, { attribute: r.attribute, at: now() })
    return r.attribute
  }

  async function deliver(text, { speakerId, speakerName, guest }) {
    const home = await readHome(config.fishRoot)
    if (stopped) return { ok: false, why: '插件正在停止' }
    if (!home) return { ok: false, why: '没有 home.json' }
    const sc = ctx.sessionController || ctx.get?.('sessionController')
    if (!sc?.prompt) return { ok: false, why: '宿主没有 sessionController.prompt' }
    const rpcId = `bili-dm-${now()}-${Math.random().toString(36).slice(2, 10)}`
    try {
      ctx.emit?.('dsh-fish/source', {
        rpcId,
        scene: 'private',
        guest: guest === true,
        owner: guest !== true,
        speakerId: String(speakerId ?? ''),
        speakerName: String(speakerName ?? ''),
      })
    } catch {
      // source 登记失败不阻断投递；最坏退化成 fish 的默认判定。
    }
    await sc.prompt(
      {
        requestId: rpcId,
        sessionId: home.sessionId,
        mode: 'queue',
        content: [{ type: 'text', text }],
        clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
      new AbortController().signal,
    )
    return { ok: true }
  }

  async function tick({ manual = false } = {}) {
    if (stopped) return { ok: false, reason: 'stopped' }
    if (running) return { ok: false, reason: 'running' }
    if (!config.enabled) return { ok: false, reason: 'disabled' }
    if (config.receiveEnabled === false) return { ok: false, reason: 'receive-disabled' }
    if (now() < backoffUntil) return { ok: false, reason: 'backoff', retryAt: backoffUntil }
    running = true
    let observedState = null
    try {
      let st = await getState()
      if (!config.enabled) return { ok: false, reason: 'disabled' }
      if (config.receiveEnabled === false) return { ok: false, reason: 'receive-disabled' }
      observedState = st
      const at = now()
      const ownerMs = Math.max(1, Number(config.ownerPollIntervalMin) || 2) * 60_000
      const othersMs = Math.max(1, Number(config.othersPollIntervalMin) || 15) * 60_000
      const lastByGroup = {
        owner: Number(st.lastPollByGroup?.owner) || 0,
        others: Number(st.lastPollByGroup?.others) || 0,
      }
      const dueOwner = manual || !lastByGroup.owner || at - lastByGroup.owner >= ownerMs
      const dueOthers = manual || !lastByGroup.others || at - lastByGroup.others >= othersMs
      if (!dueOwner && !dueOthers) return { ok: true, checked: false, reason: 'not-due' }

      const fishCfg = await readFishConfig(config.fishRoot)
      if (fishCfg?.bili?.enabled === false) return { ok: true, checked: false, reason: 'fish-disabled' }
      if (!st.startedAt) {
        st = await withStateLock(async () => {
          const current = await getState()
          if (!current.startedAt) {
            current.startedAt = at
            await persist(current)
          }
          return current
        })
        observedState = st
      }
      const startedAt = Number(st.startedAt) || at
      if (!client.uid) await client.nav()

      const dk = todayKey(new Date(at))
      const sameDay = st.day === dk
      let deliveredToday = sameDay ? Number(st.deliveredToday) || 0 : 0
      const perSender = sameDay && st.perSender && typeof st.perSender === 'object'
        ? Object.fromEntries(
            Object.entries(st.perSender)
              .filter(([, list]) => Array.isArray(list))
              .map(([uid, list]) => [uid, list.map(Number)]),
          )
        : {}
      const sessions = await client.getSessions(20)
      const seen = new Set((st.seen ?? []).map(String))
      const fetchedMsgs = new Map()
      const pendingSeen = []
      const delivered = []
      let wasBaseline = false
      const blockedGroups = new Set()

      for (const s of sessions) {
        if (stopped) break
        if (!s.talkerId || s.talkerId === client.uid) continue
        // 启用前的历史会话不接收、不轮询。
        if (startedAt && s.timestamp && s.timestamp < startedAt) continue
        const isOwnerTalker = Boolean(config.ownerUid) && String(s.talkerId) === String(config.ownerUid)
        const bucket = isOwnerTalker ? 'owner' : 'others'
        if (bucket === 'owner' ? !dueOwner : !dueOthers) continue
        if (!isOwnerTalker) {
          try {
            if (!isMutual(await relationOf(s.talkerId))) continue
          } catch (err) {
            log?.warn?.(`[bili-dm] 查关系失败 uid=${s.talkerId} code=${err?.code ?? 'UNKNOWN'}`)
            blockedGroups.add(bucket)
            continue
          }
        }
        const groupLast = Number(lastByGroup[bucket]) || 0
        const baseline = groupLast === 0
        if (baseline) wasBaseline = true
        const cursor = groupLast || startedAt
        // 没有新动静的会话不重复拉消息（省请求、也少碰风控）。
        if (!baseline && s.unread === 0 && s.timestamp && s.timestamp < groupLast - 60_000) continue
        let msgs = []
        try {
          msgs = await client.fetchMessages(s.talkerId, 20)
          fetchedMsgs.set(s.talkerId, msgs)
        } catch (err) {
          log?.warn?.(`[bili-dm] 读会话失败 uid=${s.talkerId} code=${err?.code ?? err?.message ?? 'UNKNOWN'}`)
          blockedGroups.add(bucket)
          continue
        }
        for (const m of msgs) {
          if (stopped) break
          const key = messageKey(s.talkerId, m)
          if (seen.has(key)) continue
          seen.add(key)

          // 永久跳过：自己发的、空文本、非文字、早于窗口的消息，直接记 seen。
          if (m.senderUid && m.senderUid === client.uid) { pendingSeen.push(key); continue }
          const raw = sanitizeIncoming(m.text, 1000)
          if (!raw || m.type !== 1) { pendingSeen.push(key); continue }
          // 首次轮询以启用时间为界；之后留 60 秒重叠，重复靠 seen 去重。
          const cutoff = baseline ? cursor : cursor - 60_000
          if (m.timestamp && m.timestamp < cutoff) {
            if (!baseline) pendingSeen.push(key)
            continue
          }

          const senderUid = m.senderUid || s.talkerId
          const owner = Boolean(config.ownerUid) && senderUid === String(config.ownerUid)
          if (!owner) {
            let attribute = 0
            try {
              attribute = await relationOf(senderUid)
            } catch (err) {
              // fail-closed：查不到关系就不投，宁可少收。
              log?.warn?.(`[bili-dm] 查关系失败 uid=${senderUid} code=${err?.code ?? 'UNKNOWN'}`)
              blockedGroups.add(bucket)
              continue
            }
            if (!isMutual(attribute)) { pendingSeen.push(key); continue }
          }
          if (deliveredToday >= config.maxDeliverPerDay) { blockedGroups.add(bucket); continue }
          const recent = Array.isArray(perSender[senderUid])
            ? perSender[senderUid].filter((t) => now() - Number(t) < 3600_000)
            : []
          if (recent.length >= config.maxPerSenderPerHour) { blockedGroups.add(bucket); continue }

          const speakerName = (client.nameOf ? await client.nameOf(senderUid) : '') || s.displayName || s.uname || ''
          const who = speakerName || '有人'
          const hint = `（要回这条私信就调 bili_dm_send，talkerId 填 ${senderUid}；不想回就不回。）`
          // 显式写清来源，避免这条消息在会话里看起来像主人自己打的字。
          const text = `【B站私信 · ${who}】${raw}\n\n${hint}`
          try {
            const r = await deliver(text, {
              speakerId: senderUid,
              speakerName,
              guest: !owner,
            })
            if (!r.ok) {
              log?.warn?.(`[bili-dm] 投递失败：${r.why}`)
              blockedGroups.add(bucket)
              continue
            }
          } catch (err) {
            log?.warn?.(`[bili-dm] 投递异常：${String(err?.message ?? err).slice(0, 140)}`)
            blockedGroups.add(bucket)
            continue
          }
          const deliveredAt = now()
          delivered.push({ key, senderUid, at: deliveredAt })
          recent.push(deliveredAt)
          perSender[senderUid] = recent
          deliveredToday += 1
        }
      }

      const committed = await withStateLock(async () => {
        const current = await getState()
        const commitAt = now()
        const commitDay = todayKey(new Date(commitAt))
        if (current.day !== commitDay) {
          current.day = commitDay
          current.deliveredToday = 0
          current.sentToday = 0
          current.perSender = {}
        }
        if (!Array.isArray(current.seen)) current.seen = []
        const currentSeen = new Set((current.seen ?? []).map(String))
        const addSeen = (key) => {
          if (currentSeen.has(key)) return
          currentSeen.add(key)
          current.seen.push(key)
        }
        for (const key of pendingSeen) addSeen(key)
        for (const item of delivered) {
          addSeen(item.key)
          if (todayKey(new Date(item.at)) !== commitDay) continue
          current.deliveredToday = (Number(current.deliveredToday) || 0) + 1
          const recent = Array.isArray(current.perSender[item.senderUid])
            ? current.perSender[item.senderUid].filter((t) => commitAt - Number(t) < 3600_000)
            : []
          recent.push(item.at)
          current.perSender[item.senderUid] = recent
        }
        current.seen = current.seen.slice(-3000)
        if (!current.lastPollByGroup) current.lastPollByGroup = { owner: 0, others: 0 }
        if (!stopped) {
          if (dueOwner && !blockedGroups.has('owner')) current.lastPollByGroup.owner = at
          if (dueOthers && !blockedGroups.has('others')) current.lastPollByGroup.others = at
          current.lastPollAt = at
        }
        await persist(current)
        return current
      })
      if (config.showMessagePreviews === true && !stopped) {
        await ensurePreviewCacheLoaded()
        for (const s of sessions.slice(0, 6)) {
          if (stopped) break
          if (!s.talkerId || s.talkerId === client.uid) continue
          if (startedAt && s.timestamp && s.timestamp < startedAt) continue
          if (fetchedMsgs.has(s.talkerId)) continue
          if (!previewNeedsRefresh(previewCache.get(s.talkerId))) continue
          try {
            const msgs = await client.fetchMessages(s.talkerId, 20)
            fetchedMsgs.set(s.talkerId, msgs)
          } catch (err) {
            log?.warn?.(`[bili-dm] 刷新消息预览失败 uid=${s.talkerId} code=${err?.code ?? err?.message ?? 'UNKNOWN'}`)
          }
        }
      }
      if (!stopped) {
        try {
          const shown = []
          await ensurePreviewCacheLoaded()
          for (const s of sessions.slice(0, 6)) {
            if (!s.talkerId || s.talkerId === client.uid) continue
            if (startedAt && s.timestamp && s.timestamp < startedAt) continue
            const msgs = fetchedMsgs.get(s.talkerId)
            const preview = (msgs ? previewOf(msgs, client.uid, startedAt) : previewCache.get(s.talkerId)) || { lastReceived: null, lastReplied: null }
            const latest = applyLatestMessage(preview, s.lastMsg, s.timestamp, s.lastFromMe)
            const lastReceived = latest.lastReceived
            const lastReplied = latest.lastReplied
            const expose = config.showMessagePreviews === true
            const hidden = (x) => (x ? { ...x, text: null, hidden: true } : null)
            shown.push({
              talkerId: s.talkerId,
              name: (client.nameOf ? await client.nameOf(s.talkerId) : '') || s.displayName || s.uname || '',
              lastMsg: expose ? s.lastMsg : null,
              timestamp: s.timestamp,
              unread: s.unread,
              lastFromMe: s.lastFromMe === true,
              lastReceived: expose ? lastReceived : hidden(lastReceived),
              lastReplied: expose ? lastReplied : hidden(lastReplied),
            })
            previewCache.set(s.talkerId, { lastReceived, lastReplied })
          }
          if (stopped) return { ok: false, reason: 'stopped' }
          await saveStatus({
            ok: true,
            lastPollAt: now(),
            lastError: '',
            startedAt: committed.startedAt,
            ownerPollIntervalMin: config.ownerPollIntervalMin,
            othersPollIntervalMin: config.othersPollIntervalMin,
            deliveredToday: committed.deliveredToday,
            sentToday: committed.sentToday,
            seenCount: committed.seen.length,
            sessions: shown,
          })
        } catch { /* 状态快照失败不影响轮询 */ }
      }
      if (stopped) return { ok: false, reason: 'stopped' }
      if (wasBaseline) log?.info?.('[bili-dm] 首次轮询：已记下现有私信作为基线，不投递历史消息')
      else if (delivered.length > 0) log?.info?.(`[bili-dm] 投递了 ${delivered.length} 条私信`)
      return { ok: true, checked: true, delivered: delivered.length, baseline: wasBaseline }
    } catch (err) {
      const code = err?.code
      if (!stopped) {
        try {
          await saveStatus({
            ok: false,
            lastPollAt: observedState?.lastPollAt || state?.lastPollAt || 0,
            lastError: String(err?.message ?? code ?? 'UNKNOWN').slice(0, 200),
            deliveredToday: observedState?.deliveredToday || state?.deliveredToday || 0,
            sentToday: observedState?.sentToday || state?.sentToday || 0,
            seenCount: observedState?.seen?.length || state?.seen?.length || 0,
            sessions: [],
          })
        } catch { /* ignore */ }
      }
      if (code === 'NOT_LOGIN' || code === 'RISK') {
        backoffUntil = now() + 10 * 60_000
        log?.warn?.(`[bili-dm] 暂停 10 分钟：${err?.message ?? code}`)
      } else {
        log?.warn?.(`[bili-dm] 轮询失败：${String(err?.message ?? err).slice(0, 160)}`)
      }
      if (stopped) return { ok: false, reason: 'stopped' }
      return { ok: false, reason: 'error', error: String(err?.message ?? code ?? 'UNKNOWN').slice(0, 200) }
    } finally {
      running = false
    }
  }

  return {
    start() {
      if (timer || !config.enabled || config.receiveEnabled === false) return
      firstTimer = setTimeout(() => void tick(), Math.max(5, config.pollOnStartSec) * 1000)
      firstTimer.unref?.()
      timer = setInterval(() => void tick(), HEARTBEAT_MS)
      timer.unref?.()
    },
    stop() {
      stopped = true
      if (firstTimer) clearTimeout(firstTimer)
      if (timer) clearInterval(timer)
      firstTimer = null
      timer = null
    },
    tick,
    checkNow: () => tick({ manual: true }),
    isRunning: () => running,
    getState,
  }
}
