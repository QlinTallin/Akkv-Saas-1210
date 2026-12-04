import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { AuthProvider } from './auth'
import App from './App'
import { syncCloseToTrayFromPrefs } from './lib/desktop'
import './styles.css'
import './styles-backdrop.css'

// 渲染前把「关闭主窗口时」的偏好同步给 Rust：默认值在 Rust 侧是「最小化到托盘」，
// 用户在设置页选了「直接退出」的话以本机偏好为准（否则关窗永远被拦截）。
syncCloseToTrayFromPrefs()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
)
