import { Navigate, Route, Routes } from 'react-router-dom'
import { Backdrop } from './components/Backdrop'
import { Shell } from './components/Shell'
import { isStaff, useAuth } from './auth'
import Login from './pages/Login'
import Dashboard from './pages/Dashboard'
import Orders from './pages/Orders'
import Schedule from './pages/Schedule'
import Photos from './pages/Photos'
import Coupons from './pages/Coupons'
import Content from './pages/Content'
import Analytics from './pages/Analytics'
import Devices from './pages/Devices'
import Pricing from './pages/Pricing'
import Preferences from './pages/Preferences'
import Backfill from './pages/Backfill'
import Staff from './pages/Staff'
import PriceBook from './pages/PriceBook'
import AppSettings from './pages/AppSettings'
import OrderDetail from './pages/OrderDetail'

/** 登录守卫：没登录去登录页；客户账号（在小程序注册的）没有后台权限 */
function Guard({ children }: { children: JSX.Element }) {
  const { user, ready } = useAuth()
  if (!ready) return <div className="login-wrap">正在确认登录状态…</div>
  if (!user) return <Navigate to="/login" replace />
  if (!isStaff(user)) return <Navigate to="/login" replace />
  return <Shell>{children}</Shell>
}

function page(element: JSX.Element) {
  return <Guard>{element}</Guard>
}

export default function App() {
  return (
    <>
      {/* 背景层在最底下（z-index:0），内容容器 .shell/.login-wrap 提到 z-index:1 保证可点 */}
      <Backdrop />
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/" element={page(<Dashboard />)} />
        <Route path="/orders" element={page(<Orders />)} />
        <Route path="/schedule" element={page(<Schedule />)} />
        <Route path="/photos" element={page(<Photos />)} />
        <Route path="/settings" element={page(<AppSettings />)} />
        <Route path="/coupons" element={page(<Coupons />)} />
        <Route path="/content" element={page(<Content />)} />
        <Route path="/analytics" element={page(<Analytics />)} />
        <Route path="/pricebook" element={page(<PriceBook />)} />
        <Route path="/devices" element={page(<Devices />)} />
        <Route path="/pricing" element={page(<Pricing />)} />
        <Route path="/orders/:id" element={page(<OrderDetail />)} />
        <Route path="/backfill" element={page(<Backfill />)} />
        <Route path="/staff" element={page(<Staff />)} />
        <Route path="/prefs" element={page(<Preferences />)} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  )
}
