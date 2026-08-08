import React, { FormEvent, useCallback, useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Check,
  Clock,
  Copy,
  Gauge,
  Inbox,
  KeyRound,
  Lock,
  LogOut,
  Moon,
  PauseCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Settings,
  ShieldCheck,
  Sun,
  Trash2,
  User,
  Users
} from 'lucide-react'
import './styles.css'
import { I18nProvider, useI18n, fmtCountdown, fmtDate, fmtNumber } from './i18n'
import { ThemeProvider, useTheme } from './theme'
import { ToastProvider, useToast } from './toast'

type UserRole = 'admin' | 'user'

type User = {
  id: string
  username: string
  role: UserRole
  createdAt?: string
  updatedAt?: string
}

type AuthState = {
  token: string
  user: User
}

type AdminPage = 'dashboard' | 'keys' | 'usage' | 'settings' | 'users'
type UserPage = 'my-keys' | 'usage' | 'settings'

type UsageWindow = {
  requests: number
  tokens: number
  errors: number
}

type QuotaWindow = {
  requests: number
  tokens: number
}

type DynamicWindow = {
  dynamicLimit: number
  remaining: number
  tokenDynamicLimit: number
  tokenRemaining: number
  officialRemaining: number | null
  inferredTotal: number | null
  effectiveTotal?: number
  externalUsageTokens?: number
  reserveAbsorbedTokens?: number
  userPoolScale?: number
  confidence?: number
}

type DynamicLimits = {
  fiveHours: DynamicWindow
  week: DynamicWindow
} | null

type ProxyKey = {
  id: string
  name: string
  keyPreview: string
  secret: string
  active: boolean
  quotaPercent: number
  concurrencyLimit: number
  notes: string
  assignedToUserId: string | null
  createdAt: string
  updatedAt: string
  lastUsedAt: string | null
  usage: {
    fiveHours: UsageWindow
    week: UsageWindow
  }
  limits: {
    fiveHours: QuotaWindow
    week: QuotaWindow
  }
  percentages: {
    fiveHours: QuotaWindow
    week: QuotaWindow
  }
  dynamicLimits: DynamicLimits
}

type UsageEntry = {
  id: string
  createdAt: string
  keyId: string
  keyName: string
  path: string
  method: string
  model: string
  status: number
  latencyMs: number
  inputTokens: number
  outputTokens: number
  totalTokens: number
  userAgent: string
  errorCode: string
}

type Stats = {
  totalKeys: number
  activeKeys: number
  todayRequests: number
  totalRequests: number
  todayTokens: number
  totalTokens: number
  errors: number
  avgLatency: number
  hasUpstreamKey: boolean
  officialUsage: OfficialUsage | null
  refreshInfo: RefreshInfo
  settings: SettingsState
  concurrency: {
    globalActive: number
    byKey: Record<string, number>
  }
}

type SettingsState = {
  upstreamBaseUrl: string
  globalConcurrencyLimit: number
  keepUsageDays: number
  quotaCheckEnabled: boolean
  quotaCheckIntervalMinutes: number
  quotaCheckOn429: boolean
  quotaCheckUserAgent: string
  mfjsSanitizeEnabled: boolean
  memberCount: number
  reservePercent: number
  externalUsageWeight: number
  defaultQuotaPercent: number
  totalFiveHourRequestLimit: number
  totalWeeklyRequestLimit: number
  totalFiveHourTokenLimit: number
  totalWeeklyTokenLimit: number
  hasUpstreamKey?: boolean
}

type OfficialQuota = {
  limit: number | null
  used: number | null
  remaining: number | null
  percentUsed: number | null
  remainingPercent: number | null
  resetTime: string | null
  secondsUntilReset: number | null
  health: 'healthy' | 'warning' | 'critical' | 'unknown'
}

type OfficialUsage = {
  ok: boolean
  status?: number
  error?: string
  fetchedAt: string
  userAgent?: string
  plan?: string | null
  weekly?: OfficialQuota | null
  session?: (OfficialQuota & { windowMs?: number | null }) | null
  largestWindow?: (OfficialQuota & { windowMs?: number | null }) | null
  parallelLimit?: number | null
}

type RefreshInfo = {
  nextRefreshInSeconds: number | null
  intervalMinutes: number
  reason: string
  minRemainingPercent: number
}

const defaultKeyForm = {
  name: '',
  active: true,
  quotaPercent: 45,
  concurrencyLimit: 1,
  notes: '',
  assignedToUserId: ''
}

// Token pools are WEIGHTED (uncached input 1x, cache read 0.1x, cache creation
// 1.25x, output 5x) — see TOKEN_WEIGHTS in server/proxy.js. The community
// Allegretto estimates these derive from (65M / 357M) were raw summed tokens, so
// they are divided by the ~5x inflation that raw summing applies to cache-heavy
// agent traffic. Allegretto's 5h figure is additionally corrected upward: this
// relay has served a 103.5M-raw cycle without a single upstream refusal, which
// the old 65M cap contradicted. Treat all four as starting points and let the
// official-usage inference tighten them.
const quotaPresets = {
  andante: {
    label: 'Code Andante',
    totalFiveHourRequestLimit: 359,
    totalWeeklyRequestLimit: 639,
    totalFiveHourTokenLimit: 3000000,
    totalWeeklyTokenLimit: 4200000
  },
  allegretto: {
    label: 'Code Allegretto',
    totalFiveHourRequestLimit: 1307,
    totalWeeklyRequestLimit: 9073,
    totalFiveHourTokenLimit: 25000000,
    totalWeeklyTokenLimit: 120000000
  }
} as const

function readAuth(): AuthState | null {
  try {
    const raw = localStorage.getItem('kcp_auth')
    if (!raw) return null
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function saveAuth(auth: AuthState | null) {
  if (auth) localStorage.setItem('kcp_auth', JSON.stringify(auth))
  else localStorage.removeItem('kcp_auth')
}

function percent(used: number, limit: number) {
  if (!limit) return 0
  return Math.min(100, Math.round((used / limit) * 100))
}

function healthClass(health?: string) {
  switch (health) {
    case 'healthy': return 'health-healthy'
    case 'warning': return 'health-warning'
    case 'critical': return 'health-critical'
    default: return 'health-unknown'
  }
}

function classNames(...items: Array<string | false | undefined>) {
  return items.filter(Boolean).join(' ')
}

/** Locale-bound formatters, so components don't have to thread `locale` around. */
function useFormat() {
  const { locale, t } = useI18n()
  return useMemo(
    () => ({
      num: (value: number) => fmtNumber(locale, value),
      date: (value?: string | null) => fmtDate(locale, value, t('common.never')),
      countdown: (seconds: number | null) => fmtCountdown(locale, seconds, t('common.unknown'))
    }),
    [locale, t]
  )
}

/**
 * navigator.clipboard only exists in a secure context, and this panel is often
 * served over plain http on a LAN address — so fall back to execCommand there.
 */
function writeClipboard(value: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(value)
  }
  return new Promise((resolve, reject) => {
    const area = document.createElement('textarea')
    area.value = value
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    try {
      if (document.execCommand('copy')) resolve()
      else reject(new Error('copy rejected'))
    } catch (error) {
      reject(error)
    } finally {
      document.body.removeChild(area)
    }
  })
}

/** Clipboard writes are invisible without feedback, so always confirm them. */
function useCopy() {
  const { toast } = useToast()
  const { t } = useI18n()
  return useCallback(
    async (value: string) => {
      try {
        await writeClipboard(value)
        toast(t('common.copied'))
      } catch {
        toast(t('common.copyFailed'), 'error')
      }
    },
    [toast, t]
  )
}

function ThemeButton() {
  const { theme, toggleTheme } = useTheme()
  const { t } = useI18n()
  const label = theme === 'dark' ? t('common.toLight') : t('common.toDark')
  return (
    <button className="icon-toggle" onClick={toggleTheme} title={label} aria-label={label}>
      {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
    </button>
  )
}

function LanguageButton() {
  const { locale, setLocale, t } = useI18n()
  const label = t('common.switchLang')
  return (
    <button
      className="icon-toggle"
      onClick={() => setLocale(locale === 'zh' ? 'en' : 'zh')}
      title={label}
      aria-label={label}
    >
      {locale === 'zh' ? 'EN' : '中'}
    </button>
  )
}

function App() {
  const [auth, setAuth] = useState<AuthState | null>(readAuth())

  if (!auth) {
    return <LoginPage onLogin={setAuth} />
  }

  const onLogout = () => {
    saveAuth(null)
    setAuth(null)
  }

  if (auth.user.role === 'admin') {
    return <AdminApp auth={auth} onLogout={onLogout} />
  }

  return <UserApp auth={auth} onLogout={onLogout} />
}

function LoginPage({ onLogin }: { onLogin: (auth: AuthState) => void }) {
  const { t } = useI18n()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setError('')
    setLoading(true)
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      })
      const data = await response.json()
      if (!response.ok) throw new Error(t('login.failed'))
      saveAuth(data)
      onLogin(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : t('login.failed'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="login-shell">
      <div className="login-actions">
        <LanguageButton />
        <ThemeButton />
      </div>
      <form className="login-card" onSubmit={handleSubmit}>
        <div className="brand-mark">
          <ShieldCheck size={28} />
        </div>
        <h1>coding-plan-proxy</h1>
        <p>{t('login.subtitle')}</p>
        {error && <div className="notice">{error}</div>}
        <label>
          {t('login.username')}
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoFocus required />
        </label>
        <label>
          {t('login.password')}
          <input
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            type="password"
            required
          />
        </label>
        <button className="primary-button" type="submit" disabled={loading}>
          <Lock size={16} />
          {loading ? t('login.loading') : t('login.submit')}
        </button>
      </form>
    </main>
  )
}

function SidebarBrand({
  subtitle,
  collapsed,
  onToggle
}: {
  subtitle: string
  collapsed: boolean
  onToggle: () => void
}) {
  const { t } = useI18n()
  const label = collapsed ? t('common.expandSidebar') : t('common.collapseSidebar')
  return (
    <div className="sidebar-brand">
      <div className="logo-box">
        <ShieldCheck size={20} />
      </div>
      <div className="sidebar-brand-text">
        <strong>coding-plan-proxy</strong>
        <span>{subtitle}</span>
      </div>
      <button className="sidebar-toggle" onClick={onToggle} title={label} aria-label={label}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <polyline points={collapsed ? '9 18 15 12 9 6' : '15 18 9 12 15 6'} />
        </svg>
      </button>
    </div>
  )
}

function useSidebarState() {
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('kcp_sidebar_collapsed') === 'true' } catch { return false }
  })
  const toggle = () => {
    const next = !collapsed
    setCollapsed(next)
    try { localStorage.setItem('kcp_sidebar_collapsed', String(next)) } catch {}
  }
  return { collapsed, toggle }
}

function SidebarFooter({
  auth,
  loading,
  onRefresh,
  onLogout,
  showRole
}: {
  auth: AuthState
  loading: boolean
  onRefresh: () => void
  onLogout: () => void
  showRole?: boolean
}) {
  const { t } = useI18n()
  return (
    <div className="sidebar-footer">
      <div className="user-badge" title={auth.user.username}>
        <User size={14} />
        <span>{auth.user.username}</span>
        {showRole && (
          <span className="role-tag">
            {auth.user.role === 'admin' ? t('users.roleAdmin') : t('users.roleUser')}
          </span>
        )}
      </div>
      <div className="sidebar-actions">
        <button className="ghost-button" onClick={onRefresh} title={t('common.refresh')} disabled={loading}>
          <RefreshCw size={16} className={loading ? 'spin' : ''} />
          <span>{t('common.refresh')}</span>
        </button>
        <button className="ghost-button" onClick={onLogout} title={t('common.logout')}>
          <LogOut size={14} />
          <span>{t('common.logout')}</span>
        </button>
      </div>
    </div>
  )
}

function AdminApp({ auth, onLogout }: { auth: AuthState; onLogout: () => void }) {
  const { t } = useI18n()
  const { toast } = useToast()
  const copy = useCopy()
  const [page, setPage] = useState<AdminPage>('dashboard')
  const [stats, setStats] = useState<Stats | null>(null)
  const [keys, setKeys] = useState<ProxyKey[]>([])
  const [usage, setUsage] = useState<UsageEntry[]>([])
  const [settings, setSettings] = useState<SettingsState | null>(null)
  const [officialUsage, setOfficialUsage] = useState<OfficialUsage | null>(null)
  const [users, setUsers] = useState<User[]>([])
  const [loading, setLoading] = useState(false)
  const [notice, setNotice] = useState('')
  const [newSecret, setNewSecret] = useState('')
  const [showCreate, setShowCreate] = useState(false)
  const [keyForm, setKeyForm] = useState(defaultKeyForm)
  const sidebar = useSidebarState()

  async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(path, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
        ...(init.headers || {})
      }
    })
    if (!response.ok) {
      const text = await response.text()
      throw new Error(text || response.statusText)
    }
    if (response.status === 204) return null as T
    return response.json() as Promise<T>
  }

  async function loadAll() {
    setLoading(true)
    setNotice('')
    try {
      const [nextStats, nextKeys, nextUsage, nextSettings, nextUsers] = await Promise.all([
        api<Stats>('/api/admin/stats'),
        api<ProxyKey[]>('/api/admin/keys'),
        api<UsageEntry[]>('/api/admin/usage?limit=150'),
        api<SettingsState>('/api/admin/settings'),
        api<User[]>('/api/admin/users')
      ])
      setStats(nextStats)
      setKeys(nextKeys)
      setUsage(nextUsage)
      setSettings(nextSettings)
      setOfficialUsage(nextStats.officialUsage)
      setUsers(nextUsers)
    } catch {
      setNotice(t('common.loadFailed'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadAll()
  }, [auth.token])

  const nav = [
    { id: 'dashboard' as AdminPage, label: t('nav.dashboard'), subtitle: t('sub.dashboard'), icon: BarChart3 },
    { id: 'keys' as AdminPage, label: t('nav.keys'), subtitle: t('sub.keys'), icon: KeyRound },
    { id: 'usage' as AdminPage, label: t('nav.usage'), subtitle: t('sub.usage'), icon: Activity },
    { id: 'users' as AdminPage, label: t('nav.users'), subtitle: t('sub.users'), icon: Users },
    { id: 'settings' as AdminPage, label: t('nav.settings'), subtitle: t('sub.settings'), icon: Settings }
  ]

  async function createKey(event: FormEvent) {
    event.preventDefault()
    const body = { ...keyForm }
    if (!body.assignedToUserId) delete (body as any).assignedToUserId
    const created = await api<{ key: ProxyKey; secret: string }>('/api/admin/keys', {
      method: 'POST',
      body: JSON.stringify(body)
    })
    setNewSecret(created.secret)
    setShowCreate(false)
    setKeyForm(defaultKeyForm)
    toast(t('keys.created'))
    await loadAll()
  }

  async function updateKey(id: string, patch: Partial<ProxyKey>) {
    await api<ProxyKey>(`/api/admin/keys/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    })
    toast(t('keys.saved'))
    await loadAll()
  }

  async function rotateKey(id: string) {
    const key = keys.find((item) => item.id === id)
    if (!confirm(t('keys.rotateConfirm', { name: key?.name || '' }))) return
    const rotated = await api<{ key: ProxyKey; secret: string }>(`/api/admin/keys/${id}/rotate`, {
      method: 'POST'
    })
    setNewSecret(rotated.secret)
    toast(t('keys.rotated'))
    await loadAll()
  }

  async function deleteKey(id: string) {
    const key = keys.find((item) => item.id === id)
    if (!confirm(t('keys.deleteConfirm', { name: key?.name || '' }))) return
    await api(`/api/admin/keys/${id}`, { method: 'DELETE' })
    toast(t('keys.deleted'))
    await loadAll()
  }

  async function saveSettings(event: FormEvent) {
    event.preventDefault()
    if (!settings) return
    const saved = await api<SettingsState>('/api/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify(settings)
    })
    setSettings(saved)
    toast(t('set.saved'))
    await loadAll()
  }

  async function refreshOfficialUsage() {
    if (!settings?.quotaCheckEnabled) {
      setNotice(t('set.quotaDisabledNotice'))
      return
    }
    setNotice('')
    try {
      const result = await api<OfficialUsage>('/api/admin/official-usage/refresh', { method: 'POST' })
      setOfficialUsage(result)
      await loadAll()
    } catch {
      setNotice(t('official.failed'))
      await loadAll()
    }
  }

  async function applyQuotaAllocation() {
    if (!confirm(t('set.applyAllConfirm'))) return
    await api('/api/admin/quota-allocation/apply', { method: 'POST' })
    toast(t('set.applyAllDone'))
    await loadAll()
  }

  function openCreateKeyForm() {
    setKeyForm({
      ...defaultKeyForm,
      quotaPercent: settings?.defaultQuotaPercent ?? 45
    })
    setShowCreate(true)
  }

  const current = nav.find((item) => item.id === page) || nav[0]

  const userMap = useMemo(() => {
    const map: Record<string, string> = {}
    for (const u of users) map[u.id] = u.username
    return map
  }, [users])

  const upstreamOk = Boolean(stats?.hasUpstreamKey)

  return (
    <div className={classNames('app-shell', sidebar.collapsed && 'sidebar-collapsed')}>
      <aside className="sidebar">
        <SidebarBrand subtitle={t('brand.adminPanel')} collapsed={sidebar.collapsed} onToggle={sidebar.toggle} />
        <nav>
          {nav.map((item) => {
            const Icon = item.icon
            return (
              <button
                key={item.id}
                className={classNames('nav-item', page === item.id && 'active')}
                onClick={() => setPage(item.id)}
                title={item.label}
              >
                <Icon size={18} />
                <span>{item.label}</span>
              </button>
            )
          })}
        </nav>
        <SidebarFooter auth={auth} loading={loading} onRefresh={() => void loadAll()} onLogout={onLogout} showRole />
      </aside>

      <main className="content">
        <header className="topbar">
          <div>
            <h1>{current.label}</h1>
            <p>{current.subtitle}</p>
          </div>
          <div className="topbar-actions">
            <div
              className={classNames('status-pill', upstreamOk ? 'ok' : 'warn')}
              title={upstreamOk ? t('status.upstreamReadyHint') : t('status.upstreamMissingHint')}
            >
              {upstreamOk ? <Check size={16} /> : <AlertTriangle size={16} />}
              {upstreamOk ? t('status.upstreamReady') : t('status.upstreamMissing')}
            </div>
            <LanguageButton />
            <ThemeButton />
          </div>
        </header>

        {notice && <div className="notice">{notice}</div>}
        {newSecret && (
          <div className="secret-banner">
            <div>
              <strong>{t('keys.created')}</strong>
              <code>{newSecret}</code>
              <small>{t('keys.newSecretHint')}</small>
            </div>
            <button className="ghost-button" onClick={() => void copy(newSecret)}>
              <Copy size={16} />
              {t('common.copy')}
            </button>
            <button className="icon-button" onClick={() => setNewSecret('')} title={t('common.close')}>
              ×
            </button>
          </div>
        )}

        {page === 'dashboard' && stats && (
          <Dashboard stats={stats} keys={keys} officialUsage={officialUsage} refreshOfficialUsage={refreshOfficialUsage} />
        )}
        {page === 'keys' && (
          <KeysPage
            keys={keys}
            users={users}
            showCreate={showCreate}
            setShowCreate={setShowCreate}
            keyForm={keyForm}
            setKeyForm={setKeyForm}
            createKey={createKey}
            updateKey={updateKey}
            rotateKey={rotateKey}
            deleteKey={deleteKey}
            openCreateKeyForm={openCreateKeyForm}
          />
        )}
        {page === 'usage' && <UsagePage usage={usage} />}
        {page === 'settings' && settings && (
          <SettingsPage
            settings={settings}
            setSettings={setSettings}
            saveSettings={saveSettings}
            refreshOfficialUsage={refreshOfficialUsage}
            applyQuotaAllocation={applyQuotaAllocation}
          />
        )}
        {page === 'users' && <UsersPage users={users} keys={keys} api={api} onRefresh={loadAll} />}
      </main>
    </div>
  )
}

function UserApp({ auth, onLogout }: { auth: AuthState; onLogout: () => void }) {
  const { t } = useI18n()
  const { toast } = useToast()
  const fmt = useFormat()
  const copy = useCopy()
  const [page, setPage] = useState<UserPage>('my-keys')
  const [keys, setKeys] = useState<ProxyKey[]>([])
  const [stats, setStats] = useState<any>(null)
  const [usage, setUsage] = useState<UsageEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [notice, setNotice] = useState('')
  const [passwordForm, setPasswordForm] = useState({ current: '', newPwd: '', confirm: '' })
  const sidebar = useSidebarState()

  async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetch(path, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
        ...(init.headers || {})
      }
    })
    if (!response.ok) {
      const text = await response.text()
      throw new Error(text || response.statusText)
    }
    if (response.status === 204) return null as T
    return response.json() as Promise<T>
  }

  async function loadAll() {
    setLoading(true)
    setNotice('')
    try {
      const [nextKeys, nextStats, nextUsage] = await Promise.all([
        api<ProxyKey[]>('/api/user/keys'),
        api<any>('/api/user/stats'),
        api<UsageEntry[]>('/api/user/usage?limit=150')
      ])
      setKeys(nextKeys)
      setStats(nextStats)
      setUsage(nextUsage)
    } catch {
      setNotice(t('common.loadFailed'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadAll()
  }, [auth.token])

  async function changePassword(event: FormEvent) {
    event.preventDefault()
    setNotice('')
    if (passwordForm.newPwd !== passwordForm.confirm) {
      setNotice(t('pwd.mismatch'))
      return
    }
    try {
      await api('/api/auth/password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: passwordForm.current,
          newPassword: passwordForm.newPwd
        })
      })
      toast(t('pwd.done'))
      setPasswordForm({ current: '', newPwd: '', confirm: '' })
    } catch {
      setNotice(t('pwd.failed'))
    }
  }

  const nav = [
    { id: 'my-keys' as UserPage, label: t('nav.myKeys'), subtitle: t('sub.myKeys'), icon: KeyRound },
    { id: 'usage' as UserPage, label: t('nav.usage'), subtitle: t('sub.myUsage'), icon: Activity },
    { id: 'settings' as UserPage, label: t('nav.password'), subtitle: t('sub.password'), icon: Lock }
  ]

  const current = nav.find((item) => item.id === page) || nav[0]

  return (
    <div className={classNames('app-shell', sidebar.collapsed && 'sidebar-collapsed')}>
      <aside className="sidebar">
        <SidebarBrand subtitle={t('brand.userPanel')} collapsed={sidebar.collapsed} onToggle={sidebar.toggle} />
        <nav>
          {nav.map((item) => {
            const Icon = item.icon
            return (
              <button
                key={item.id}
                className={classNames('nav-item', page === item.id && 'active')}
                onClick={() => setPage(item.id)}
                title={item.label}
              >
                <Icon size={18} />
                <span>{item.label}</span>
              </button>
            )
          })}
        </nav>
        <SidebarFooter auth={auth} loading={loading} onRefresh={() => void loadAll()} onLogout={onLogout} />
      </aside>

      <main className="content">
        <header className="topbar">
          <div>
            <h1>{current.label}</h1>
            <p>{current.subtitle}</p>
          </div>
          <div className="topbar-actions">
            <LanguageButton />
            <ThemeButton />
          </div>
        </header>

        {notice && <div className="notice">{notice}</div>}

        {page === 'my-keys' && (
          <section className="stack">
            {stats && (
              <div className="card-grid user-stats-grid">
                <article className="metric-card">
                  <div className="metric-icon blue">
                    <KeyRound size={19} />
                  </div>
                  <div>
                    <span>{t('my.keys')}</span>
                    <strong>{keys.length}</strong>
                    <small>{t('my.keysHint')}</small>
                  </div>
                </article>
                <article className="metric-card">
                  <div className="metric-icon green">
                    <Activity size={19} />
                  </div>
                  <div>
                    <span>{t('dash.todayRequests')}</span>
                    <strong>{fmt.num(stats.todayRequests)}</strong>
                    <small>{t('dash.allTime', { n: fmt.num(stats.totalRequests) })}</small>
                  </div>
                </article>
                <article className="metric-card">
                  <div className="metric-icon amber">
                    <Gauge size={19} />
                  </div>
                  <div>
                    <span>{t('dash.todayTokens')}</span>
                    <strong>{fmt.num(stats.todayTokens)}</strong>
                    <small>{t('dash.allTime', { n: fmt.num(stats.totalTokens) })}</small>
                  </div>
                </article>
              </div>
            )}
            {keys.length === 0 ? (
              <div className="panel">
                <EmptyState icon={KeyRound} message={t('my.empty')} />
              </div>
            ) : (
              <div className="key-usage-grid">
                {keys.map((key) => (
                  <article className="usage-card" key={key.id}>
                    <div className="usage-card-title">
                      <strong>{key.name}</strong>
                      <div className="usage-card-badges">
                        <span className="badge neutral">{t('quota.share', { n: key.quotaPercent })}</span>
                        <span className={classNames('badge', key.active ? 'active' : 'paused')}>
                          {key.active ? t('common.active') : t('common.paused')}
                        </span>
                      </div>
                    </div>
                    <div className="key-preview-row">
                      <code>{key.keyPreview}</code>
                      <button
                        className="icon-button"
                        onClick={() => void copy(key.secret)}
                        title={t('keys.copyFull')}
                      >
                        <Copy size={14} />
                      </button>
                    </div>
                    <KeyQuotaLines keyItem={key} />
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {page === 'usage' && <UsagePage usage={usage} />}

        {page === 'settings' && (
          <form className="panel form-panel" onSubmit={changePassword} style={{ maxWidth: 480 }}>
            <div className="panel-heading">
              <h2>{t('pwd.title')}</h2>
            </div>
            <label>
              {t('pwd.current')}
              <input
                type="password"
                autoComplete="current-password"
                value={passwordForm.current}
                onChange={(e) => setPasswordForm({ ...passwordForm, current: e.target.value })}
                required
              />
            </label>
            <label>
              {t('pwd.new')}
              <input
                type="password"
                autoComplete="new-password"
                value={passwordForm.newPwd}
                onChange={(e) => setPasswordForm({ ...passwordForm, newPwd: e.target.value })}
                required
              />
            </label>
            <label>
              {t('pwd.confirm')}
              <input
                type="password"
                autoComplete="new-password"
                value={passwordForm.confirm}
                onChange={(e) => setPasswordForm({ ...passwordForm, confirm: e.target.value })}
                required
              />
            </label>
            <button className="primary-button" type="submit">
              <Save size={16} />
              {t('pwd.submit')}
            </button>
          </form>
        )}
      </main>
    </div>
  )
}

function EmptyState({ icon: Icon, message }: { icon: any; message: string }) {
  return (
    <div className="empty-state">
      <Icon size={28} />
      <p>{message}</p>
    </div>
  )
}

function KeyQuotaLines({ keyItem }: { keyItem: ProxyKey }) {
  const { t } = useI18n()
  return (
    <>
      <QuotaLine label={t('quota.req5h')} used={keyItem.usage.fiveHours.requests} limit={keyItem.limits.fiveHours.requests} dynamic={keyItem.dynamicLimits?.fiveHours} />
      <QuotaLine label={t('quota.tok5h')} used={keyItem.usage.fiveHours.tokens} limit={keyItem.limits.fiveHours.tokens} dynamic={keyItem.dynamicLimits?.fiveHours} isToken />
      <QuotaLine label={t('quota.req7d')} used={keyItem.usage.week.requests} limit={keyItem.limits.week.requests} dynamic={keyItem.dynamicLimits?.week} />
      <QuotaLine label={t('quota.tok7d')} used={keyItem.usage.week.tokens} limit={keyItem.limits.week.tokens} dynamic={keyItem.dynamicLimits?.week} isToken />
    </>
  )
}

function Dashboard({
  stats,
  keys,
  officialUsage,
  refreshOfficialUsage
}: {
  stats: Stats
  keys: ProxyKey[]
  officialUsage: OfficialUsage | null
  refreshOfficialUsage: () => Promise<void>
}) {
  const { t } = useI18n()
  const fmt = useFormat()

  const cards = [
    {
      label: t('dash.keys'),
      value: `${stats.activeKeys}/${stats.totalKeys}`,
      hint: t('dash.keysHint', { active: stats.activeKeys, total: stats.totalKeys }),
      icon: KeyRound,
      tone: 'blue'
    },
    {
      label: t('dash.todayRequests'),
      value: fmt.num(stats.todayRequests),
      hint: t('dash.allTime', { n: fmt.num(stats.totalRequests) }),
      icon: Activity,
      tone: 'green'
    },
    {
      label: t('dash.todayTokens'),
      value: fmt.num(stats.todayTokens),
      hint: t('dash.allTime', { n: fmt.num(stats.totalTokens) }),
      icon: Gauge,
      tone: 'amber'
    },
    {
      label: t('dash.latency'),
      value: `${fmt.num(stats.avgLatency)}ms`,
      hint: t('dash.errors', { n: fmt.num(stats.errors) }),
      icon: Clock,
      tone: 'rose'
    }
  ]

  return (
    <section className="stack">
      <div className="card-grid">
        {cards.map((card) => {
          const Icon = card.icon
          return (
            <article className="metric-card" key={card.label}>
              <div className={`metric-icon ${card.tone}`}>
                <Icon size={19} />
              </div>
              <div>
                <span>{card.label}</span>
                <strong>{card.value}</strong>
                <small>{card.hint}</small>
              </div>
            </article>
          )
        })}
      </div>
      <OfficialUsagePanel officialUsage={officialUsage} refreshInfo={stats.refreshInfo} refreshOfficialUsage={refreshOfficialUsage} />
      <section className="panel">
        <div className="panel-heading">
          <h2>{t('dash.memberUsage')}</h2>
          <span>
            {t('dash.memberUsageHint', {
              percent: (stats.settings.defaultQuotaPercent ?? 45).toFixed(2),
              reserve: stats.settings.reservePercent ?? 10
            })}
          </span>
        </div>
        {keys.length === 0 ? (
          <EmptyState icon={KeyRound} message={t('dash.noKeys')} />
        ) : (
          <div className="key-usage-grid">
            {keys.map((key) => (
              <article className="usage-card" key={key.id}>
                <div className="usage-card-title">
                  <strong>{key.name}</strong>
                  <div className="usage-card-badges">
                    <span className="badge neutral">{t('quota.share', { n: key.quotaPercent })}</span>
                    <span className={classNames('badge', key.active ? 'active' : 'paused')}>
                      {key.active ? t('common.active') : t('common.paused')}
                    </span>
                  </div>
                </div>
                <KeyQuotaLines keyItem={key} />
              </article>
            ))}
          </div>
        )}
      </section>
    </section>
  )
}

function OfficialUsagePanel({
  officialUsage,
  refreshInfo,
  refreshOfficialUsage
}: {
  officialUsage: OfficialUsage | null
  refreshInfo: RefreshInfo
  refreshOfficialUsage: () => Promise<void>
}) {
  const { t } = useI18n()
  const fmt = useFormat()
  const ok = officialUsage?.ok

  return (
    <section className="panel">
      <div className="panel-heading">
        <div>
          <h2>{t('official.title')}</h2>
          <span>
            {refreshInfo.intervalMinutes <= 0
              ? t('official.passive')
              : t('official.auto', {
                  min: refreshInfo.intervalMinutes,
                  countdown: fmt.countdown(refreshInfo.nextRefreshInSeconds)
                })}
          </span>
        </div>
        <button className="ghost-button" onClick={() => void refreshOfficialUsage()}>
          <RefreshCw size={16} />
          {t('official.refreshNow')}
        </button>
      </div>
      {!officialUsage ? (
        <EmptyState icon={Gauge} message={t('official.notFetched')} />
      ) : ok ? (
        <div className="official-grid">
          <OfficialQuotaCard title={t('official.session')} quota={officialUsage.session} />
          <OfficialQuotaCard title={t('official.weekly')} quota={officialUsage.largestWindow} />
          <article className="official-card compact">
            <span>{t('official.parallel')}</span>
            <strong>{officialUsage.parallelLimit ?? '-'}</strong>
            <small>{t('official.parallelHint')}</small>
          </article>
          <article className="official-card compact">
            <span>{t('official.lastFetch')}</span>
            <strong>{fmt.date(officialUsage.fetchedAt)}</strong>
            <small>{officialUsage.userAgent || 'CodingPlanProxy/0.1 quota-check'}</small>
          </article>
        </div>
      ) : (
        <div className="official-error">
          <strong>{t('official.failed')}</strong>
          <span>{officialUsage.error || `HTTP ${officialUsage.status || 0}`}</span>
          <small>{t('official.failedHint')}</small>
        </div>
      )}
    </section>
  )
}

function OfficialQuotaCard({ title, quota }: { title: string; quota?: OfficialQuota | null }) {
  const { t } = useI18n()
  const fmt = useFormat()
  const limit = quota?.limit ?? 0
  const used = quota?.used ?? 0
  const pct = quota?.percentUsed ?? percent(used, limit)
  const health = quota?.health || 'unknown'
  const countdown = quota?.secondsUntilReset ?? null

  return (
    <article className={classNames('official-card', healthClass(health))}>
      <div className="official-card-header">
        <span>{title}</span>
        <span className={classNames('health-dot', healthClass(health))} />
      </div>
      <div className="official-card-body">
        <div className="official-metric">
          <strong>{fmt.num(used)} / {limit ? fmt.num(limit) : '-'}</strong>
        </div>
        <div className="official-metric secondary">
          <span>{t('official.used', { pct })}</span>
          <small>· {t('official.reported')}</small>
        </div>
      </div>
      {countdown !== null && countdown > 0 && (
        <div className="official-countdown">
          <Clock size={12} />
          <small>{t('official.resetIn', { t: fmt.countdown(countdown) })}</small>
        </div>
      )}
      <div className="progress">
        <span className={healthClass(health)} style={{ width: `${pct || 0}%` }} />
      </div>
    </article>
  )
}

function QuotaLine({
  label,
  used,
  limit,
  dynamic,
  isToken
}: {
  label: string
  used: number
  limit: number
  dynamic?: DynamicWindow | null
  isToken?: boolean
}) {
  const { t } = useI18n()
  const fmt = useFormat()

  const hasDynamic = dynamic && (isToken ? dynamic.tokenDynamicLimit > 0 : dynamic.dynamicLimit > 0)
  const dynamicRemaining = hasDynamic ? (isToken ? dynamic.tokenRemaining : dynamic.remaining) : null
  const displayLimit = hasDynamic ? (isToken ? dynamic.tokenDynamicLimit : dynamic.dynamicLimit) : limit
  const barPct = percent(used, displayLimit)
  const rawPct = displayLimit > 0 ? Math.round((used / displayLimit) * 100) : 0

  return (
    <div className="quota-line">
      <div>
        <span>{label}</span>
        <small>
          {fmt.num(used)} / {displayLimit ? fmt.num(displayLimit) : t('common.unlimited')} · {rawPct}%
          {hasDynamic && dynamicRemaining !== null && (
            <span className="dynamic-hint">
              {' · '}
              {t('quota.remaining', { n: fmt.num(dynamicRemaining) })}
              {isToken && dynamic?.inferredTotal ? (
                <span>{` (${t('quota.inferred', { n: fmt.num(dynamic.inferredTotal) })})`}</span>
              ) : null}
            </span>
          )}
        </small>
      </div>
      <div className="progress">
        <span
          className={classNames(
            hasDynamic && (isToken ? dynamic!.tokenRemaining : dynamic!.remaining) <= 0 && 'health-critical',
            rawPct > 100 && 'health-warning'
          )}
          style={{ width: `${Math.min(100, barPct)}%` }}
        />
      </div>
    </div>
  )
}

function KeysPage(props: {
  keys: ProxyKey[]
  users: User[]
  showCreate: boolean
  setShowCreate: (value: boolean) => void
  keyForm: typeof defaultKeyForm
  setKeyForm: (value: typeof defaultKeyForm) => void
  createKey: (event: FormEvent) => Promise<void>
  updateKey: (id: string, patch: Partial<ProxyKey>) => Promise<void>
  rotateKey: (id: string) => Promise<void>
  deleteKey: (id: string) => Promise<void>
  openCreateKeyForm: () => void
}) {
  const { t } = useI18n()
  const fmt = useFormat()
  const copy = useCopy()

  return (
    <section className="stack">
      <div className="toolbar">
        <p>{t('keys.intro')}</p>
        <button className="primary-button" onClick={props.openCreateKeyForm}>
          <Plus size={16} />
          {t('keys.new')}
        </button>
      </div>

      {props.showCreate && (
        <KeyForm
          form={props.keyForm}
          setForm={props.setKeyForm}
          onSubmit={props.createKey}
          onCancel={() => props.setShowCreate(false)}
          users={props.users}
        />
      )}

      {props.keys.length === 0 ? (
        <section className="panel">
          <EmptyState icon={KeyRound} message={t('keys.empty')} />
        </section>
      ) : (
        <section className="panel table-panel">
          <table>
            <thead>
              <tr>
                <th>{t('keys.thName')}</th>
                <th>{t('keys.thKey')}</th>
                <th>{t('keys.thAssignee')}</th>
                <th>{t('keys.thShare')}</th>
                <th>{t('keys.th5h')}</th>
                <th>{t('keys.th7d')}</th>
                <th>{t('keys.thConcurrency')}</th>
                <th>{t('keys.thLastUsed')}</th>
                <th>{t('keys.thStatus')}</th>
                <th>{t('keys.thActions')}</th>
              </tr>
            </thead>
            <tbody>
              {props.keys.map((key) => (
                <tr key={key.id}>
                  <td>
                    <input
                      className="table-input"
                      defaultValue={key.name}
                      title={t('keys.renameHint')}
                      onBlur={(event) => {
                        if (event.target.value !== key.name) {
                          void props.updateKey(key.id, { name: event.target.value })
                        }
                      }}
                    />
                  </td>
                  <td>
                    <div className="key-secret-row">
                      <code>{key.keyPreview}</code>
                      <button
                        className="icon-button"
                        onClick={() => void copy(key.secret)}
                        title={t('keys.copyFull')}
                      >
                        <Copy size={14} />
                      </button>
                    </div>
                  </td>
                  <td>
                    <select
                      className="table-input"
                      value={key.assignedToUserId || ''}
                      onChange={(event) => void props.updateKey(key.id, { assignedToUserId: event.target.value || null })}
                    >
                      <option value="">{t('common.unassigned')}</option>
                      {props.users.map((u) => (
                        <option key={u.id} value={u.id}>{u.username}</option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input
                      className="quota-input"
                      type="number"
                      min={0}
                      max={100}
                      defaultValue={key.quotaPercent}
                      title={t('keys.shareHint')}
                      onBlur={(event) => {
                        const next = Number(event.target.value)
                        if (next !== key.quotaPercent) {
                          void props.updateKey(key.id, { quotaPercent: next })
                        }
                      }}
                    />
                    %
                  </td>
                  <td>
                    {key.percentages.fiveHours.requests}% / {key.percentages.fiveHours.tokens}%
                  </td>
                  <td>
                    {key.percentages.week.requests}% / {key.percentages.week.tokens}%
                  </td>
                  <td>{key.concurrencyLimit}</td>
                  <td>{fmt.date(key.lastUsedAt)}</td>
                  <td>
                    <button
                      className={classNames('badge-button', key.active ? 'active' : 'paused')}
                      title={key.active ? t('keys.togglePause') : t('keys.toggleResume')}
                      onClick={() => void props.updateKey(key.id, { active: !key.active })}
                    >
                      <PauseCircle size={14} />
                      {key.active ? t('common.active') : t('common.paused')}
                    </button>
                  </td>
                  <td>
                    <div className="row-actions">
                      <button className="icon-button" onClick={() => void props.rotateKey(key.id)} title={t('keys.rotate')}>
                        <RotateCcw size={15} />
                      </button>
                      <button className="icon-button danger" onClick={() => void props.deleteKey(key.id)} title={t('common.delete')}>
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </section>
  )
}

function KeyForm({
  form,
  setForm,
  onSubmit,
  onCancel,
  users
}: {
  form: typeof defaultKeyForm
  setForm: (value: typeof defaultKeyForm) => void
  onSubmit: (event: FormEvent) => Promise<void>
  onCancel: () => void
  users: User[]
}) {
  const { t } = useI18n()
  const update = (patch: Partial<typeof defaultKeyForm>) => setForm({ ...form, ...patch })

  return (
    <form className="panel form-panel" onSubmit={(event) => void onSubmit(event)}>
      <div className="panel-heading">
        <h2>{t('keys.formTitle')}</h2>
        <span>{t('keys.formHint')}</span>
      </div>
      <div className="form-grid">
        <label>
          {t('keys.name')}
          <input
            value={form.name}
            placeholder={t('keys.namePlaceholder')}
            onChange={(event) => update({ name: event.target.value })}
            required
          />
        </label>
        <label>
          {t('keys.assignee')}
          <select value={form.assignedToUserId} onChange={(event) => update({ assignedToUserId: event.target.value })}>
            <option value="">{t('common.unassigned')}</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>{u.username}</option>
            ))}
          </select>
        </label>
        <label>
          {t('keys.share')}
          <input
            type="number"
            min={0}
            max={100}
            value={form.quotaPercent}
            onChange={(event) => update({ quotaPercent: Number(event.target.value) })}
          />
        </label>
        <label>
          {t('keys.concurrency')}
          <input
            type="number"
            min={1}
            value={form.concurrencyLimit}
            onChange={(event) => update({ concurrencyLimit: Number(event.target.value) })}
          />
        </label>
      </div>
      <label>
        {t('keys.notes')}
        <textarea
          value={form.notes}
          placeholder={t('keys.notesPlaceholder')}
          onChange={(event) => update({ notes: event.target.value })}
        />
      </label>
      <div className="form-actions">
        <button type="button" className="ghost-button" onClick={onCancel}>
          {t('common.cancel')}
        </button>
        <button className="primary-button" type="submit">
          <Save size={16} />
          {t('common.create')}
        </button>
      </div>
    </form>
  )
}

function UsagePage({ usage }: { usage: UsageEntry[] }) {
  const { t } = useI18n()
  const fmt = useFormat()

  if (usage.length === 0) {
    return (
      <section className="panel">
        <EmptyState icon={Inbox} message={t('usage.empty')} />
      </section>
    )
  }

  return (
    <section className="panel table-panel">
      <small className="table-caption">{t('usage.count', { n: usage.length })}</small>
      <table>
        <thead>
          <tr>
            <th>{t('usage.thTime')}</th>
            <th>{t('usage.thKey')}</th>
            <th>{t('usage.thStatus')}</th>
            <th>{t('usage.thModel')}</th>
            <th>{t('usage.thTokens')}</th>
            <th>{t('usage.thLatency')}</th>
            <th>{t('usage.thClient')}</th>
            <th>{t('usage.thError')}</th>
          </tr>
        </thead>
        <tbody>
          {usage.map((item) => (
            <tr key={item.id}>
              <td>{fmt.date(item.createdAt)}</td>
              <td>{item.keyName}</td>
              <td>
                <span className={classNames('status-code', item.status >= 400 ? 'bad' : 'good')}>{item.status}</span>
              </td>
              <td>{item.model || '-'}</td>
              <td>{fmt.num(item.totalTokens)}</td>
              <td>{item.latencyMs}ms</td>
              <td className="ua-cell" title={item.userAgent}>
                {item.userAgent || '-'}
              </td>
              <td>{item.errorCode || '-'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

function SettingsPage({
  settings,
  setSettings,
  saveSettings,
  refreshOfficialUsage,
  applyQuotaAllocation
}: {
  settings: SettingsState
  setSettings: (value: SettingsState) => void
  saveSettings: (event: FormEvent) => Promise<void>
  refreshOfficialUsage: () => Promise<void>
  applyQuotaAllocation: () => Promise<void>
}) {
  const { t } = useI18n()
  const copy = useCopy()
  const endpoint = `${window.location.origin}/v1`

  const applyPreset = (preset: keyof typeof quotaPresets) => {
    const { label, ...values } = quotaPresets[preset]
    setSettings({ ...settings, ...values })
  }

  return (
    <section className="settings-grid">
      <form className="panel form-panel" onSubmit={(event) => void saveSettings(event)}>
        <div className="panel-heading">
          <h2>{t('set.proxy')}</h2>
          <span>{t('set.proxyHint')}</span>
        </div>
        <label>
          {t('set.baseUrl')}
          <input
            value={settings.upstreamBaseUrl}
            onChange={(event) => setSettings({ ...settings, upstreamBaseUrl: event.target.value })}
          />
        </label>
        <div className="form-grid">
          <label>
            {t('set.globalConcurrency')}
            <input
              type="number"
              min={1}
              value={settings.globalConcurrencyLimit}
              onChange={(event) => setSettings({ ...settings, globalConcurrencyLimit: Number(event.target.value) })}
            />
          </label>
          <label>
            {t('set.keepDays')}
            <input
              type="number"
              min={1}
              value={settings.keepUsageDays}
              onChange={(event) => setSettings({ ...settings, keepUsageDays: Number(event.target.value) })}
            />
          </label>
        </div>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={settings.mfjsSanitizeEnabled}
            onChange={(event) => setSettings({ ...settings, mfjsSanitizeEnabled: event.target.checked })}
          />
          {t('set.mfjs')}
        </label>
        <small className="field-hint">{t('set.mfjsHint')}</small>

        <div className="panel-heading compact-heading">
          <h2>{t('set.quotaCheck')}</h2>
          <span>{t('set.quotaCheckHint')}</span>
        </div>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={settings.quotaCheckEnabled}
            onChange={(event) => setSettings({ ...settings, quotaCheckEnabled: event.target.checked })}
          />
          {t('set.quotaEnable')}
        </label>
        <div className="form-grid">
          <label>
            {t('set.interval')}
            <input
              type="number"
              min={0}
              value={settings.quotaCheckIntervalMinutes}
              onChange={(event) => setSettings({ ...settings, quotaCheckIntervalMinutes: Number(event.target.value) })}
            />
          </label>
          <label>
            {t('set.ua')}
            <input
              value={settings.quotaCheckUserAgent}
              onChange={(event) => setSettings({ ...settings, quotaCheckUserAgent: event.target.value })}
            />
          </label>
        </div>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={settings.quotaCheckOn429}
            onChange={(event) => setSettings({ ...settings, quotaCheckOn429: event.target.checked })}
          />
          {t('set.on429')}
        </label>
        <div className="preset-row">
          <button
            type="button"
            className="ghost-button"
            onClick={() => void refreshOfficialUsage()}
            disabled={!settings.quotaCheckEnabled}
          >
            <RefreshCw size={16} />
            {t('set.refreshNow')}
          </button>
        </div>
        <small className="field-hint">
          {t('set.identity', { ua: settings.quotaCheckUserAgent || 'CodingPlanProxy/0.1 quota-check' })}
          {' '}
          {settings.quotaCheckIntervalMinutes > 0
            ? t('set.intervalOn', { n: settings.quotaCheckIntervalMinutes })
            : t('set.intervalOff')}
        </small>

        <div className="panel-heading compact-heading">
          <h2>{t('set.allocation')}</h2>
          <span>{t('set.allocationHint')}</span>
        </div>
        <div className="form-grid">
          <label>
            {t('set.memberCount')}
            <input
              type="number"
              min={1}
              value={settings.memberCount}
              onChange={(event) => setSettings({ ...settings, memberCount: Number(event.target.value) })}
            />
          </label>
          <label>
            {t('set.reserve')}
            <input
              type="number"
              min={0}
              max={100}
              value={settings.reservePercent}
              onChange={(event) => setSettings({ ...settings, reservePercent: Number(event.target.value) })}
            />
          </label>
        </div>
        <div className="allocation-summary">
          <div>
            <span>{t('set.currentShare')}</span>
            <strong>{(((100 - settings.reservePercent) / Math.max(1, settings.memberCount)) || 0).toFixed(2)}%</strong>
          </div>
          <button type="button" className="ghost-button" onClick={() => void applyQuotaAllocation()}>
            {t('set.applyAll')}
          </button>
        </div>

        <div className="panel-heading compact-heading">
          <h2>{t('set.sync')}</h2>
          <span>{t('set.syncHint')}</span>
        </div>
        <label>
          {t('set.extWeight')}
          <input
            type="number"
            min={0}
            max={1}
            step={0.05}
            value={settings.externalUsageWeight}
            onChange={(event) => setSettings({ ...settings, externalUsageWeight: Number(event.target.value) })}
          />
        </label>
        <small className="field-hint">{t('set.extWeightHint')}</small>

        <div className="panel-heading compact-heading">
          <h2>{t('set.pool')}</h2>
          <span>{t('set.poolHint')}</span>
        </div>
        <div className="preset-row">
          <button type="button" className="ghost-button" onClick={() => applyPreset('allegretto')}>
            {quotaPresets.allegretto.label}
          </button>
          <button type="button" className="ghost-button" onClick={() => applyPreset('andante')}>
            {quotaPresets.andante.label}
          </button>
        </div>
        <div className="form-grid">
          <label>
            {t('set.req5h')}
            <input
              type="number"
              value={settings.totalFiveHourRequestLimit}
              onChange={(event) => setSettings({ ...settings, totalFiveHourRequestLimit: Number(event.target.value) })}
            />
          </label>
          <label>
            {t('set.tok5h')}
            <input
              type="number"
              value={settings.totalFiveHourTokenLimit}
              onChange={(event) => setSettings({ ...settings, totalFiveHourTokenLimit: Number(event.target.value) })}
            />
          </label>
          <label>
            {t('set.req7d')}
            <input
              type="number"
              value={settings.totalWeeklyRequestLimit}
              onChange={(event) => setSettings({ ...settings, totalWeeklyRequestLimit: Number(event.target.value) })}
            />
          </label>
          <label>
            {t('set.tok7d')}
            <input
              type="number"
              value={settings.totalWeeklyTokenLimit}
              onChange={(event) => setSettings({ ...settings, totalWeeklyTokenLimit: Number(event.target.value) })}
            />
          </label>
        </div>
        <button className="primary-button" type="submit">
          <Save size={16} />
          {t('set.save')}
        </button>
      </form>

      <article className="panel policy-panel">
        <h2>{t('set.endpoint')}</h2>
        <p>{t('set.endpointHint')}</p>
        <div className="endpoint-row">
          <code>{endpoint}</code>
          <button className="icon-button" onClick={() => void copy(endpoint)} title={t('set.copyEndpoint')}>
            <Copy size={14} />
          </button>
        </div>
      </article>
    </section>
  )
}

function UsersPage({
  users,
  keys,
  api,
  onRefresh
}: {
  users: User[]
  keys: ProxyKey[]
  api: <T>(path: string, init?: RequestInit) => Promise<T>
  onRefresh: () => Promise<void>
}) {
  const { t } = useI18n()
  const { toast } = useToast()
  const fmt = useFormat()
  const [showCreate, setShowCreate] = useState(false)
  const [form, setForm] = useState({ username: '', password: '', role: 'user' as UserRole })
  const [notice, setNotice] = useState('')

  async function createUser(event: FormEvent) {
    event.preventDefault()
    setNotice('')
    try {
      await api('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify(form)
      })
      setShowCreate(false)
      setForm({ username: '', password: '', role: 'user' })
      toast(t('users.created'))
      await onRefresh()
    } catch {
      setNotice(t('users.createFailed'))
    }
  }

  async function deleteUser(id: string) {
    const target = users.find((u) => u.id === id)
    if (!confirm(t('users.deleteConfirm', { name: target?.username || '' }))) return
    try {
      await api(`/api/admin/users/${id}`, { method: 'DELETE' })
      toast(t('users.deleted'))
      await onRefresh()
    } catch {
      setNotice(t('users.deleteFailed'))
    }
  }

  async function resetPassword(id: string) {
    const target = users.find((u) => u.id === id)
    const newPassword = prompt(t('users.resetPrompt', { name: target?.username || '' }))
    if (!newPassword) return
    try {
      await api(`/api/admin/users/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ password: newPassword })
      })
      await onRefresh()
      toast(t('users.resetDone'))
    } catch {
      setNotice(t('users.resetFailed'))
    }
  }

  const keyCountByUser = useMemo(() => {
    const map: Record<string, number> = {}
    for (const key of keys) {
      if (key.assignedToUserId) {
        map[key.assignedToUserId] = (map[key.assignedToUserId] || 0) + 1
      }
    }
    return map
  }, [keys])

  return (
    <section className="stack">
      <div className="toolbar">
        <p>{t('users.intro')}</p>
        <button className="primary-button" onClick={() => setShowCreate(true)}>
          <Plus size={16} />
          {t('users.new')}
        </button>
      </div>

      {notice && <div className="notice">{notice}</div>}

      {showCreate && (
        <form className="panel form-panel" onSubmit={(event) => void createUser(event)}>
          <div className="panel-heading">
            <h2>{t('users.formTitle')}</h2>
          </div>
          <div className="form-grid">
            <label>
              {t('users.username')}
              <input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required />
            </label>
            <label>
              {t('users.password')}
              <input
                type="text"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                required
              />
            </label>
            <label>
              {t('users.role')}
              <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as UserRole })}>
                <option value="user">{t('users.roleUser')}</option>
                <option value="admin">{t('users.roleAdmin')}</option>
              </select>
            </label>
          </div>
          <small className="field-hint">{t('users.roleHint')}</small>
          <div className="form-actions">
            <button type="button" className="ghost-button" onClick={() => setShowCreate(false)}>
              {t('common.cancel')}
            </button>
            <button className="primary-button" type="submit">
              <Save size={16} />
              {t('common.create')}
            </button>
          </div>
        </form>
      )}

      {users.length === 0 ? (
        <section className="panel">
          <EmptyState icon={Users} message={t('users.empty')} />
        </section>
      ) : (
        <section className="panel table-panel">
          <table>
            <thead>
              <tr>
                <th>{t('users.thUsername')}</th>
                <th>{t('users.thRole')}</th>
                <th>{t('users.thKeys')}</th>
                <th>{t('users.thCreated')}</th>
                <th>{t('users.thActions')}</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td><strong>{u.username}</strong></td>
                  <td>
                    <span className={classNames('badge', u.role === 'admin' ? 'active' : 'neutral')}>
                      {u.role === 'admin' ? t('users.roleAdmin') : t('users.roleUser')}
                    </span>
                  </td>
                  <td>{keyCountByUser[u.id] || 0}</td>
                  <td>{fmt.date(u.createdAt)}</td>
                  <td>
                    <div className="row-actions">
                      <button className="ghost-button" onClick={() => void resetPassword(u.id)}>
                        <Lock size={14} />
                        {t('users.resetPassword')}
                      </button>
                      <button className="icon-button danger" onClick={() => void deleteUser(u.id)} title={t('common.delete')}>
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </section>
  )
}

createRoot(document.getElementById('root')!).render(
  <I18nProvider>
    <ThemeProvider>
      <ToastProvider>
        <App />
      </ToastProvider>
    </ThemeProvider>
  </I18nProvider>
)
