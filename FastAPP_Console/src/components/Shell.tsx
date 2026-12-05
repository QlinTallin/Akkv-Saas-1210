import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon, type IconName } from '../icons/Icon'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { isStaff, useAuth } from '../auth'
import { clearLocalCache, exportPrefs, importPrefs, loadPrefs } from '../lib/prefs'
import { syncCloseToTrayFromPrefs } from '../lib/desktop'
import { useTheme } from '../theme'
import { PluginBadge } from './PluginBadge'

interface NavItem {
  to: string
  label: string
  /** 图标名取自 bikini 60s 图标集（src/icons/set.ts） */
  icon: IconName
  roles?: Array<'admin' | 'photographer'>
}

/**
 * 侧栏分三组，按"这个动作什么时候发生"分：
 *   每天要做 → 客户看到的 → 经营与设置
 * 同一件事只放一处（文案只在「小程序内容」里改），避免两个入口改同一批字。
 */
const GROUPS: { title: string; items: NavItem[] }[] = [
  {
    title: '每天要做',
    items: [
      { to: '/', label: '工作台', icon: 'grid' },
      { to: '/backfill', label: '订单补录', icon: 'archive', roles: ['admin'] },
      { to: '/orders', label: '订单管理', icon: 'list' },
      { to: '/schedule', label: '拍摄排期', icon: 'calendar' },
    ],
  },
  {
    title: '客户看到的',
    items: [
      { to: '/pricebook', label: '套餐与价格', icon: 'tag', roles: ['admin', 'photographer'] },
      { to: '/content', label: '小程序内容', icon: 'write', roles: ['admin', 'photographer'] },
      { to: '/photos', label: '客片管理', icon: 'gallery', roles: ['admin', 'photographer'] },
      { to: '/coupons', label: '优惠券与券码', icon: 'tag', roles: ['admin'] },
    ],
  },
  {
    title: '经营与设置',
    items: [
      { to: '/analytics', label: '数据看板', icon: 'chart', roles: ['admin'] },
      { to: '/devices', label: '设备与资产', icon: 'box', roles: ['admin', 'photographer'] },
      { to: '/pricing', label: '定价助手', icon: 'wallet', roles: ['admin', 'photographer'] },
      { to: '/staff', label: '员工与权限', icon: 'briefcase', roles: ['admin'] },
      { to: '/settings', label: '设置', icon: 'settings', roles: ['admin', 'photographer'] },
    ],
  },
]

const TITLES: Record<string, string> = {
  '/': '工作台',
  '/orders': '订单管理',
  '/backfill': '订单补录',
  '/schedule': '拍摄排期',
  '/photos': '客片管理',
  '/coupons': '优惠券与券码',
  '/content': '小程序内容',
  '/analytics': '数据看板',
  '/devices': '设备与资产',
  '/pricing': '定价助手',
  '/prefs': '偏好设置',
  '/staff': '员工与权限',
  '/settings': '设置',
}

const ROLE_LABEL: Record<string, string> = { admin: '店长', photographer: '摄影师', customer: '客户' }

const SIDEBAR_KEY = 'qtna.sidebar.collapsed'

/** 侧栏折叠状态：只存本机（跟"这台电脑顺不顺手"有关，不是租户数据） */
function readSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_KEY) === '1'
  } catch {
    return false
  }
}

export function Shell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const [menu, setMenu] = useState(false)

  // 登录后拉一次个人偏好（视图模式/核算口径），失败就用本地缓存
  useEffect(() => {
    void loadPrefs().then(() => {
      // 服务端可能存着 closeToTray=false（用户选了「直接退出程序」），
      // 合并完再同步给 Rust，保证关窗行为跟设置页一致。
      syncCloseToTrayFromPrefs()
    })
  }, [user?.id])
  const location = useLocation()
  const [navOpen, setNavOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(readSidebarCollapsed)
  const { theme, toggle } = useTheme()

  // 折叠态「选中」用一条绝对定位的 pill 做位移动画（见 styles-pages.css 0.6.8 段）。
  // 为什么要 JS 量 offsetTop：导航项是按组排的，组间距/字体变化都会影响位置，
  // 用 offsetTop（相对 .nav）比手算更稳。
  const navRef = useRef<HTMLElement | null>(null)
  const [pillTop, setPillTop] = useState(0)
  const [pillOn, setPillOn] = useState(false)

  useEffect(() => {
    if (!collapsed) {
      setPillOn(false)
      return
    }
    const sync = () => {
      const nav = navRef.current
      const active = nav?.querySelector<HTMLElement>('.nav-item.active')
      if (!nav || !active) {
        setPillOn(false)
        return
      }
      setPillTop(active.offsetTop)
      setPillOn(true)
    }
    sync()
    window.addEventListener('resize', sync)
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null
    if (ro && navRef.current) ro.observe(navRef.current)
    return () => {
      window.removeEventListener('resize', sync)
      ro?.disconnect()
    }
  }, [collapsed, location.pathname, user?.id])

  // 折叠状态落盘；Ctrl+B 是参考桌面端编辑器的习惯键
  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_KEY, collapsed ? '1' : '0')
    } catch {
      /* 隐私模式 */
    }
  }, [collapsed])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return
      if (e.key.toLowerCase() !== 'b') return
      e.preventDefault()
      setCollapsed((v) => !v)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const title = TITLES[location.pathname] ?? ''
  // 订单号/客户手机尾号现在还不能全站搜，所以顶栏不放搜索框 —— 放一个点了没反应的框比不放更差。
  const initial = (user?.nickname || ROLE_LABEL[user?.role ?? ''] || '?').slice(0, 1)
  const roleLabel = ROLE_LABEL[user?.role ?? ''] ?? ''
  // 昵称和角色名一样时（种子数据的"店长/店长"）只留一行，副行显示手机号，别重复
  const displayName = user?.nickname || roleLabel || '未登录'
  const displaySub = displayName === roleLabel ? (user?.phone ?? '') : roleLabel

  return (
    <div className={`shell${collapsed ? ' is-collapsed' : ''}`}>
      <aside className={`sidebar ${navOpen ? 'open' : ''}`}>
        <div className="brand">
          <span className="brand-mark">两</span>
          <div className="brand-text">
            <b>两小只摄影</b>
            <small>工作室后台</small>
          </div>
          <button
            className="sidebar-collapse"
            onClick={() => setCollapsed((v) => !v)}
            title={collapsed ? '展开侧栏（Ctrl+B）' : '收起侧栏（Ctrl+B）'}
            aria-label={collapsed ? '展开侧栏' : '收起侧栏'}
            aria-expanded={!collapsed}
          >
            {collapsed ? '›' : '‹'}
          </button>
        </div>

        <div className="store-line">当前门店 · 默认门店</div>

        <nav className="nav" ref={navRef}>
          {collapsed ? (
            <span
              className={`nav-active-pill${pillOn ? ' is-on' : ''}`}
              style={{ transform: `translateY(${pillTop}px)` }}
              aria-hidden="true"
            />
          ) : null}
          {GROUPS.map((g) => {
            const items = g.items.filter((i) => !i.roles || (user && isStaff(user) && i.roles.includes(user.role as 'admin' | 'photographer')))
            if (items.length === 0) return null
            return (
              <div className="nav-group" key={g.title}>
                <div className="nav-title">{g.title}</div>
                {items.map((i) => (
                  <NavLink
                    key={i.to}
                    to={i.to}
                    end={i.to === '/'}
                    className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
                    onClick={() => setNavOpen(false)}
                    title={collapsed ? i.label : undefined}
                    aria-label={collapsed ? i.label : undefined}
                  >
                    <Icon name={i.icon} size={17} />
                    <span>{i.label}</span>
                  </NavLink>
                ))}
              </div>
            )
          })}
        </nav>

        <div className="sidebar-foot">
          <div className="who">
            <span className="avatar sm">{initial}</span>
            <div>
              <b>{displayName}</b>
              <small>{displaySub}</small>
            </div>
          </div>
          <button className="btn ghost sm block" onClick={logout}>
            退出登录
          </button>
          {collapsed ? (
            <button
              className="sidebar-expand"
              onClick={() => setCollapsed(false)}
              title="展开侧栏（Ctrl+B）"
              aria-label="展开侧栏"
              aria-expanded={false}
            >
              ›
            </button>
          ) : null}
        </div>
      </aside>

      {navOpen ? <div className="nav-mask" onClick={() => setNavOpen(false)} /> : null}

      <div className="main-wrap">
        <header className="topbar">
          <button className="nav-toggle" onClick={() => setNavOpen((v) => !v)} aria-label="菜单">
            ☰
          </button>
          <div className="crumb">
            <span>工作台</span>
            <i>›</i>
            <b>{title}</b>
          </div>
          <div className="topbar-right">
            <PluginBadge />
            <div className="menu-wrap">
              <button className="icon-btn" title={theme === 'dark' ? '切到浅色' : '切到深色'} onClick={toggle}>
                {theme === 'dark' ? '☀' : '☾'}
              </button>
              {menu ? (
                <>
                  <div className="nav-mask" style={{ zIndex: 55 }} onClick={() => setMenu(false)} />
                  <div className="menu-pop">
                    <button onClick={() => { setMenu(false); navigate('/settings') }}>设置</button>
                    <button onClick={() => { setMenu(false); navigate('/staff') }}>员工与权限</button>
                  </div>
                </>
              ) : null}
            </div>
            <NavLink to="/orders" className="todo-pill" title="只看等你处理的单">
              待办
            </NavLink>
            <span className="avatar">{initial}</span>
          </div>
        </header>

        <main className="main">{children}</main>
      </div>
    </div>
  )
}
