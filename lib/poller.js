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

const RELATION_TTL_MS = 10 * 60_000
const HEARTBEAT_MS = 60_000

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

export function createPoller({ ctx, client, config, log, now = () => Date.now(), getState: sharedGet, saveState: sharedSave }) {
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

  async function relationOf(uid) {
    const hit = relationCache.get(uid)
    if (hit && now() - hit.at < RELATION_TTL_MS) return hit.attribute
    const r = await client.relation(uid)
    relationCache.set(uid, { attribute: r.attribute, at: now() })
    return r.attribute
  }

  async function deliver(text, { speakerId, speakerName, guest }) {
    const home = await readHome(config.fishRoot)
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

  async function tick() {
    if (stopped || running) return
    if (now() < backoffUntil) return
    running = true
    try {
      const st = await getState()
      if (!config.enabled) return
      if (!st.startedAt) st.startedAt = now()
      const fishCfg = await readFishConfig(config.fishRoot)
      if (fishCfg?.bili?.enabled === false) return
      if (!client.uid) await client.nav()

      const ownerMs = Math.max(1, Number(config.ownerPollIntervalMin) || 2) * 60_000
      const othersMs = Math.max(1, Number(config.othersPollIntervalMin) || 15) * 60_000
      if (!st.lastPollByGroup) st.lastPollByGroup = { owner: 0, others: 0 }
      const lastByGroup = st.lastPollByGroup
      const at = now()
      const dueOwner = !lastByGroup.owner || at - lastByGroup.owner >= ownerMs
      const dueOthers = !lastByGroup.others || at - lastByGroup.others >= othersMs
      if (!dueOwner && !dueOthers) return

      const dk = todayKey()
      if (st.day !== dk) {
        st.day = dk
        st.deliveredToday = 0
        st.sentToday = 0
        st.perSender = {}
      }

      const sessions = await client.getSessions(20)
      const seen = new Set(st.seen)
      const fetchedMsgs = new Map()
      let delivered = 0
      let wasBaseline = false

      for (const s of sessions) {
        if (!s.talkerId || s.talkerId === client.uid) continue
        // 启用前的历史会话不接收、不轮询。
        if (st.startedAt && s.timestamp && s.timestamp < st.startedAt) continue
        const isOwnerTalker = Boolean(config.ownerUid) && String(s.talkerId) === String(config.ownerUid)
        const bucket = isOwnerTalker ? 'owner' : 'others'
        if (bucket === 'owner' ? !dueOwner : !dueOthers) continue
        if (!isOwnerTalker) {
          try {
            if (!isMutual(await relationOf(s.talkerId))) continue
          } catch (err) {
            log?.warn?.(`[bili-dm] 查关系失败 uid=${s.talkerId} code=${err?.code ?? 'UNKNOWN'}`)
            continue
          }
        }
        const groupLast = Number(lastByGroup[bucket]) || 0
        const baseline = groupLast === 0
        if (baseline) wasBaseline = true
        // 没有新动静的会话不重复拉消息（省请求、也少碰风控）。
        if (!baseline && s.unread === 0 && s.timestamp && s.timestamp < groupLast - 60_000) continue
        let msgs = []
        try {
          msgs = await client.fetchMessages(s.talkerId, 20)
          fetchedMsgs.set(s.talkerId, msgs)
        } catch (err) {
          log?.warn?.(`[bili-dm] 读会话失败 uid=${s.talkerId} code=${err?.code ?? err?.message ?? 'UNKNOWN'}`)
          continue
        }
        for (const m of msgs) {
          const key = m.msgKey || `${s.talkerId}:${m.timestamp}:${m.text.slice(0, 24)}`
          if (seen.has(key)) continue
          seen.add(key)
          // 第一次轮询只建立 lastPollAt 基线：不把历史消息的 key 写进 seen，也不投递。
          if (baseline) continue
          st.seen.push(key)
          if (m.senderUid && m.senderUid === client.uid) continue
          const raw = sanitizeIncoming(m.text, 1000)
          if (!raw) continue
          if (m.type !== 1) continue // 只投文字；图片/表情等先不投
          // 只投「上次轮询之后」的新消息；留 60 秒重叠，重复靠 seen 去重。
          if (m.timestamp && m.timestamp < groupLast - 60_000) continue

          const senderUid = m.senderUid || s.talkerId
          let attribute = 0
          try {
            attribute = await relationOf(senderUid)
          } catch (err) {
            // fail-closed：查不到关系就不投，宁可少收。
            log?.warn?.(`[bili-dm] 查关系失败 uid=${senderUid} code=${err?.code ?? 'UNKNOWN'}`)
            continue
          }
          const owner = Boolean(config.ownerUid) && senderUid === String(config.ownerUid)
          if (!owner && !isMutual(attribute)) continue
          if (st.deliveredToday >= config.maxDeliverPerDay) continue
          const recent = Array.isArray(st.perSender[senderUid])
            ? st.perSender[senderUid].filter((t) => now() - Number(t) < 3600_000)
            : []
          if (recent.length >= config.maxPerSenderPerHour) continue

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
              continue
            }
          } catch (err) {
            log?.warn?.(`[bili-dm] 投递异常：${String(err?.message ?? err).slice(0, 140)}`)
            continue
          }
          recent.push(now())
          st.perSender[senderUid] = recent
          st.deliveredToday += 1
          delivered += 1
        }
      }

      st.seen = st.seen.slice(-3000)
      if (dueOwner) st.lastPollByGroup.owner = at
      if (dueOthers) st.lastPollByGroup.others = at
      st.lastPollAt = at
      await persist(st)
      try {
        const shown = []
        if (!previewCacheLoaded) {
          previewCacheLoaded = true
          const prev = await readStatus()
          for (const x of prev?.sessions ?? []) {
            previewCache.set(x.talkerId, { lastReceived: x.lastReceived ?? null, lastReplied: x.lastReplied ?? null })
          }
        }
        for (const s of sessions.slice(0, 6)) {
          if (!s.talkerId || s.talkerId === client.uid) continue
          if (st.startedAt && s.timestamp && s.timestamp < st.startedAt) continue
          const msgs = fetchedMsgs.get(s.talkerId)
          const preview = (msgs ? previewOf(msgs, client.uid, st.startedAt) : previewCache.get(s.talkerId)) || { lastReceived: null, lastReplied: null }
          const latest = applyLatestMessage(preview, s.lastMsg, s.timestamp, s.lastFromMe)
          const lastReceived = latest.lastReceived
          const lastReplied = latest.lastReplied
          shown.push({
            talkerId: s.talkerId,
            name: (client.nameOf ? await client.nameOf(s.talkerId) : '') || s.displayName || s.uname || '',
            lastMsg: s.lastMsg,
            timestamp: s.timestamp,
            unread: s.unread,
            lastFromMe: s.lastFromMe === true,
            lastReceived,
            lastReplied,
          })
          previewCache.set(s.talkerId, { lastReceived, lastReplied })
        }
        await saveStatus({
          ok: true,
          lastPollAt: now(),
          lastError: '',
          startedAt: st.startedAt,
          ownerPollIntervalMin: config.ownerPollIntervalMin,
          othersPollIntervalMin: config.othersPollIntervalMin,
          deliveredToday: st.deliveredToday,
          sentToday: st.sentToday,
          seenCount: st.seen.length,
          sessions: shown,
        })
      } catch { /* 状态快照失败不影响轮询 */ }
      if (wasBaseline) log?.info?.('[bili-dm] 首次轮询：已记下现有私信作为基线，不投递历史消息')
      else if (delivered > 0) log?.info?.(`[bili-dm] 投递了 ${delivered} 条私信`)
    } catch (err) {
      const code = err?.code
      try {
        await saveStatus({
          ok: false,
          lastPollAt: state?.lastPollAt || 0,
          lastError: String(err?.message ?? code ?? 'UNKNOWN').slice(0, 200),
          deliveredToday: state?.deliveredToday || 0,
          sentToday: state?.sentToday || 0,
          seenCount: state?.seen?.length || 0,
          sessions: [],
        })
      } catch { /* ignore */ }
      if (code === 'NOT_LOGIN' || code === 'RISK') {
        backoffUntil = now() + 10 * 60_000
        log?.warn?.(`[bili-dm] 暂停 10 分钟：${err?.message ?? code}`)
      } else {
        log?.warn?.(`[bili-dm] 轮询失败：${String(err?.message ?? err).slice(0, 160)}`)
      }
    } finally {
      running = false
    }
  }

  return {
    start() {
      if (timer) return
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
    getState,
  }
}
