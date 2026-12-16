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
        intro: '查看大肥鱼的 B 站私信状态与收发设置；人格、记忆和说话风格仍在「大肥鱼」那一节。',
        status: '状态：',
        statusRunning: '运行中',
        statusWithError: '已连接（最近一次轮询有错误）',
        statusNotOk: '未连接 / 最近出错',
        statusDisabled: '总开关已关闭',
        statusAllOff: '接收已关闭 · 发送已暂停',
        statusReceiveOff: '自动接收已关闭（仍可发送）',
        statusSendPaused: '正在接收（发送已暂停）',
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
        savedPreview: '已保存，正在重新加载；完成后点击“立即检查”即可更新预览',
        saveFailed: '保存失败：',
        invalidInterval: '轮询间隔必须是 1–1440 的整数分钟',
        checkNow: '立即检查',
        checking: '检查中…',
        checkHint: '只读取并整理新私信，不会发送私信。',
        checkDone: '检查完成，没有发现需要投递的新私信',
        checkDelivered: '检查完成，投递了 {count} 条新私信',
        checkBaseline: '检查完成，已记录现有会话作为基线',
        checkFailed: '检查失败：',
        configLoadFailed: '读取设置失败：',
        controlSettings: '收发与隐私',
        controlDesc: '保存后插件会重新加载。总开关仍由配置文件控制。',
        receiveLabel: '自动接收新私信',
        receiveDesc: '关闭后停止轮询 B 站，不再自动投递新消息；手动读取会话仍可用。',
        sendLabel: '允许发送私信',
        sendDesc: '关闭即暂停 bili_dm_send，不影响接收私信。',
        previewLabel: '显示并保存消息正文预览',
        previewDesc: '开启后，正文会显示在下方并写入本地状态文件；默认关闭。',
      },
      en: {
        title: 'Bilibili DM bridge',
        intro: 'View Dafeiyu’s Bilibili DM status and delivery controls; persona, memory, and speaking style remain in the Dafeiyu section.',
        status: 'Status: ',
        statusRunning: 'Running',
        statusWithError: 'Connected (last poll had an error)',
        statusNotOk: 'Not connected / last poll failed',
        statusDisabled: 'Master switch is off',
        statusAllOff: 'Receiving off · Sending paused',
        statusReceiveOff: 'Auto-receiving off (sending allowed)',
        statusSendPaused: 'Receiving (sending paused)',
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
        savedPreview: 'Saved and reloading; use “Check now” after it finishes to refresh previews',
        saveFailed: 'Save failed: ',
        invalidInterval: 'Polling interval must be an integer from 1 to 1440 minutes',
        checkNow: 'Check now',
        checking: 'Checking…',
        checkHint: 'Reads and queues new messages only; it never sends a direct message.',
        checkDone: 'Check complete; no new messages to deliver',
        checkDelivered: 'Check complete; delivered {count} new messages',
        checkBaseline: 'Check complete; current conversations were recorded as the baseline',
        checkFailed: 'Check failed: ',
        configLoadFailed: 'Failed to load settings: ',
        controlSettings: 'Receiving, sending, and privacy',
        controlDesc: 'Saving reloads the plugin. The master switch is still controlled by the config file.',
        receiveLabel: 'Automatically receive new messages',
        receiveDesc: 'When off, polling stops and no new messages are delivered automatically; manual reads remain available.',
        sendLabel: 'Allow sending messages',
        sendDesc: 'When off, bili_dm_send is paused without affecting incoming messages.',
        previewLabel: 'Show and save message previews',
        previewDesc: 'When on, message text appears below and is written to the local status file. Off by default.',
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

    function hideClientPreviews(status) {
      if (!status || !Array.isArray(status.sessions)) return status
      const hidden = (item) => (item ? { ...item, text: null, hidden: true } : null)
      return {
        ...status,
        previewsVisible: false,
        sessions: status.sessions.map((session) => ({
          ...session,
          lastMsg: null,
          lastReceived: hidden(session.lastReceived),
          lastReplied: hidden(session.lastReplied),
        })),
      }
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
        const [checking, setChecking] = React.useState(false)
        const [checkNote, setCheckNote] = React.useState('')
        const [checkErr, setCheckErr] = React.useState('')

        React.useEffect(() => ctx.locale.subscribe(() => setLocaleRevision((n) => n + 1)), [])

        const load = React.useCallback(() => {
          getJson('/dsh-fish-bili-dm/status')
            .then((v) => { setS(v); setErr('') })
            .catch((e) => setErr(String(e?.message ?? e)))
        }, [])

        const loadCfg = React.useCallback(() => {
          getJson('/dsh-fish-bili-dm/config')
            .then((v) => {
              if (!v?.ok) return
              setCfg({
                ...v,
                enabled: v.enabled !== false,
                receiveEnabled: v.receiveEnabled !== false,
                sendEnabled: v.sendEnabled !== false,
                showMessagePreviews: v.showMessagePreviews === true,
              })
              setCfgErr('')
            })
            .catch((e) => setCfgErr(t('configLoadFailed') + String(e?.message ?? e)))
        }, [])

        React.useEffect(() => {
          load()
          loadCfg()
          const timer = setInterval(load, 30000)
          return () => clearInterval(timer)
        }, [load, loadCfg])

        const saveCfg = async () => {
          if (!cfg || saving) return
          const previewWasOff = cfg.showMessagePreviews !== true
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
              body: JSON.stringify({
                ownerPollIntervalMin,
                othersPollIntervalMin,
                receiveEnabled: cfg.receiveEnabled !== false,
                sendEnabled: cfg.sendEnabled !== false,
                showMessagePreviews: cfg.showMessagePreviews === true,
              }),
            })
            const v = await r.json()
            if (!r.ok || !v?.ok) throw new Error(v?.error ?? ('HTTP ' + r.status))
            const next = {
              ...v,
              enabled: v.enabled !== false,
              receiveEnabled: v.receiveEnabled !== false,
              sendEnabled: v.sendEnabled !== false,
              showMessagePreviews: v.showMessagePreviews === true,
            }
            setCfg(next)
            setS((prev) => {
              if (!prev) return prev
              const updated = {
                ...prev,
                controls: {
                  enabled: next.enabled,
                  receiveEnabled: next.receiveEnabled,
                  sendEnabled: next.sendEnabled,
                },
                previewsVisible: next.showMessagePreviews,
              }
              return next.showMessagePreviews ? updated : hideClientPreviews(updated)
            })
            setCfgNote(t(previewWasOff && next.showMessagePreviews ? 'savedPreview' : 'saved'))
          } catch (e) {
            setCfgErr(t('saveFailed') + String(e?.message ?? e))
          } finally {
            setSaving(false)
          }
        }

        const checkNow = async () => {
          if (checking || saving) return
          setChecking(true)
          setCheckNote('')
          setCheckErr('')
          try {
            const r = await fetch('/dsh-fish-bili-dm/check', { method: 'POST' })
            let v = null
            try {
              v = await r.json()
            } catch {}
            if (!r.ok || !v?.ok) throw new Error(v?.error ?? ('HTTP ' + r.status))
            const note = v.baseline
              ? t('checkBaseline')
              : Number(v.delivered) > 0
                ? t('checkDelivered').replace('{count}', String(v.delivered))
                : t('checkDone')
            setCheckNote(note)
            load()
          } catch (e) {
            setCheckErr(t('checkFailed') + String(e?.message ?? e))
          } finally {
            setChecking(false)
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
        const toggleRow = { display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 13.5, lineHeight: '22px', cursor: 'pointer' }
        const toggleText = { display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }
        const inputStyle = { width: 84, padding: '4px 8px', border: '0.5px solid var(--dsw-alias-border-l2)', borderRadius: 6, background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)', fontSize: 13.5, lineHeight: '22px' }
        const buttonStyle = { padding: '4px 14px', border: '0.5px solid var(--dsw-alias-border-l2)', borderRadius: 6, background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--dsw-alias-label-primary)', cursor: 'pointer' }

        const controls = s?.controls || (cfg ? {
          enabled: cfg.enabled !== false,
          receiveEnabled: cfg.receiveEnabled !== false,
          sendEnabled: cfg.sendEnabled !== false,
        } : null)
        const masterEnabled = !controls || controls.enabled !== false
        const receiveEnabled = !controls || controls.receiveEnabled !== false
        const sendEnabled = !controls || controls.sendEnabled !== false
        const checkingNow = checking || s?.checking === true
        const status = controls && !masterEnabled
          ? t('statusDisabled')
          : controls && !receiveEnabled && !sendEnabled
            ? t('statusAllOff')
            : controls && !receiveEnabled
              ? t('statusReceiveOff')
              : controls && !sendEnabled
                ? t('statusSendPaused')
                : s
                  ? s.ok ? (s.lastError ? t('statusWithError') : t('statusRunning')) : t('statusNotOk')
                  : err ? t('loadFailed') : t('loading')
        const canCheck = masterEnabled && receiveEnabled && !checkingNow && !saving

        const pollFields = [
          ['ownerPollLabel', 'ownerPollIntervalMin'],
          ['othersPollLabel', 'othersPollIntervalMin'],
        ]
        const toggleFields = [
          ['receiveEnabled', 'receiveLabel', 'receiveDesc'],
          ['sendEnabled', 'sendLabel', 'sendDesc'],
          ['showMessagePreviews', 'previewLabel', 'previewDesc'],
        ]

        return h('div', { style: page },
          h('div', { style: header },
            h('h2', { style: heading }, t('title')),
            h('p', { style: intro }, t('intro')),
          ),
          h('div', { style: card },
            h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' } },
              h('div', { style: { display: 'flex', alignItems: 'baseline', gap: 8, fontSize: 15, lineHeight: '24px' } },
                h('span', { style: { color: 'var(--dsw-alias-label-secondary)' } }, t('status')),
                h('strong', { style: { fontWeight: 600 } }, status),
              ),
              h('button', {
                onClick: checkNow,
                disabled: !canCheck,
                style: { ...buttonStyle, opacity: canCheck ? 1 : 0.55, cursor: canCheck ? 'pointer' : 'default' },
              }, checkingNow ? t('checking') : t('checkNow')),
            ),
            h('div', { style: { ...dim, lineHeight: '22px' } }, t('checkHint')),
            checkErr ? h('div', { style: { color: 'var(--dsw-alias-state-error-primary)' } }, checkErr) : null,
            checkNote ? h('div', { style: { ...dim, color: 'var(--dsw-alias-state-success-primary)' } }, checkNote) : null,
            s && s.lastError ? h('div', { style: { color: 'var(--dsw-alias-state-error-primary)' } }, t('lastError') + s.lastError) : null,
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
              h('div', { style: statRow }, h('span', { style: statLabel }, t('lastPoll')), h('span', null, fmtTime(s && s.lastPollAt))),
              h('div', { style: statRow }, h('span', { style: statLabel }, t('deliveredToday')), h('span', null, s ? s.deliveredToday : '—', ' / ', t('sentToday'), s ? s.sentToday : '—')),
              h('div', { style: statRow }, h('span', { style: statLabel }, t('seenCount')), h('span', null, s ? s.seenCount : '—')),
            ),
          ),
          h('section', { style: group },
            h('h3', { style: groupTitle }, t('controlSettings')),
            h('div', { style: card },
              h('div', { style: { ...dim, lineHeight: '22px' } }, t('controlDesc')),
              cfg
                ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
                    toggleFields.map(([key, label, desc]) => h('label', { key, style: toggleRow },
                      h('input', {
                        type: 'checkbox',
                        checked: cfg[key] === true,
                        disabled: saving,
                        onChange: (e) => setCfg({ ...cfg, [key]: e.target.checked }),
                      }),
                      h('span', { style: toggleText },
                        h('span', { style: { fontWeight: 500 } }, t(label)),
                        h('span', { style: dim }, t(desc)),
                      ),
                    )),
                  )
                : h('div', { style: dim }, t('loading')),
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
          h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' } },
            cfgErr ? h('span', { style: { color: 'var(--dsw-alias-state-error-primary)' } }, cfgErr) : null,
            cfgNote ? h('span', { style: { ...dim, color: 'var(--dsw-alias-state-success-primary)' } }, cfgNote) : null,
            h('button', { onClick: saveCfg, disabled: saving || !cfg, style: buttonStyle }, saving ? t('saving') : t('save')),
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
