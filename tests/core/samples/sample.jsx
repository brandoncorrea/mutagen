/**
 * JavaScript with JSX, as sample.ts: shapes a mutator gets wrong.
 * ast-mutators-parse.test.js mutates it; nothing runs it.
 */
import { Component, lazy } from 'react'

const Chart = lazy(() => import('./Chart.jsx'))

!function () { Component.displayName ||= 'Component' }()

const isObject = it => it !== null && !Array.isArray(it) && typeof it == 'object'
const optionsOf = given => given && { ...given, isGiven: true }
const orEmpty = given => given || {}
const copyOf = given => Object.assign({}, given)
const counted = given => structuredClone(given)?.length
const noop = () => void 0

export class Panel extends Component {
  static defaultProps = { title: '', rows: [] }
  state = { page: 0, isBusy: false }

  async load(page = this.state.page + 1) {
    if (this.state.isBusy) return
    this.setState({ isBusy: !0 })
    try {
      const reply = await (await fetch(`/rows?page=${page}`)).json()
      if (reply.error) throw reply.error
      this.setState({ page, rows: [...(reply.rows || []), ...this.props.rows] })
    } catch {
      return this.state.failures = -~this.state.failures
    } finally {
      this.setState({ isBusy: false })
    }
  }

  render() {
    const { title, rows, ...rest } = this.props
    const { page, undefined: missing = undefined } = this.state
    const options = { undefined, missing, ...optionsOf(rest) }
    let widest = 0
    for (let i = 0, n = rows.length; i < n; i++) {
      if (!isObject(rows[i])) continue
      widest = Math.max(widest, String(rows[i].name).length * 2)
    }
    for (const row of rows) if (row.isLast) break; else noop(row)
    return <>
      {title && <h1 {...options}>{title.trim()}</h1>}
      {page > 0 || <p>{page ? '' : "empty"}</p>}
      <Chart {...copyOf(rest)} width={widest & ~1} size={+counted(rows)} />
      <button onClick={() => this.load()} disabled={!(rows.length < 100 && page >= 0)} />
      {rows.map((row, at) => <Row key={at} {...orEmpty(row)} />).reverse()}
    </>
  }
}

const Row = ({ name = 'none', ...rest }) => {
  switch (typeof name) {
    case 'string': return <li {...rest}>{name}</li>
    case 'number':
      name = -name
      break
    default:
      if ('toString' in name) name = name.toString()
  }
  return <li>{name}</li>
}
