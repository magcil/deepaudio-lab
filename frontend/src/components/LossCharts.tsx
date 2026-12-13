import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
} from 'recharts'
import type { Loss } from '../services/runService'

interface Props {
  losses: Loss[]
}

interface ChartPoint {
  epoch: number
  train?: number
  validation?: number
}

const COLORS = { train: '#6ba9ec', validation: '#e3ac4f' }
const AXIS = '#64788e'

export default function LossCharts({ losses }: Props) {
  if (losses.length === 0) return null

  const byEpoch = losses.reduce<Record<number, ChartPoint>>((acc, l) => {
    if (!acc[l.epoch]) acc[l.epoch] = { epoch: l.epoch }
    acc[l.epoch][l.split_type] = l.loss
    return acc
  }, {})

  const data = Object.values(byEpoch).sort((a, b) => a.epoch - b.epoch)
  const hasTrain = data.some(d => d.train !== undefined)
  const hasValidation = data.some(d => d.validation !== undefined)

  const best = data.reduce<ChartPoint | undefined>(
    (b, d) => (d.validation !== undefined && (b?.validation === undefined || d.validation < b.validation) ? d : b),
    undefined,
  )

  return (
    <ResponsiveContainer width="100%" height={300}>
      <LineChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 18 }}>
        <CartesianGrid stroke="rgba(148,173,199,0.08)" vertical={false} />
        <XAxis
          dataKey="epoch"
          tick={{ fill: AXIS, fontSize: 11 }}
          tickLine={false}
          axisLine={{ stroke: 'rgba(148,173,199,0.18)' }}
          label={{ value: 'Epoch', position: 'insideBottom', offset: -10, fill: AXIS, fontSize: 11 }}
        />
        <YAxis
          tick={{ fill: AXIS, fontSize: 11 }}
          tickLine={false}
          axisLine={false}
          width={52}
          tickFormatter={(v: number) => v.toFixed(2)}
        />
        <Tooltip
          cursor={{ stroke: 'rgba(148,173,199,0.25)' }}
          contentStyle={{
            background: '#16212e',
            border: '1px solid rgba(148,173,199,0.22)',
            borderRadius: 8,
            fontSize: 12,
            color: '#e6edf5',
            boxShadow: '0 10px 30px rgba(0,0,0,0.4)',
          }}
          labelStyle={{ color: '#96aabf', marginBottom: 4 }}
          labelFormatter={v => `Epoch ${v}`}
          formatter={(v, name) => [
            typeof v === 'number' ? v.toFixed(4) : String(v),
            String(name).charAt(0).toUpperCase() + String(name).slice(1),
          ]}
        />
        <Legend
          verticalAlign="top"
          align="right"
          iconType="plainline"
          wrapperStyle={{ fontSize: 12, color: '#96aabf', paddingBottom: 12 }}
          formatter={(value: string) => value.charAt(0).toUpperCase() + value.slice(1)}
        />
        {best && (
          <ReferenceLine
            x={best.epoch}
            stroke="rgba(79,191,143,0.55)"
            strokeDasharray="4 4"
            label={{ value: `best · epoch ${best.epoch}`, position: 'insideTopRight', fill: '#4fbf8f', fontSize: 11 }}
          />
        )}
        {hasTrain && (
          <Line
            type="monotone"
            dataKey="train"
            stroke={COLORS.train}
            strokeWidth={2}
            dot={data.length < 3}
            activeDot={{ r: 4 }}
            isAnimationActive={false}
          />
        )}
        {hasValidation && (
          <Line
            type="monotone"
            dataKey="validation"
            stroke={COLORS.validation}
            strokeWidth={2}
            dot={data.length < 3}
            activeDot={{ r: 4 }}
            isAnimationActive={false}
          />
        )}
      </LineChart>
    </ResponsiveContainer>
  )
}
