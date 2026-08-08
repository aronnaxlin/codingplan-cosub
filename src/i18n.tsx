import React, { createContext, useCallback, useContext, useMemo, useState } from 'react'

export type Locale = 'zh' | 'en'

const STORAGE_KEY = 'kcp_locale'

function detectLocale(): Locale {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored === 'zh' || stored === 'en') return stored
  } catch {}
  const nav = typeof navigator !== 'undefined' ? navigator.language || '' : ''
  return nav.toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

const dict: Record<string, { zh: string; en: string }> = {
  // ---------- common ----------
  'common.copy': { zh: '复制', en: 'Copy' },
  'common.copied': { zh: '已复制到剪贴板', en: 'Copied to clipboard' },
  'common.copyFailed': { zh: '复制失败，请手动选择文本', en: "Couldn't copy — select the text manually" },
  'common.cancel': { zh: '取消', en: 'Cancel' },
  'common.delete': { zh: '删除', en: 'Delete' },
  'common.create': { zh: '创建', en: 'Create' },
  'common.refresh': { zh: '刷新', en: 'Refresh' },
  'common.logout': { zh: '退出登录', en: 'Sign out' },
  'common.close': { zh: '关闭', en: 'Close' },
  'common.active': { zh: '启用中', en: 'Active' },
  'common.paused': { zh: '已暂停', en: 'Paused' },
  'common.unassigned': { zh: '未分配', en: 'Unassigned' },
  'common.unlimited': { zh: '不限', en: 'Unlimited' },
  'common.never': { zh: '从未使用', en: 'Never used' },
  'common.unknown': { zh: '未知', en: 'Unknown' },
  'common.loadFailed': { zh: '加载失败，请稍后重试。', en: "Couldn't load your data. Please try again." },
  'common.expandSidebar': { zh: '展开侧边栏', en: 'Expand sidebar' },
  'common.collapseSidebar': { zh: '收起侧边栏', en: 'Collapse sidebar' },
  'common.toLight': { zh: '切换到亮色模式', en: 'Switch to light mode' },
  'common.toDark': { zh: '切换到暗色模式', en: 'Switch to dark mode' },
  'common.switchLang': { zh: 'Switch to English', en: '切换到中文' },
  'common.loading': { zh: '加载中…', en: 'Loading…' },

  // ---------- brand ----------
  'brand.tagline': { zh: '团队额度网关', en: 'Team quota gateway' },
  'brand.adminPanel': { zh: '管理后台', en: 'Admin console' },
  'brand.userPanel': { zh: '成员面板', en: 'Member panel' },

  // ---------- login ----------
  'login.subtitle': {
    zh: '登录后即可管理团队的访问密钥与额度。',
    en: "Sign in to manage your team's access keys and quota."
  },
  'login.username': { zh: '用户名', en: 'Username' },
  'login.password': { zh: '密码', en: 'Password' },
  'login.submit': { zh: '登录', en: 'Sign in' },
  'login.loading': { zh: '正在登录…', en: 'Signing in…' },
  'login.failed': { zh: '用户名或密码不正确。', en: 'Incorrect username or password.' },

  // ---------- nav ----------
  'nav.dashboard': { zh: '总览', en: 'Overview' },
  'nav.keys': { zh: '密钥管理', en: 'Access keys' },
  'nav.usage': { zh: '审计日志', en: 'Audit log' },
  'nav.settings': { zh: '设置', en: 'Settings' },
  'nav.users': { zh: '成员管理', en: 'Members' },
  'nav.myKeys': { zh: '我的密钥', en: 'My keys' },
  'nav.password': { zh: '修改密码', en: 'Password' },

  // ---------- page subtitles ----------
  'sub.dashboard': {
    zh: '实时掌握团队的额度消耗和代理运行状况。',
    en: "A live view of your team's quota use and proxy health."
  },
  'sub.keys': {
    zh: '为每位成员分配独立密钥，并按比例切分账号总额度。',
    en: 'Give each member their own key and split the account quota between them.'
  },
  'sub.usage': {
    zh: '所有经过代理的调用明细，方便排查问题和对账。',
    en: 'Every call that went through the proxy — for troubleshooting and reconciliation.'
  },
  'sub.settings': {
    zh: '配置上游连接、额度分配和官方额度同步。',
    en: 'Configure the upstream connection, quota allocation and official quota sync.'
  },
  'sub.users': {
    zh: '管理团队成员的账号与访问权限。',
    en: 'Manage member accounts and what they can access.'
  },
  'sub.myKeys': {
    zh: '查看分配给你的密钥，以及各时间窗口的剩余额度。',
    en: 'Your assigned keys and how much quota is left in each window.'
  },
  'sub.myUsage': {
    zh: '这里只显示你名下密钥产生的调用记录。',
    en: 'Only calls made with keys assigned to you appear here.'
  },
  'sub.password': {
    zh: '定期更换密码，保障账号安全。',
    en: 'Change your password regularly to keep your account secure.'
  },

  // ---------- upstream status ----------
  'status.upstreamReady': { zh: '上游已连接', en: 'Upstream connected' },
  'status.upstreamMissing': { zh: '上游未配置', en: 'Upstream not configured' },
  'status.upstreamReadyHint': {
    zh: '服务器已配置上游 API Key，代理可以正常转发请求。',
    en: 'The server has an upstream API key — the proxy can forward requests.'
  },
  'status.upstreamMissingHint': {
    zh: '请在服务器上设置 CODING_PLAN_API_KEY 环境变量，否则所有请求都会失败。',
    en: 'Set the CODING_PLAN_API_KEY environment variable on the server, or every request will fail.'
  },

  // ---------- dashboard ----------
  'dash.keys': { zh: '访问密钥', en: 'Access keys' },
  'dash.keysHint': { zh: '{active} 个启用中，共 {total} 个', en: '{active} active of {total}' },
  'dash.todayRequests': { zh: '今日请求', en: 'Requests today' },
  'dash.todayTokens': { zh: '今日 Tokens', en: 'Tokens today' },
  'dash.allTime': { zh: '累计 {n}', en: '{n} all time' },
  'dash.latency': { zh: '平均延迟', en: 'Average latency' },
  'dash.errors': { zh: '{n} 次请求失败', en: '{n} failed requests' },
  'dash.memberUsage': { zh: '成员额度使用', en: 'Quota by member' },
  'dash.memberUsageHint': {
    zh: '每人默认 {percent}%，另留 {reserve}% 作为机动。',
    en: 'Each member gets {percent}% by default, with {reserve}% held in reserve.'
  },
  'dash.noKeys': {
    zh: '还没有创建任何密钥。到「密钥管理」为第一位成员创建一把。',
    en: 'No keys yet. Head to Access keys to create one for your first member.'
  },

  // ---------- official quota ----------
  'official.title': { zh: '官方实时额度', en: 'Official quota' },
  'official.passive': {
    zh: '手动刷新，或在上游返回 429 时自动查询。',
    en: 'Refreshed manually, or automatically when the upstream returns 429.'
  },
  'official.auto': {
    zh: '每 {min} 分钟自动刷新 · 下次 {countdown}后',
    en: 'Auto-refresh every {min} min · next in {countdown}'
  },
  'official.refreshNow': { zh: '立即刷新', en: 'Refresh now' },
  'official.notFetched': {
    zh: '尚未查询官方额度。这项功能默认关闭，可以在「设置」页开启。',
    en: 'No official quota data yet. This is off by default — you can enable it under Settings.'
  },
  'official.session': { zh: '5 小时窗口', en: '5-hour window' },
  'official.weekly': { zh: '7 天窗口', en: '7-day window' },
  'official.parallel': { zh: '并发上限', en: 'Concurrency limit' },
  'official.parallelHint': { zh: '官方返回的 parallel.limit', en: 'Reported upstream as parallel.limit' },
  'official.lastFetch': { zh: '上次刷新', en: 'Last refreshed' },
  'official.failed': { zh: '官方额度查询失败', en: "Couldn't fetch the official quota" },
  'official.failedHint': {
    zh: '代理不会伪装成官方客户端，因此这里保留了原始错误信息，方便你判断原因。',
    en: "The proxy doesn't spoof the official client, so the raw error is kept here for you to judge."
  },
  'official.used': { zh: '已用 {pct}%', en: '{pct}% used' },
  'official.reported': { zh: '官方上报值', en: 'As reported upstream' },
  'official.resetIn': { zh: '{t}后重置', en: 'Resets in {t}' },

  // ---------- quota lines ----------
  'quota.req5h': { zh: '5 小时请求', en: 'Requests · 5h' },
  'quota.tok5h': { zh: '5 小时加权 Tokens', en: 'Weighted tokens · 5h' },
  'quota.req7d': { zh: '7 天请求', en: 'Requests · 7d' },
  'quota.tok7d': { zh: '7 天加权 Tokens', en: 'Weighted tokens · 7d' },
  'quota.remaining': { zh: '剩余 {n}', en: '{n} left' },
  'quota.inferred': { zh: '推算总量 {n}', en: 'est. pool {n}' },
  'quota.share': { zh: '占总池 {n}%', en: '{n}% of pool' },

  // ---------- keys ----------
  'keys.intro': {
    zh: '每位成员一把密钥。真正的上游 Key 只保存在服务器上，任何人都看不到。',
    en: 'One key per member. The real upstream key stays on the server and is never shown.'
  },
  'keys.new': { zh: '新建密钥', en: 'New key' },
  'keys.formTitle': { zh: '新建访问密钥', en: 'Create an access key' },
  'keys.formHint': {
    zh: '占比默认取自「设置 → 额度分配」里的人数和预留比例，也可以在这里单独调整。',
    en: 'The share is prefilled from Settings → Quota allocation, and you can override it here.'
  },
  'keys.name': { zh: '名称', en: 'Name' },
  'keys.namePlaceholder': { zh: '例如：张三的开发机', en: "e.g. Alex's laptop" },
  'keys.assignee': { zh: '分配给', en: 'Assigned to' },
  'keys.share': { zh: '占总池比例 %', en: 'Share of pool %' },
  'keys.concurrency': { zh: '并发上限', en: 'Max concurrent requests' },
  'keys.notes': { zh: '备注', en: 'Notes' },
  'keys.notesPlaceholder': { zh: '选填，例如用途或有效期', en: 'Optional — purpose, expiry, anything useful' },
  'keys.thName': { zh: '名称', en: 'Name' },
  'keys.thKey': { zh: '密钥', en: 'Key' },
  'keys.thAssignee': { zh: '分配给', en: 'Assigned to' },
  'keys.thShare': { zh: '占总池', en: 'Share' },
  'keys.th5h': { zh: '5 小时 请求 / Token', en: '5h req / tok' },
  'keys.th7d': { zh: '7 天 请求 / Token', en: '7d req / tok' },
  'keys.thConcurrency': { zh: '并发', en: 'Concurrency' },
  'keys.thLastUsed': { zh: '最近使用', en: 'Last used' },
  'keys.thStatus': { zh: '状态', en: 'Status' },
  'keys.thActions': { zh: '操作', en: 'Actions' },
  'keys.copyFull': { zh: '复制完整密钥', en: 'Copy the full key' },
  'keys.rotate': { zh: '轮换密钥', en: 'Rotate key' },
  'keys.rotateConfirm': {
    zh: '轮换后，「{name}」的旧密钥会立即失效，正在使用它的客户端需要更新配置。确定继续吗？',
    en: 'Rotating "{name}" invalidates the old key immediately — any client using it will need updating. Continue?'
  },
  'keys.deleteConfirm': {
    zh: '删除「{name}」后，正在使用它的客户端会立即无法访问。此操作不可撤销，确定继续吗？',
    en: 'Deleting "{name}" immediately cuts off any client using it. This cannot be undone. Continue?'
  },
  'keys.empty': {
    zh: '还没有密钥。点击「新建密钥」为第一位成员创建一把。',
    en: 'No keys yet. Use “New key” to create one for your first member.'
  },
  'keys.togglePause': { zh: '点击暂停这把密钥', en: 'Click to pause this key' },
  'keys.toggleResume': { zh: '点击重新启用这把密钥', en: 'Click to reactivate this key' },
  'keys.created': { zh: '密钥已创建', en: 'Key created' },
  'keys.rotated': { zh: '密钥已轮换', en: 'Key rotated' },
  'keys.newSecretHint': {
    zh: '复制后发给对应成员，让他们填到客户端的 API Key 里。',
    en: 'Copy it and send it to the member to use as their API key.'
  },
  'keys.saved': { zh: '已保存', en: 'Saved' },
  'keys.deleted': { zh: '密钥已删除', en: 'Key deleted' },
  'keys.renameHint': { zh: '改完后点击其他位置即可保存', en: 'Click outside the field to save' },
  'keys.shareHint': { zh: '改完后点击其他位置即可保存', en: 'Click outside the field to save' },

  // ---------- usage / audit ----------
  'usage.thTime': { zh: '时间', en: 'Time' },
  'usage.thKey': { zh: '密钥', en: 'Key' },
  'usage.thStatus': { zh: '状态', en: 'Status' },
  'usage.thModel': { zh: '模型', en: 'Model' },
  'usage.thTokens': { zh: 'Tokens', en: 'Tokens' },
  'usage.thLatency': { zh: '延迟', en: 'Latency' },
  'usage.thClient': { zh: '客户端', en: 'Client' },
  'usage.thError': { zh: '错误', en: 'Error' },
  'usage.empty': {
    zh: '还没有调用记录。通过代理发起第一次请求后，明细会出现在这里。',
    en: 'No calls yet. Once a request goes through the proxy, it will show up here.'
  },
  'usage.count': { zh: '最近 {n} 条调用记录', en: 'The {n} most recent calls' },

  // ---------- users ----------
  'users.intro': {
    zh: '创建账号后，把用户名和密码发给对应成员，他们就能登录查看自己的密钥和用量。',
    en: 'Create an account, then send the credentials to the member — they can sign in to see their own keys and usage.'
  },
  'users.new': { zh: '新建成员', en: 'New member' },
  'users.formTitle': { zh: '新建成员账号', en: 'Create a member account' },
  'users.username': { zh: '用户名', en: 'Username' },
  'users.password': { zh: '初始密码', en: 'Initial password' },
  'users.role': { zh: '角色', en: 'Role' },
  'users.roleUser': { zh: '普通成员', en: 'Member' },
  'users.roleAdmin': { zh: '管理员', en: 'Admin' },
  'users.roleHint': {
    zh: '管理员可以管理所有密钥、成员和设置；普通成员只能看到自己的密钥和调用记录。',
    en: 'Admins manage all keys, members and settings. Members only see their own keys and calls.'
  },
  'users.thUsername': { zh: '用户名', en: 'Username' },
  'users.thRole': { zh: '角色', en: 'Role' },
  'users.thKeys': { zh: '持有密钥', en: 'Keys' },
  'users.thCreated': { zh: '创建时间', en: 'Created' },
  'users.thActions': { zh: '操作', en: 'Actions' },
  'users.resetPassword': { zh: '重置密码', en: 'Reset password' },
  'users.resetPrompt': { zh: '为「{name}」设置新密码：', en: 'New password for "{name}":' },
  'users.resetDone': { zh: '密码已重置，记得把新密码发给该成员。', en: 'Password reset — remember to send the new one to the member.' },
  'users.deleteConfirm': {
    zh: '删除「{name}」后，其名下的密钥会变成未分配状态（密钥本身不会被删除）。确定继续吗？',
    en: 'Deleting "{name}" leaves their keys in place but unassigned. Continue?'
  },
  'users.created': { zh: '成员账号已创建', en: 'Member account created' },
  'users.deleted': { zh: '成员已删除', en: 'Member deleted' },
  'users.createFailed': { zh: '创建失败，用户名可能已被占用。', en: "Couldn't create the account — the username may already be taken." },
  'users.deleteFailed': { zh: '删除失败，请稍后重试。', en: "Couldn't delete the account. Please try again." },
  'users.resetFailed': { zh: '重置密码失败，请稍后重试。', en: "Couldn't reset the password. Please try again." },
  'users.empty': { zh: '还没有成员账号。', en: 'No member accounts yet.' },

  // ---------- member panel ----------
  'my.keys': { zh: '我的密钥', en: 'My keys' },
  'my.keysHint': { zh: '已分配给你', en: 'assigned to you' },
  'my.empty': {
    zh: '还没有分配给你的密钥，请联系管理员为你创建一把。',
    en: 'No keys assigned to you yet — ask your admin to create one.'
  },

  // ---------- password ----------
  'pwd.title': { zh: '修改密码', en: 'Change password' },
  'pwd.current': { zh: '当前密码', en: 'Current password' },
  'pwd.new': { zh: '新密码', en: 'New password' },
  'pwd.confirm': { zh: '确认新密码', en: 'Confirm new password' },
  'pwd.mismatch': { zh: '两次输入的新密码不一致。', en: "The two new passwords don't match." },
  'pwd.done': { zh: '密码已更新。', en: 'Your password has been updated.' },
  'pwd.failed': { zh: '修改失败，请确认当前密码是否正确。', en: "Couldn't change your password — check that the current one is correct." },
  'pwd.submit': { zh: '更新密码', en: 'Update password' },

  // ---------- settings ----------
  'set.proxy': { zh: '代理连接', en: 'Proxy connection' },
  'set.proxyHint': {
    zh: '上游 API Key 只从服务器环境变量读取，不会显示在这个页面上。',
    en: 'The upstream API key is read from a server environment variable and never shown on this page.'
  },
  'set.baseUrl': { zh: '上游 Base URL', en: 'Upstream base URL' },
  'set.globalConcurrency': { zh: '全局并发上限', en: 'Global concurrency limit' },
  'set.keepDays': { zh: '日志保留天数', en: 'Keep logs for (days)' },
  'set.mfjs': { zh: '为 Kimi / Moonshot 净化工具 Schema', en: 'Normalize tool schemas for Kimi / Moonshot' },
  'set.mfjsHint': {
    zh: '只在上游是 Kimi / Moonshot 时开启。它会把工具定义里的 JSON Schema 转成 Moonshot 接受的写法，修正那些会导致 400 报错的细节；本来就合法的定义不受影响。默认关闭。',
    en: 'Turn this on only when the upstream is Kimi / Moonshot. It rewrites tool JSON Schemas into the form Moonshot accepts, fixing the details that would otherwise return a 400. Schemas that are already valid pass through untouched. Off by default.'
  },
  'set.quotaCheck': { zh: '官方额度同步', en: 'Official quota sync' },
  'set.quotaCheckHint': {
    zh: '用服务器上的 API Key 查询官方剩余额度，让分配更贴近真实用量。',
    en: "Uses the server's API key to read your real remaining quota, so allocation tracks actual usage."
  },
  'set.quotaEnable': { zh: '启用官方额度同步', en: 'Enable official quota sync' },
  'set.interval': { zh: '自动刷新间隔（分钟，0 表示关闭）', en: 'Auto-refresh interval (minutes, 0 to disable)' },
  'set.ua': { zh: '查询用 User-Agent', en: 'User-Agent for quota checks' },
  'set.on429': { zh: '上游返回 429 时自动刷新一次', en: 'Refresh automatically when the upstream returns 429' },
  'set.refreshNow': { zh: '立即刷新官方额度', en: 'Refresh official quota now' },
  'set.identity': { zh: '当前查询身份：{ua}。', en: 'Quota checks identify as: {ua}.' },
  'set.intervalOn': { zh: '每 {n} 分钟自动刷新一次。', en: 'Refreshing every {n} minutes.' },
  'set.intervalOff': {
    zh: '定时刷新已关闭，只在你手动刷新或上游返回 429 时才查询。',
    en: 'Scheduled refresh is off — quota is only checked when you refresh manually or after a 429.'
  },
  'set.quotaDisabledNotice': { zh: '请先启用官方额度同步。', en: 'Turn on official quota sync first.' },
  'set.allocation': { zh: '额度分配', en: 'Quota allocation' },
  'set.allocationHint': {
    zh: '每人默认占比 =（100% − 预留比例）÷ 人数。',
    en: 'Default share = (100% − reserve) ÷ member count.'
  },
  'set.memberCount': { zh: '人数', en: 'Member count' },
  'set.reserve': { zh: '预留比例 %', en: 'Reserve %' },
  'set.currentShare': { zh: '当前每人默认占比', en: 'Current default share' },
  'set.applyAll': { zh: '应用到所有密钥', en: 'Apply to all keys' },
  'set.applyAllConfirm': {
    zh: '这会用新的默认占比覆盖所有密钥当前的比例设置。确定继续吗？',
    en: 'This overwrites the share on every existing key with the new default. Continue?'
  },
  'set.applyAllDone': { zh: '已应用到所有密钥。', en: 'Applied to all keys.' },
  'set.sync': { zh: '同步策略', en: 'Sync strategy' },
  'set.syncHint': {
    zh: '官方百分比只用来动态估算 token 总池；你在下面设定的请求上限始终是硬限制。Token 按成本加权计数：未命中输入 1x、缓存命中 0.1x、缓存写入 1.25x、输出 5x。',
    en: 'Official percentages only estimate the token pool — the request limits below are always hard caps. Tokens are counted by cost weight: uncached input 1x, cache read 0.1x, cache write 1.25x, output 5x.'
  },
  'set.extWeight': { zh: '外部消耗权重（0–1）', en: 'External usage weight (0–1)' },
  'set.extWeightHint': {
    zh: '当官方统计的消耗明显高于代理记录时，差额先从预留池扣除，再按这个权重压缩每个人的剩余额度。设为 0 表示完全忽略代理之外的消耗。',
    en: "When the official numbers run ahead of what the proxy logged, the gap comes out of the reserve first, then shrinks everyone's remaining quota by this weight. Set it to 0 to ignore usage from outside the proxy."
  },
  'set.pool': { zh: '账号总额度', en: 'Account quota pool' },
  'set.poolHint': { zh: '每把密钥的硬上限 = 总额度 × 占比。', en: "Each key's hard cap = pool × share." },
  'set.preset': { zh: '套餐预设', en: 'Plan presets' },
  'set.req5h': { zh: '5 小时总请求', en: 'Total requests · 5h' },
  'set.tok5h': { zh: '5 小时总加权 Tokens', en: 'Total weighted tokens · 5h' },
  'set.req7d': { zh: '7 天总请求', en: 'Total requests · 7d' },
  'set.tok7d': { zh: '7 天总加权 Tokens', en: 'Total weighted tokens · 7d' },
  'set.save': { zh: '保存设置', en: 'Save settings' },
  'set.saved': { zh: '设置已保存。', en: 'Settings saved.' },
  'set.endpoint': { zh: '客户端接入', en: 'Client setup' },
  'set.endpointHint': {
    zh: '把客户端的 Base URL 指向下面这个地址，API Key 填成员自己的密钥即可。代理会原样透传客户端的 User-Agent，只替换 Authorization。',
    en: "Point your client's base URL at the address below and use the member's own key as the API key. The proxy passes the client's User-Agent through untouched and only swaps the Authorization header."
  },
  'set.copyEndpoint': { zh: '复制接入地址', en: 'Copy base URL' }
}

type I18nValue = {
  locale: Locale
  setLocale: (next: Locale) => void
  t: (key: string, vars?: Record<string, string | number>) => string
}

const I18nContext = createContext<I18nValue | null>(null)

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(detectLocale)

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next)
    try { localStorage.setItem(STORAGE_KEY, next) } catch {}
    if (typeof document !== 'undefined') {
      document.documentElement.lang = next === 'zh' ? 'zh-CN' : 'en'
    }
  }, [])

  const t = useCallback(
    (key: string, vars?: Record<string, string | number>) => {
      const entry = dict[key]
      let text = entry ? entry[locale] : key
      if (vars) {
        for (const [name, value] of Object.entries(vars)) {
          text = text.split(`{${name}}`).join(String(value))
        }
      }
      return text
    },
    [locale]
  )

  const value = useMemo(() => ({ locale, setLocale, t }), [locale, setLocale, t])

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export function useI18n(): I18nValue {
  const ctx = useContext(I18nContext)
  if (!ctx) throw new Error('useI18n must be used inside I18nProvider')
  return ctx
}

// ---------- locale-aware formatting ----------

export function fmtNumber(locale: Locale, value: number) {
  return new Intl.NumberFormat(locale === 'zh' ? 'zh-CN' : 'en-US').format(value || 0)
}

export function fmtDate(locale: Locale, value: string | null | undefined, neverLabel: string) {
  if (!value) return neverLabel
  return new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).format(new Date(value))
}

export function fmtCountdown(locale: Locale, seconds: number | null, unknownLabel: string): string {
  if (seconds === null || seconds < 0) return unknownLabel
  const d = Math.floor(seconds / 86400)
  const h = Math.floor((seconds % 86400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  if (locale === 'zh') {
    if (d > 0) return `${d} 天 ${h} 小时`
    if (h > 0) return `${h} 小时 ${m} 分`
    if (m > 0) return `${m} 分 ${s} 秒`
    return `${s} 秒`
  }
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  if (m > 0) return `${m}m ${s}s`
  return `${s}s`
}
