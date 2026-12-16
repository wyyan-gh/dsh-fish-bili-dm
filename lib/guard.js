/**
 * guard.js —— 收发两侧的文本处理。
 *
 * 入站：只做长度与不可见字符清理，真正的防注入由 dsh-fish 的 sanitizeForeign 负责。
 * 出站：抹掉本机路径与凭据样式；她不该在 B 站私信里说出这些。
 */

const SECRET = /(sessdata|bili_jct|dedeuserid|csrf|token|password|secret)\s*[=:]\s*\S+/gi
const WIN_PATH = /\b[A-Za-z]:\\(?:[^\\\s"'<>|]+\\)*[^\\\s"'<>|]*/g
const POSIX_PATH = /\/(?:home|Users|root|var|tmp|opt)\/[^\s"'（）()【】]+/g
const FISH_PATH = /~\/\.dsh(?:-fish)?[^\s"'（）()【】]*/g

export function sanitizeIncoming(text, max = 1000) {
  let t = String(text ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\r\n?/g, '\n')
    .trim()
  if (t.length > max) t = t.slice(0, max - 1) + '…'
  return t
}

export function sanitizeOutgoing(text, { max = 800 } = {}) {
  let t = String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .trim()
  t = t
    .replace(SECRET, '[已抹掉]')
    .replace(WIN_PATH, '[路径]')
    .replace(POSIX_PATH, '[路径]')
    .replace(FISH_PATH, '[路径]')
  if (t.length > max) t = t.slice(0, max - 1) + '…'
  return t
}

/** attribute 位掩码：1=我关注他，2=他关注我，6=互关。 */
export function isMutual(attribute) {
  return (Number(attribute) & 6) === 6
}

export function relationLabel(attribute, owner = false) {
  if (owner) return 'owner'
  if (isMutual(attribute)) return 'mutual'
  return 'other'
}
