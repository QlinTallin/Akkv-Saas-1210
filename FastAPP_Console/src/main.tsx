import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { AuthProvider } from './auth'
import App from './App'
import { syncCloseToTrayFromPrefs } from './lib/desktop'
// 0.6.1 token 层：变量只在这里定义（规范 §10 阶段 A），必须排在其它样式之前。
import './tokens.css'
import './styles.css'
import './styles-backdrop.css'
// 0.5.4 页面级覆盖：必须放在全局样式之后，才能盖住 styles.css 的 .table{min-width:0} /
// .mini-cell{height:28px} 等既有规则；不直接改 styles.css / styles-backdrop.css 的原因见文件头技术债。
import './styles-pages.css'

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
