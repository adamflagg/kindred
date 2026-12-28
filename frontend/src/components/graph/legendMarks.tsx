/** The little pictures a graph's legend is made of, for the graphs' own legends and the Visual Guide. */

/** One camper asked. */
export function DashedLine({ color }: { color: string | undefined }) {
  return (
    <svg width="20" height="6" className="flex-shrink-0">
      <line x1="0" y1="3" x2="20" y2="3" stroke={color} strokeWidth="2" strokeDasharray="4 2" />
    </svg>
  )
}

/** Both asked. */
export function SolidLine({ color }: { color: string | undefined }) {
  return (
    <svg width="20" height="8" className="flex-shrink-0">
      <line x1="0" y1="4" x2="20" y2="4" stroke={color} strokeWidth="3" />
    </svg>
  )
}
