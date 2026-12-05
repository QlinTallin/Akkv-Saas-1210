declare namespace NodeJS {
  interface ProcessEnv {
    /** 后端唯一入口地址，例如 https://api.your-domain.com */
    TARO_APP_API_BASE?: string
    /** '1' 时使用本地模拟数据 */
    TARO_APP_USE_MOCK?: string
    TARO_APP_APPID?: string
    TARO_ENV?: 'weapp' | 'h5' | 'rn'
  }
}
