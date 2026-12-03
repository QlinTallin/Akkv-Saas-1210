import { useEffect, useState } from 'react'
import { api, ApiError, type AdminPackage } from '../api'
import { Card } from '../ui'
import { Packages } from './Content'

/**
 * 套餐与价格：从「小程序内容」里拆出来的独立页。
 * 理由：价格是每天都要动的东西，不该跟文案/公告挤在一个"发版"流程里；
 * 摄影师也要能自己调（前提是账号有 content:write）。
 */
export default function PriceBook() {
  const [rows, setRows] = useState<AdminPackage[]>([])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  async function load() {
    try {
      const d = await api.adminContent()
      setRows(d.packages ?? [])
      setError('')
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '读不到套餐')
    }
  }

  useEffect(() => {
    void load()
  }, [])

  async function run(fn: () => Promise<unknown>, okText?: string) {
    setBusy(true)
    setError('')
    try {
      await fn()
      if (okText) setNotice(okText)
      await load()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h1 className="page-title">套餐与价格</h1>
      <p className="page-sub">
        改价格、时长、缓冲、精修张数。时长决定客户能选哪些时段——改完排期会按新时长重新切。
      </p>

      {error ? <div className="alert error">{error}</div> : null}
      {notice ? <div className="alert ok">{notice}</div> : null}

      <Card>
        <div className="card-title">在售套餐</div>
        <p className="field-hint" style={{ marginTop: 0 }}>
          保存即生效，客户下次打开小程序看到的就是新价格；已下的单不受影响（订单里存的是下单时的快照）。
        </p>
        <Packages rows={rows} busy={busy} run={run} />
      </Card>
    </>
  )
}
