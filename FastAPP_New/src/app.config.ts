const pages = [
  // 客户端（15）
  'pages/home/index',
  'pages/gallery/index',
  'pages/booking/index',
  'pages/contact/index',
  'pages/equipment/index',
  'pages/order-pay/index',
  'pages/select-photos/index',
  'pages/orders/index',
  'pages/coupons/index',
  'pages/login/index',
  'pages/feedback/index',
  'pages/privacy/index',
  'pages/notice/index',
  'pages/collected-info/index',
  'pages/shared-info/index',
  'pages/comic/index',
  // 组件陈列页（开发用，所有组件一屏可见）
  'pages/kitchen-sink/index',
]

export default defineAppConfig({
  pages,
  darkmode: true,
  themeLocation: 'theme.json',
  tabBar: {
    // 走 theme.json 的变量：darkmode 打开后 tabBar 才会跟着系统变深色
    color: '@tabColor',
    selectedColor: '@tabSelectedColor',
    backgroundColor: '@tabBg',
    // borderStyle 只接受 black/white 字面量（Taro 类型限制），保持旧版的 white
    borderStyle: 'white',
    list: [
      {
        pagePath: 'pages/home/index',
        text: '首页',
        iconPath: './assets/icons/home_unselected.png',
        selectedIconPath: './assets/icons/home_selected.png',
      },
      {
        pagePath: 'pages/gallery/index',
        text: '客片',
        iconPath: './assets/icons/gallery_unselected.png',
        selectedIconPath: './assets/icons/gallery_selected.png',
      },
      {
        pagePath: 'pages/booking/index',
        text: '预约',
        iconPath: './assets/icons/booking_unselected.png',
        selectedIconPath: './assets/icons/booking_selected.png',
      },
      {
        pagePath: 'pages/contact/index',
        text: '我的',
        iconPath: './assets/icons/contact_unselected.png',
        selectedIconPath: './assets/icons/contact_selected.png',
      },
    ],
  },
  window: {
    backgroundTextStyle: '@bgTxt',
    navigationBarBackgroundColor: '@navBg',
    navigationBarTitleText: '两小只摄影',
    navigationBarTextStyle: '@navTxt',
    backgroundColor: '@winBg',
  },
})
