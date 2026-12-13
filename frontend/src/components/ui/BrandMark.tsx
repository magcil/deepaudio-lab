/** The DeepAudioLab mark: a navy disc with a steel-blue waveform. */
export default function BrandMark({ size = 30 }: { size?: number }) {
  const bars: [number, number][] = [
    [13, 10], [20, 18], [27, 32], [34, 22], [41, 8], [48, 20], [55, 10],
  ]
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r="31" fill="#0a121c" stroke="rgba(127,166,207,0.35)" strokeWidth="1.5" />
      <g stroke="#7fa6cf" strokeWidth="3.6" strokeLinecap="round">
        {bars.map(([x, h]) => (
          <line key={x} x1={x} x2={x} y1={32 - h / 2} y2={32 + h / 2} />
        ))}
      </g>
    </svg>
  )
}
