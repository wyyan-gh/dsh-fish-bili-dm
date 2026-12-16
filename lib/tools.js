/**
 * tools.js —— 她手上的三件 B 站私信工具。
 *
 * bili_dm_send：只允许回「主人或互关」的人，且当天/频率有限额；出口脱敏。
 * bili_dm_list：看最近会话（标注关系）。
 * bili_dm_read：读与某人的对话（只给主人或互关的人）。
 *
 * 原则：插件只做通道，不生成任何一句话。
 */
import { sanitizeOutgoing, isMutual, relationLabel } from './guard.js'
import { todayKey } from './fish.js'

const text = (t) => [{ type: 'text', text: String(t ?? '') }]

export function registerDmTools(ctx, { getClient, config, getState, saveState, log, withStateLock = (fn) => fn() }) {
  const disposers = []
  const register = (def) => ctx.tools.register({ ...def, execute: (...args) => withStateLock(() => def.execute(...args)) })

  const needClient = () => {
    const c = getClient()
    if (!c?.uid) return null
    return c
  }

  // ---- bili_dm_send ----
  disposers.push(
    register({
      name: 'bili_dm_send',
      description:
        '回一条 B 站私信。只能回已经有私信往来、而且和你互关的人（或者主人）；给陌生人主动发是发不出去的。' +
        '不想回就不回，没有人等着你回答。',
      parameters: {
        type: 'object',
        properties: {
          talkerId: {
            type: 'string',
            description: '对方的 B 站 UID。用递私信给你的那一行里写的 talkerId，或 bili_dm_list 里看到的 uid。',
          },
          text: {
            type: 'string',
            description: '要说的话。说人话，一两百字以内。',
          },
        },
        required: ['talkerId', 'text'],
        additionalProperties: false,
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            sent: { type: 'string' },
            note: { type: 'string' },
          },
          required: ['ok', 'sent', 'note'],
        },
        render: (_args, out) => text(out.ok ? `发出去了：「${out.sent}」` : `没发：${out.note}`),
      },
      async execute(args) {
        if (!config.enabled) return { ok: false, sent: '', note: '插件已关闭（enabled=false），不能发送私信' }
        if (config.sendEnabled === false) return { ok: false, sent: '', note: '发送已暂停（sendEnabled=false），仍可接收和读取私信' }
        const client = needClient()
        if (!client) return { ok: false, sent: '', note: 'B 站私信还没准备好（没登录或插件刚启动）' }
        const talkerId = String(args?.talkerId ?? '').trim()
        const raw = String(args?.text ?? '').trim()
        if (!/^\d{1,20}$/.test(talkerId)) return { ok: false, sent: '', note: 'talkerId 得是对方的数字 UID' }
        if (!raw) return { ok: false, sent: '', note: '没写要说什么' }

        let attribute = 0
        try {
          attribute = (await client.relation(talkerId)).attribute
        } catch (err) {
          return { ok: false, sent: '', note: `查不到和这个人的关系（${err?.code ?? err?.message ?? 'UNKNOWN'}），先不发` }
        }
        const owner = Boolean(config.ownerUid) && talkerId === String(config.ownerUid)
        if (!owner && !isMutual(attribute)) {
          return { ok: false, sent: '', note: '这个人不是互关，不能主动发私信' }
        }

        let history = []
        try {
          history = await client.fetchMessages(talkerId, 1)
        } catch (err) {
          return { ok: false, sent: '', note: `查不到和这个人的私信往来（${err?.code ?? err?.message ?? 'UNKNOWN'}），先不发` }
        }
        if (!Array.isArray(history) || history.length === 0) {
          return { ok: false, sent: '', note: '和这个人没有私信往来，不能主动发私信' }
        }

        const state = await getState()
        const dk = todayKey()
        if (state.day !== dk) {
          state.day = dk
          state.deliveredToday = 0
          state.sentToday = 0
          state.perSender = {}
        }
        if (state.sentToday >= config.maxSendPerDay) {
          return { ok: false, sent: '', note: '今天发得够多了，明天再说' }
        }
        // 冷却按「同一个人」算：同一个人 10 秒内不重复发，不同的人可以在同一轮里
        // 依次回，不用排队等。
        const lastByTalker = state.lastSendByTalker && typeof state.lastSendByTalker === 'object'
          ? state.lastSendByTalker
          : {}
        const last = Number(lastByTalker[talkerId]) || 0
        if (Date.now() - last < config.minSendIntervalSec * 1000) {
          return { ok: false, sent: '', note: '刚给这个人发过一句，等一下再说' }
        }

        const out = sanitizeOutgoing(raw, { max: 800 })
        if (!out) return { ok: false, sent: '', note: '这句话里没有能发的内容' }

        try {
          await client.sendMsg(talkerId, out)
        } catch (err) {
          return { ok: false, sent: '', note: `没发出去：${err?.code ?? err?.message ?? 'UNKNOWN'}` }
        }
        state.sentToday += 1
        state.lastSendAt = Date.now()
        state.lastSendByTalker = { ...lastByTalker, [talkerId]: Date.now() }
        await saveState(state)
        log?.info?.(`[bili-dm] 她回了一条私信 uid=${talkerId} 长度=${out.length}`)
        return { ok: true, sent: out, note: `发给 ${talkerId} 了` }
      },
    }),
  )

  // ---- bili_dm_list ----
  disposers.push(
    register({
      name: 'bili_dm_list',
      description: '看最近的 B 站私信会话：谁给你发过、最后一句是什么、你和他是不是互关。',
      parameters: {
        type: 'object',
        properties: {
          size: { type: 'integer', description: '看几个会话，默认 20。' },
        },
        additionalProperties: false,
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            count: { type: 'integer' },
            items: { type: 'array', items: { type: 'object', additionalProperties: true } },
            note: { type: 'string' },
          },
          required: ['ok', 'count', 'items', 'note'],
        },
        render: (_args, out) => {
          if (!out.ok) return text(`没看成：${out.note}`)
          if (!out.items.length) return text('最近没有私信会话。')
          const lines = out.items.map(
            (x) =>
              `- ${x.uname || '有人'}（uid ${x.talkerId}，${x.relation === 'owner' ? '主人' : x.relation === 'mutual' ? '互关' : '非互关'}）：${x.lastMsg || '（没有文字）'}`,
          )
          return text(`最近的私信会话：\n${lines.join('\n')}`)
        },
      },
      async execute(args) {
        if (!config.enabled) return { ok: false, count: 0, items: [], note: '插件已关闭（enabled=false），不能查看私信' }
        const client = needClient()
        if (!client) return { ok: false, count: 0, items: [], note: 'B 站私信还没准备好' }
        const size = Math.max(1, Math.min(50, Number(args?.size) || 20))
        const sessions = await client.getSessions(size)
        const state = await getState()
        const since = Number(state?.startedAt) || 0
        const items = []
        for (const s of sessions) {
          if (s.talkerId === client.uid) continue
          // 插件启用前的历史会话不对她展示。
          if (since && s.timestamp && s.timestamp < since) continue
          let attribute = 0
          try {
            attribute = (await client.relation(s.talkerId)).attribute
          } catch {
            attribute = 0
          }
          items.push({
            talkerId: s.talkerId,
            uname: (await client.nameOf(s.talkerId)) || s.displayName || s.uname || '',
            lastMsg: s.lastMsg,
            timestamp: s.timestamp,
            relation: relationLabel(attribute, Boolean(config.ownerUid) && s.talkerId === String(config.ownerUid)),
          })
        }
        return { ok: true, count: items.length, items, note: '' }
      },
    }),
  )

  // ---- bili_dm_read ----
  disposers.push(
    register({
      name: 'bili_dm_read',
      description: '读你和某个人的 B 站私信对话。只给主人或互关的人看。',
      parameters: {
        type: 'object',
        properties: {
          talkerId: { type: 'string', description: '对方的 B 站 UID。' },
          size: { type: 'integer', description: '读几条，默认 20。' },
        },
        required: ['talkerId'],
        additionalProperties: false,
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            count: { type: 'integer' },
            items: { type: 'array', items: { type: 'object', additionalProperties: true } },
            note: { type: 'string' },
          },
          required: ['ok', 'count', 'items', 'note'],
        },
        render: (_args, out) => {
          if (!out.ok) return text(`没读到：${out.note}`)
          if (!out.items.length) return text('这条对话里没有消息。')
          const lines = out.items.map((m) => `${m.mine ? '本账号（历史）' : '对方'}：${m.text || '（非文字）'}`)
          const note = out.items.some((m) => m.mine)
            ? '（标「本账号（历史）」的是这个 B 站账号以前发出的消息，不一定是你写的。）\n'
            : ''
          return text(note + lines.join('\n'))
        },
      },
      async execute(args) {
        if (!config.enabled) return { ok: false, count: 0, items: [], note: '插件已关闭（enabled=false），不能读取私信' }
        const client = needClient()
        if (!client) return { ok: false, count: 0, items: [], note: 'B 站私信还没准备好' }
        const talkerId = String(args?.talkerId ?? '').trim()
        if (!/^\d{1,20}$/.test(talkerId)) return { ok: false, count: 0, items: [], note: 'talkerId 得是对方的数字 UID' }
        let attribute = 0
        try {
          attribute = (await client.relation(talkerId)).attribute
        } catch (err) {
          return { ok: false, count: 0, items: [], note: `查不到关系（${err?.code ?? 'UNKNOWN'}）` }
        }
        const owner = Boolean(config.ownerUid) && talkerId === String(config.ownerUid)
        if (!owner && !isMutual(attribute)) {
          return { ok: false, count: 0, items: [], note: '这个人不是互关，不能读' }
        }
        const size = Math.max(1, Math.min(50, Number(args?.size) || 20))
        const msgs = await client.fetchMessages(talkerId, size)
        const items = msgs.map((m) => ({
          mine: m.senderUid === client.uid,
          text: m.type === 1 ? m.text : '（非文字消息）',
          timestamp: m.timestamp,
        }))
        return { ok: true, count: items.length, items, note: '' }
      },
    }),
  )

  return () => {
    for (const d of disposers) {
      try {
        d()
      } catch {
        // ignore
      }
    }
  }
}
