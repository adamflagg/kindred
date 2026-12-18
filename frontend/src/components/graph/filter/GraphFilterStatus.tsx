import { ChipButton } from '../../../kit/Chip'

interface GraphFilterStatusProps {
  unitCount: number
  bunkCount: number
  onClick: () => void
}

export default function GraphFilterStatus({
  unitCount,
  bunkCount,
  onClick,
}: GraphFilterStatusProps) {
  const isActive = unitCount > 0 || bunkCount > 0
  if (!isActive) return null

  const parts: string[] = []
  if (unitCount > 0) parts.push(`${unitCount} ${unitCount === 1 ? 'unit' : 'units'}`)
  if (bunkCount > 0) parts.push(`${bunkCount} ${bunkCount === 1 ? 'bunk' : 'bunks'}`)
  const text = `Filtered: ${parts.join(', ')}`

  return (
    <ChipButton
      onClick={onClick}
      shape="full-3x1-xs-sb+hover-opacity-90+shadow-md+transition"
      tone="primary.primary-foreground.nodark"
      className="absolute top-2 left-1/2 z-20 -translate-x-1/2"
    >
      {text}
    </ChipButton>
  )
}
