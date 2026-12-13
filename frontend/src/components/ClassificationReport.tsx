import './ClassificationReport.css'

const SUMMARY_KEYS = ['macro avg', 'weighted avg']

type ReportRow = { precision: number; recall: number; 'f1-score': number; support: number }

interface Props {
  report: Record<string, unknown>
}

function isRow(v: unknown): v is ReportRow {
  return typeof v === 'object' && v !== null && 'precision' in v
}

/** Score cell: value plus a thin bar, coloured by how good the score is. */
function Score({ value }: { value: unknown }) {
  if (typeof value !== 'number') return <td className="num">—</td>
  const tone = value >= 0.85 ? 'hi' : value >= 0.6 ? 'mid' : 'lo'
  return (
    <td className="num">
      <span className="score">
        <span className="score__value">{value.toFixed(2)}</span>
        <span className="score__bar"><span className={`score__fill score__fill--${tone}`} style={{ width: `${value * 100}%` }} /></span>
      </span>
    </td>
  )
}

export default function ClassificationReport({ report }: Props) {
  const classKeys = Object.keys(report).filter(k => k !== 'accuracy' && !SUMMARY_KEYS.includes(k) && isRow(report[k]))
  const accuracy = typeof report.accuracy === 'number' ? report.accuracy : undefined
  const macro = isRow(report['macro avg']) ? report['macro avg'] : undefined

  return (
    <div className="card report">
      {accuracy !== undefined && (
        <div className="report__headline">
          <div>
            <span className="report__headline-label">Overall accuracy</span>
            <span className="report__headline-value num">{(accuracy * 100).toFixed(1)}%</span>
          </div>
          {macro && <span className="report__headline-support">{macro.support.toLocaleString()} test samples · {classKeys.length} classes</span>}
        </div>
      )}
      <div className="table-wrap">
        <table className="table report__table">
          <thead>
            <tr>
              <th>Class</th>
              <th className="num">Precision</th>
              <th className="num">Recall</th>
              <th className="num">F1-score</th>
              <th className="num">Support</th>
            </tr>
          </thead>
          <tbody>
            {classKeys.map(k => {
              const r = report[k] as ReportRow
              return (
                <tr key={k}>
                  <td className="report__label">{k}</td>
                  <Score value={r.precision} />
                  <Score value={r.recall} />
                  <Score value={r['f1-score']} />
                  <td className="num mono">{r.support}</td>
                </tr>
              )
            })}
            {SUMMARY_KEYS.filter(k => isRow(report[k])).map(k => {
              const r = report[k] as ReportRow
              return (
                <tr key={k} className="report__summary">
                  <td className="report__label">{k}</td>
                  <Score value={r.precision} />
                  <Score value={r.recall} />
                  <Score value={r['f1-score']} />
                  <td className="num mono">{r.support}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
