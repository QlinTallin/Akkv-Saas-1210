import path from 'node:path'
import { defineConfig } from '@tarojs/cli'
import tailwindcss from 'tailwindcss'
import type { Plugin } from 'vite'
import { UnifiedViteWeappTailwindcssPlugin as uvtw } from 'weapp-tailwindcss/vite'

const reactOptimizeDeps = ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime']

export default defineConfig<'vite'>({
  projectName: 'fastapp-miniprogram',
  date: '2026-11-28',
  designWidth: 375,
  deviceRatio: {
    640: 2.34 / 2,
    750: 1,
    375: 2,
    828: 1.81 / 2,
  },
  sourceRoot: 'src',
  outputRoot: 'dist',
  plugins: [],
  alias: {
    '@': path.resolve(__dirname, '../src'),
  },
  defineConstants: {},
  copy: {
    patterns: [],
    options: {},
  },
  framework: 'react',
  compiler: {
    type: 'vite',
    vitePlugins: [
      {
        name: 'react-dependency-prebundle',
        config() {
          if (process.env.TARO_ENV !== 'h5') return
          return { optimizeDeps: { include: reactOptimizeDeps } }
        },
      },
      {
        // 通过 vite 插件把 tailwindcss 注入 postcss 链路
        name: 'postcss-config-loader-plugin',
        config(config) {
          if (typeof config.css?.postcss === 'object') {
            config.css?.postcss.plugins?.unshift(tailwindcss())
          }
        },
      },
      uvtw({
        // rem → rpx
        rem2rpx: {
          rootValue: 24,
          propList: ['*'],
          transformUnit: 'rpx',
        } as never,
        cssChildCombinatorReplaceValue: ['view', 'text', 'button'],
        disabled: process.env.TARO_ENV === 'h5',
        // taro vite 会移除 tailwind 的 CSS 变量，必须开启重新注入
        injectAdditionalCssVarScope: true,
      }),
    ] as Plugin[],
  } as any,
  mini: {
    imageUrlLoaderOption: { limit: 0 },
    fontUrlLoaderOption: { limit: 0 },
    mediaUrlLoaderOption: { limit: 0 },
    postcss: {
      pxtransform: {
        enable: true,
        config: { baseFontSize: 12, minRootSize: 12 },
      },
      cssModules: {
        enable: false,
        config: { namingPattern: 'module', generateScopedName: '[name]__[local]___[hash:base64:5]' },
      },
    },
  },
  // H5 是给桌面后台做"实时预览"用的，单独输出目录，避免把小程序产物覆盖掉
  // （Taro 4.1 的 IH5Config 类型里还没声明 outputRoot，但运行时认，故 as any）
  h5: {
    // @ts-expect-error Taro 4.1 的 IH5Config 未声明 outputRoot，但 vite 端会读
    outputRoot: 'dist-h5',
    publicPath: '/static/preview/',
    staticDirectory: 'static',
    sassLoaderOption: {
      additionalData: '@use "@/styles/overrides.scss";',
    },
    miniCssExtractPluginOption: {
      ignoreOrder: true,
      filename: 'css/[name].[hash].css',
      chunkFilename: 'css/[name].[chunkhash].css',
    },
    postcss: {
      pxtransform: {
        enable: true,
        config: { baseFontSize: 12, minRootSize: 12 },
      },
      autoprefixer: { enable: true, config: {} },
      cssModules: {
        enable: false,
        config: { namingPattern: 'module', generateScopedName: '[name]__[local]___[hash:base64:5]' },
      },
    },
    devServer: { open: false },
  },
})
