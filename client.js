/**
 * client.js —— 设置页「B 站私信桥」那一节的界面（只读状态 + 轮询设置）。
 *
 * 与 fish 的 settings.section 同一挂法：settings.section 插槽里注册一个 section。
 * 数据走同源 /dsh-fish-bili-dm/status 与 /dsh-fish-bili-dm/config。
 * 可见文案走 Client locale 服务（zh / en），主题颜色用 --dsw-alias-* token。
 */
window.__ModuleLoader__.load({
  id: 'dsh-fish-bili-dm',
  factory(require) {
    const NS = 'dsh-fish-bili-dm'
    const React = require('react')
    const h = React.createElement

    const DICT = {
      zh: {
        title: 'B 站私信桥',
        intro: '大肥鱼的 B 站私信收发状态。只读；人格、记忆和说话风格仍在「大肥鱼」那一节。',
        status: '状态：',
        statusRunning: '运行中',
        statusWithError: '已连接（最近一次轮询有错误）',
        statusNotOk: '未连接 / 最近出错',
        loading: '读取中…',
        loadFailed: '读取失败',
        lastError: '最近错误：',
        lastPoll: '上次轮询：',
        deliveredToday: '今日投递：',
        sentToday: '今日发送：',
        seenCount: '去重缓存：',
        recentTitle: '最近的私信会话',
        empty: '还没有会话数据。',
        unknownName: '（未知）',
        uid: 'UID ',
        nonText: '（非文字消息）',
        previewHidden: '（内容已隐藏）',
        lastReceived: '大肥鱼接收的',
        lastReplied: '大肥鱼回复的',
        pollSettings: '轮询设置',
        pollSettingsDesc: '主人和其他互关的人分开计时，单位：分钟（1–1440 的整数）。',
        ownerPollLabel: '主人轮询间隔（分钟）',
        othersPollLabel: '其他互关轮询间隔（分钟）',
        save: '保存',
        saving: '保存中…',
        saved: '已保存，正在重新加载插件',
        saveFailed: '保存失败：',
        invalidInterval: '轮询间隔必须是 1–1440 的整数分钟',
      },
      en: {
        title: 'Bilibili DM bridge',
        intro: 'Bilibili direct-message status for Dafeiyu. Read-only; persona, memory, and speaking style remain in the Dafeiyu section.',
        status: 'Status: ',
        statusRunning: 'Running',
        statusWithError: 'Connected (last poll had an error)',
        statusNotOk: 'Not connected / last poll failed',
        loading: 'Loading…',
        loadFailed: 'Load failed',
        lastError: 'Last error: ',
        lastPoll: 'Last poll: ',
        deliveredToday: 'Delivered today: ',
        sentToday: 'Sent today: ',
        seenCount: 'Dedupe cache: ',
        recentTitle: 'Recent conversations',
        empty: 'No conversation data yet.',
        unknownName: '(unknown)',
        uid: 'UID ',
        nonText: '(non-text message)',
        previewHidden: '(content hidden)',
        lastReceived: 'Received by Dafeiyu',
        lastReplied: 'Replied by Dafeiyu',
        pollSettings: 'Polling intervals',
        pollSettingsDesc: 'Time owner and other mutual-follow chats separately. Unit: minutes (integer 1–1440).',
        ownerPollLabel: 'Owner polling interval (minutes)',
        othersPollLabel: 'Other mutual-follow polling interval (minutes)',
        save: 'Save',
        saving: 'Saving…',
        saved: 'Saved, reloading plugin',
        saveFailed: 'Save failed: ',
        invalidInterval: 'Polling interval must be an integer from 1 to 1440 minutes',
      },
    }

    const fmtTime = (ms) => {
      if (!ms) return '—'
      try {
        return new Date(ms).toLocaleString(undefined, { hour12: false })
      } catch {
        return String(ms)
      }
    }

    async function getJson(url) {
      const r = await fetch(url, { cache: 'no-store' })
      if (!r.ok) throw new Error('HTTP ' + r.status)
      return r.json()
    }

    /** 设置导航的专属图标：沿用 icon.svg 的信封+圆点轮廓，用 currentColor 融入设置导航的单色线条图标。 */
    function SectionIcon({ size = 16 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 64 64', fill: 'none', 'aria-hidden': 'true', style: { display: 'block' } },
        h('path', { d: 'M14 22h36a4 4 0 0 1 4 4v20a4 4 0 0 1-4 4H14a4 4 0 0 1-4-4V26a4 4 0 0 1 4-4z', stroke: 'currentColor', strokeWidth: 4, strokeLinejoin: 'round' }),
        h('path', { d: 'M12 25l20 14 20-14', stroke: 'currentColor', strokeWidth: 4, strokeLinecap: 'round', strokeLinejoin: 'round' }),
        h('circle', { cx: 50, cy: 18, r: 6, fill: 'currentColor' }),
      )
    }

    function makeSection(ctx) {
      const t = ctx.locale.bind(NS)

      return function Section() {
        const [s, setS] = React.useState(null)
        const [err, setErr] = React.useState('')
        const [, setLocaleRevision] = React.useState(0)
        const [cfg, setCfg] = React.useState(null)
        const [cfgErr, setCfgErr] = React.useState('')
        const [cfgNote, setCfgNote] = React.useState('')
        const [saving, setSaving] = React.useState(false)

        React.useEffect(() => ctx.locale.subscribe(() => setLocaleRevision((n) => n + 1)), [])

        const load = React.useCallback(() => {
          getJson('/dsh-fish-bili-dm/status')
            .then((v) => { setS(v); setErr('') })
            .catch((e) => setErr(String(e?.message ?? e)))
        }, [])

        const loadCfg = React.useCallback(() => {
          getJson('/dsh-fish-bili-dm/config')
            .then((v) => { if (v?.ok) setCfg(v) })
            .catch((e) => setCfgErr(t('saveFailed') + String(e?.message ?? e)))
        }, [])

        React.useEffect(() => {
          load()
          loadCfg()
          const timer = setInterval(load, 30000)
          return () => clearInterval(timer)
        }, [load, loadCfg])

        const saveCfg = async () => {
          if (!cfg || saving) return
          const ownerPollIntervalMin = Number(cfg.ownerPollIntervalMin)
          const othersPollIntervalMin = Number(cfg.othersPollIntervalMin)
          const valid = (n) => Number.isInteger(n) && n >= 1 && n <= 1440
          if (!valid(ownerPollIntervalMin) || !valid(othersPollIntervalMin)) {
            setCfgErr(t('saveFailed') + t('invalidInterval'))
            return
          }
          setSaving(true)
          setCfgErr('')
          setCfgNote('')
          try {
            const r = await fetch('/dsh-fish-bili-dm/config', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ ownerPollIntervalMin, othersPollIntervalMin }),
            })
            const v = await r.json()
            if (!v?.ok) throw new Error(v?.error ?? ('HTTP ' + r.status))
            setCfg(v)
            setCfgNote(t('saved'))
          } catch (e) {
            setCfgErr(t('saveFailed') + String(e?.message ?? e))
          } finally {
            setSaving(false)
          }
        }

        // 对齐「通用设置」页：section 根 gap 28，组内 gap 10，标题 18/28/500。
        const page = { display: 'flex', flexDirection: 'column', gap: 28, width: '100%', minWidth: 0, padding: '8px 0', color: 'var(--dsw-alias-label-primary)' }
        const header = { display: 'flex', flexDirection: 'column', gap: 8 }
        const heading = { margin: 0, fontSize: 18, lineHeight: '28px', fontWeight: 500 }
        const intro = { margin: 0, color: 'var(--dsw-alias-label-secondary)', fontSize: 13, lineHeight: '22px' }
        const card = { border: '0.5px solid var(--dsw-alias-border-l2)', borderRadius: 10, padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 6 }
        const dim = { color: 'var(--dsw-alias-label-secondary)', fontSize: 12.5 }
        const statRow = { display: 'flex', alignItems: 'baseline', gap: 8, fontSize: 13.5, lineHeight: '22px' }
        const statLabel = { color: 'var(--dsw-alias-label-secondary)', flex: 'none' }
        const group = { display: 'flex', flexDirection: 'column', gap: 10 }
        const groupTitle = { margin: 0, fontSize: 13, lineHeight: '22px', fontWeight: 500 }
        const sessionList = { display: 'flex', flexDirection: 'column', gap: 10 }
        const sessionCard = { ...card, gap: 4 }
        const fieldRow = { display: 'flex', alignItems: 'center', gap: 10, fontSize: 13.5, lineHeight: '22px' }
        const inputStyle = { width: 84, padding: '4px 8px', border: '0.5px solid var(--dsw-alias-border-l2)', borderRadius: 6, background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)', fontSize: 13.5, lineHeight: '22px' }
        const buttonStyle = { padding: '4px 14px', border: '0.5px solid var(--dsw-alias-border-l2)', borderRadius: 6, background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--dsw-alias-label-primary)', cursor: 'pointer' }

        const status = s
          ? s.ok ? (s.lastError ? t('statusWithError') : t('statusRunning')) : t('statusNotOk')
          : err ? t('loadFailed') : t('loading')

        const pollFields = [
          ['ownerPollLabel', 'ownerPollIntervalMin'],
          ['othersPollLabel', 'othersPollIntervalMin'],
        ]

        return h('div', { style: page },
          h('div', { style: header },
            h('h2', { style: heading }, t('title')),
            h('p', { style: intro }, t('intro')),
          ),
          h('div', { style: card },
            h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 8, fontSize: 15, lineHeight: '24px' } },
              h('span', { style: { color: 'var(--dsw-alias-label-secondary)' } }, t('status')),
              h('strong', { style: { fontWeight: 600 } }, status),
            ),
            s && s.lastError ? h('div', { style: { color: 'var(--dsw-alias-state-error-primary)' } }, t('lastError') + s.lastError) : null,
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
              h('div', { style: statRow }, h('span', { style: statLabel }, t('lastPoll')), h('span', null, fmtTime(s && s.lastPollAt))),
              h('div', { style: statRow }, h('span', { style: statLabel }, t('deliveredToday')), h('span', null, s ? s.deliveredToday : '—', ' / ', t('sentToday'), s ? s.sentToday : '—')),
              h('div', { style: statRow }, h('span', { style: statLabel }, t('seenCount')), h('span', null, s ? s.seenCount : '—')),
            ),
          ),
          h('section', { style: group },
            h('h3', { style: groupTitle }, t('pollSettings')),
            h('div', { style: card },
              h('div', { style: { ...dim, lineHeight: '22px' } }, t('pollSettingsDesc')),
              cfg
                ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
                    pollFields.map(([label, key]) => h('label', { key, style: fieldRow },
                      h('span', null, t(label)),
                      h('input', { type: 'number', min: 1, max: 1440, step: 1, value: cfg[key], disabled: saving, style: inputStyle, onChange: (e) => setCfg({ ...cfg, [key]: e.target.value }) }),
                    )),
                  )
                : h('div', { style: dim }, t('loading')),
            ),
          ),
          h('section', { style: group },
            h('h3', { style: groupTitle }, t('recentTitle')),
            !s
              ? h('div', { style: { ...dim, lineHeight: '22px' } }, err ? t('loadFailed') + ': ' + err : t('loading'))
              : (s.sessions || []).length === 0
                ? h('div', { style: { ...dim, lineHeight: '22px' } }, t('empty'))
                : h('div', { style: sessionList },
                    (s.sessions || []).map((x) => {
                      const rows = []
                      if (x.lastReceived && (x.lastReceived.text || x.lastReceived.hidden)) rows.push({ key: 'received', label: t('lastReceived'), text: x.lastReceived.text, hidden: x.lastReceived.hidden === true, color: 'var(--dsw-alias-label-secondary)' })
                      if (x.lastReplied && (x.lastReplied.text || x.lastReplied.hidden)) rows.push({ key: 'replied', label: t('lastReplied'), text: x.lastReplied.text, hidden: x.lastReplied.hidden === true, color: 'var(--dsw-alias-brand-primary)' })
                      if (rows.length === 0 && x.lastMsg) rows.push({ key: 'fallback', label: x.lastFromMe === true ? t('lastReplied') : t('lastReceived'), text: x.lastMsg, color: x.lastFromMe === true ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-secondary)' })
                      return h('div', { key: x.talkerId, style: sessionCard },
                        h('div', { style: { minWidth: 0, fontWeight: 600 } }, x.name || t('unknownName'), ' ', h('span', { style: dim }, t('uid') + x.talkerId)),
                        rows.map((row) => h('div', { key: row.key, style: { display: 'flex', alignItems: 'baseline', gap: 8, fontSize: 13.5, lineHeight: '22px' } },
                          h('span', { style: { flex: 'none', fontSize: 11.5, lineHeight: '18px', color: row.color } }, row.label),
                          h('span', { style: { minWidth: 0 } }, row.hidden ? t('previewHidden') : (row.text || t('nonText'))),
                        )),
                      )
                    }),
                  ),
          ),
          h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' } },
            cfgErr ? h('span', { style: { color: 'var(--dsw-alias-state-error-primary)' } }, cfgErr) : null,
            cfgNote ? h('span', { style: { ...dim, color: 'var(--dsw-alias-state-success-primary)' } }, cfgNote) : null,
            h('button', { onClick: saveCfg, disabled: saving || !cfg, style: buttonStyle }, saving ? t('saving') : t('save')),
          ),
        )
      }
    }

    function apply(ctx) {
      const t = ctx.locale.bind(NS)
      ctx.effect(() => ctx.locale.register(NS, DICT), 'dsh-fish-bili-dm: locale')
      ctx.effect(
        () => ctx.slots.inject('settings.section', () => ctx.slots.register(
          { name: 'settings.section', id: 'dsh-fish-bili-dm', order: 8, label: () => t('title') },
          makeSection(ctx),
        )),
        'dsh-fish-bili-dm: settings section',
      )
      ctx.effect(
        () => ctx.slots.inject('settings.section.icon', () => ctx.slots.register(
          { name: 'settings.section.icon', id: 'dsh-fish-bili-dm' }, SectionIcon,
        )),
        'dsh-fish-bili-dm: settings section icon',
      )
    }

    return { inject: ['slots', 'locale'], apply }
  },
})
