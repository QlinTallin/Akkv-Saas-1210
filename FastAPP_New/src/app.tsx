import type { PropsWithChildren } from 'react'
import { AuthProvider } from './auth/AuthProvider'
import './app.scss'

/**
 * 应用入口：只做两件事 —— 挂全局登录上下文、引入设计令牌。
 * 主题跟随系统深色（app.config.ts 的 darkmode + theme.json），不需要 JS 干预。
 */
function App({ children }: PropsWithChildren) {
  return <AuthProvider>{children}</AuthProvider>
}

export default App
