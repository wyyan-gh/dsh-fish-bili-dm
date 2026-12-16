/**
 * bili.js —— B 站私信相关接口（零依赖，只用 Node 原生 fetch）。
 *
 * 私信接口属于 web IM：
 *   GET  /session_svr/v1/session_svr/get_sessions   会话列表
 *   GET  /svr_sync/v1/svr_sync/fetch_session_msgs   会话消息
 *   POST /web_im/v1/web_im/send_msg                 发私信
 * 另用 /x/relation?fid= 判互关（attribute=6）。
 *
 * 纪律：cookie 只放在请求头里；任何错误信息都不带 cookie。
 */

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const API = {
  nav: 'https://api.bilibili.com/x/web-interface/nav',
  relation: 'https://api.bilibili.com/x/relation',
  card: 'https://api.bilibili.com/x/web-interface/card',
  sessions: 'https://api.vc.bilibili.com/session_svr/v1/session_svr/get_sessions',
  messages: 'https://api.vc.bilibili.com/svr_sync/v1/svr_sync/fetch_session_msgs',
  send: 'https://api.vc.bilibili.com/web_im/v1/web_im/send_msg',
}

/** B 站消息正文是 JSON 字符串：文字在 content，系统通知在 title/text。 */
function parseContent(type, raw) {
  const s = String(raw ?? '')
  let j = null
  try {
    j = JSON.parse(s)
  } catch {
    j = null
  }
  if (type === 1) return String(j?.content ?? s)
  if (type === 10) return String(j?.title ?? j?.text ?? '')
  return String(j?.text ?? j?.content ?? '')
}

export class BiliError extends Error {
  constructor(message, code, data) {
    super(message)
    this.name = 'BiliError'
    this.code = code
    this.data = data
  }
}

/** B 站把「大会员服务开通成功通知」「登录操作通知」这类系统通知也放进 session_type:1 的会话列表。 */
export function isSystemNotice(session) {
  return Number(session?.system_msg_type ?? 0) > 0 || Number(session?.last_msg?.msg_type ?? 0) === 10
}

export class BiliClient {
  constructor({ cookies = {}, uid = '', timeout = 30000, devId = '' } = {}) {
    this.cookies = cookies
    this.uid = String(uid ?? '')
    this.timeout = Number(timeout) || 30000
    this.devId = String(devId ?? '')
    this._names = new Map()
  }

  get csrf() {
    return this.cookies?.bili_jct || ''
  }

  cookieHeader() {
    return Object.entries(this.cookies ?? {})
      .map(([k, v]) => `${k}=${v}`)
      .join('; ')
  }

  async request(url, { method = 'GET', params, form, referer } = {}) {
    let fullUrl = url
    if (params) {
      const qs = new URLSearchParams()
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null && v !== '') qs.append(k, String(v))
      }
      const s = qs.toString()
      if (s) fullUrl += (url.includes('?') ? '&' : '?') + s
    }

    const headers = {
      Cookie: this.cookieHeader(),
      'User-Agent': UA,
      Referer: referer || 'https://www.bilibili.com/',
      Origin: 'https://www.bilibili.com',
    }

    let body
    if (form) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded'
      const f = new URLSearchParams()
      for (const [k, v] of Object.entries(form)) {
        if (v !== undefined && v !== null) f.append(k, String(v))
      }
      f.append('csrf', this.csrf)
      f.append('csrf_token', this.csrf)
      body = f.toString()
    }

    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), this.timeout)
    let res
    try {
      res = await fetch(fullUrl, { method, headers, body, signal: ac.signal })
    } catch (err) {
      if (err?.name === 'AbortError') throw new BiliError('请求超时', 'TIMEOUT')
      throw new BiliError('网络错误', 'NETWORK', err)
    } finally {
      clearTimeout(timer)
    }

    if (!res.ok) throw new BiliError(`HTTP ${res.status}`, 'HTTP_' + res.status)

    let json
    try {
      json = await res.json()
    } catch {
      throw new BiliError('响应不是 JSON', 'BAD_JSON')
    }

    const code = json.code ?? json.result?.code
    if (code !== 0 && code !== undefined) {
      if (code === -101) throw new BiliError('账号未登录或 cookie 已失效', 'NOT_LOGIN', json)
      if (code === -352 || code === -412) throw new BiliError('触发风控', 'RISK', json)
      throw new BiliError(`B站返回错误 ${code}`, code, json)
    }
    return json.data ?? json.result ?? json
  }

  async nav() {
    const d = await this.request(API.nav)
    const mid = String(d?.mid ?? '').trim()
    if (mid) this.uid = mid
    return { isLogin: d?.isLogin === true, mid: this.uid, uname: String(d?.uname ?? '') }
  }

  /** B 站关系：attribute 是位掩码，6 = 互关（1 我关注他 + 2 他关注我）。 */
  async relation(fid) {
    const d = await this.request(API.relation, { params: { fid } })
    return { attribute: Number(d?.attribute) || 0, mid: String(fid) }
  }

  /** 用户名片：只取昵称，用于把 UID 显示成人名。带内存缓存。 */
  async nameOf(mid) {
    const key = String(mid ?? '')
    if (!key) return ''
    if (this._names.has(key)) return this._names.get(key)
    try {
      const d = await this.request(API.card, { params: { mid: key } })
      const name = String(d?.card?.name ?? '').trim()
      this._names.set(key, name)
      return name
    } catch {
      this._names.set(key, '')
      return ''
    }
  }

  async getSessions(size = 20) {
    const d = await this.request(API.sessions, {
      params: { session_type: 1, group_id: 0, size },
      referer: 'https://message.bilibili.com/',
    })
    const list = Array.isArray(d?.session_list) ? d.session_list : []
    return list
      .filter((s) => !isSystemNotice(s))
      .map((s) => ({
        talkerId: String(s?.talker_id ?? ''),
        uname: '',
        displayName: '',
        lastMsg: parseContent(Number(s?.last_msg?.msg_type ?? 0), s?.last_msg?.content),
        timestamp: Number(s?.last_msg?.timestamp ?? 0) * 1000,
        unread: Number(s?.unread_count ?? 0) || 0,
        lastFromMe: Boolean(this.uid) && String(s?.last_msg?.sender_uid ?? '') === this.uid,
      }))
      .filter((s) => s.talkerId)
  }

  async fetchMessages(talkerId, size = 20) {
    const d = await this.request(API.messages, {
      params: { talker_id: talkerId, session_type: 1, size },
      referer: 'https://message.bilibili.com/',
    })
    const list = Array.isArray(d?.messages) ? d.messages : []
    return list.map((m) => ({
      msgKey: String(m?.msg_key ?? ''),
      senderUid: String(m?.sender_uid ?? ''),
      receiverUid: String(m?.receiver_uid ?? ''),
      type: Number(m?.msg_type ?? 0),
      text: parseContent(Number(m?.msg_type ?? 0), m?.content),
      timestamp: Number(m?.timestamp ?? 0) * 1000,
    }))
  }

  async sendMsg(receiverId, text) {
    const content = String(text ?? '')
    if (!content.trim()) throw new BiliError('私信内容不能为空', 'EMPTY')
    const d = await this.request(API.send, {
      method: 'POST',
      referer: 'https://message.bilibili.com/',
      form: {
        'msg[sender_uid]': this.uid,
        'msg[receiver_id]': String(receiverId),
        'msg[receiver_type]': 1,
        'msg[msg_type]': 1,
        'msg[msg_status]': 0,
        'msg[content]': JSON.stringify({ content }),
        'msg[timestamp]': Math.floor(Date.now() / 1000),
        'msg[dev_id]': this.devId || '0',
      },
    })
    return { msgKey: String(d?.msg_key ?? '') }
  }
}
