/**
 * PM2 进程配置
 *
 *   npm i -g pm2
 *   pm2 start deploy/ecosystem.config.cjs --env production
 *   pm2 save && pm2 startup     # 开机自启
 *   pm2 logs fastapp-api        # 看日志
 *   pm2 restart fastapp-api     # 改了代码 npm run build 之后重启
 *
 * 单进程即可：2C4G 跑 cluster 模式收益很小，反而让"两个进程抢同一个上传目录/日志"变复杂。
 * 等 QPS 真的上来了（比如后台导出报表很慢），再开 instances: 2。
 */
module.exports = {
  apps: [
    {
      name: 'fastapp-api',
      script: 'dist/index.js',
      cwd: __dirname + '/..',
      instances: 1,
      exec_mode: 'fork',
      max_memory_restart: '400M',
      env_production: {
        NODE_ENV: 'production',
        PORT: 3000,
        HOST: '127.0.0.1', // 生产只监听本机，公网必须经 nginx
      },
      error_file: 'logs/error.log',
      out_file: 'logs/out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      merge_logs: true,
    },
  ],
}
