import clsx from 'clsx'

export interface TableColumn<T> {
  key: string
  header: string
  width: string
  align?: 'left' | 'center' | 'right'
  sortable?: boolean
  className?: string
  renderCell?: (item: T) => React.ReactNode
}

// Helper to generate grid template columns from column definitions
export function getGridColumns<T>(columns: Array<TableColumn<T>>): string {
  return columns.map((col) => col.width).join(' ')
}

// Helper to get cell alignment classes
export function getCellAlignment(align?: 'left' | 'center' | 'right'): string {
  switch (align) {
    case 'center':
      return 'flex items-center justify-center'
    case 'right':
      return 'flex items-center justify-end'
    default:
      return 'flex items-center' // left is default
  }
}

// Helper for sort indicator text
export function getSortIndicator(
  sortBy: string,
  sortOrder: 'asc' | 'desc',
  columnKey: string
): string {
  if (sortBy !== columnKey) return ''
  return sortOrder === 'asc' ? '↑' : '↓'
}

// Row styles generator with pseudo-border pattern
export function getVirtualRowStyles(virtualItem: { start: number }, hasHover = true) {
  return {
    className: clsx(
      'min-w-[900px] relative',
      hasHover && 'hover:bg-muted/50',
      'after:absolute after:bottom-0 after:left-0 after:right-0 after:h-[1px] after:bg-border'
    ),
    style: {
      position: 'absolute' as const,
      top: 0,
      left: 0,
      width: '100%',
      transform: `translateY(${virtualItem.start}px)`,
      willChange: 'transform',
    },
  }
}

// Column width recommendations
export const columnWidths = {
  // Checkbox/small icon columns
  checkbox: '40px',
  icon: '50px',

  // Text columns
  name: 'minmax(180px,2fr)', // Primary text, flexible
  description: 'minmax(200px,3fr)', // Long text, more flexible

  // Numeric columns
  age: 'minmax(60px,80px)', // 2-3 digits
  grade: 'minmax(60px,80px)', // 1-2 digits
  count: 'minmax(80px,100px)', // 1-4 digits

  // Status/Badge columns
  status: 'minmax(100px,120px)', // Short badges
  badge: 'minmax(90px,110px)', // Single badge
  type: 'minmax(120px,140px)', // Medium badges
  gender: 'minmax(60px,80px)', // M/F/NB badges
  genderIdentity: 'minmax(140px,160px)', // Longer gender identity

  // Other columns
  session: 'minmax(100px,140px)', // Session names
  bunk: 'minmax(80px,100px)', // Bunk codes
  actions: 'minmax(100px,120px)', // 2-3 action buttons

  // Confidence columns
  confidence: 'minmax(90px,110px)', // Percentage values
}
