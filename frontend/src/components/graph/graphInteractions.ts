/**
 * Graph interaction utilities for Cytoscape social network graphs
 * Extracted from SocialNetworkGraph.tsx
 */
import type { Core, NodeSingular } from 'cytoscape'

/**
 * Adjust label positions to prevent overlap
 */
export function adjustLabelPositions(cy: Core): void {
  // Check if cy is valid and not destroyed
  if (cy.destroyed()) return

  // Sort nodes by Y position (exclude parent nodes - they have fixed label positions)
  const nodes = cy
    .nodes()
    .filter((n) => !n.data('isBunkParent'))
    .sort((a, b) => {
      return (a as NodeSingular).position().y - (b as NodeSingular).position().y
    })

  // Track label positions to detect overlaps
  const labelBounds: Array<{
    node: NodeSingular
    top: number
    bottom: number
    left: number
    right: number
  }> = []

  nodes.forEach((node) => {
    // Ensure node is not removed
    if (node.removed()) return

    try {
      const pos = node.renderedPosition()
      const bb = node.renderedBoundingBox()
      const label = node.data('label') ?? ''
      const labelWidth = label.length * 6 // Approximate width
      const labelHeight = 14 // Font size

      // Default label position (below node)
      let offsetY = 5
      let collision = true
      let attempts = 0
      // Cap at 3 attempts (max ~50px below node) — beyond this, labels are
      // visibly orphaned from their nodes. Accept some collision in dense
      // areas rather than push labels arbitrarily far.
      const MAX_ATTEMPTS = 3

      // Try different positions to avoid overlap
      while (collision && attempts < MAX_ATTEMPTS) {
        const labelTop = bb.y2 + offsetY
        const labelBottom = labelTop + labelHeight
        const labelLeft = pos.x - labelWidth / 2
        const labelRight = pos.x + labelWidth / 2

        collision = false

        // Check collision with other labels
        for (const other of labelBounds) {
          if (other.node.id() === node.id()) continue

          // Check if rectangles overlap
          if (!(
            labelRight < other.left ||
            labelLeft > other.right ||
            labelBottom < other.top ||
            labelTop > other.bottom
          )) {
            collision = true
            offsetY += 15 // Move down
            break
          }
        }

        attempts++

        if (!collision) {
          // Save this label's bounds
          labelBounds.push({
            node,
            top: labelTop,
            bottom: labelBottom,
            left: labelLeft,
            right: labelRight,
          })

          // Apply the offset
          node.style('text-margin-y', offsetY)
        }
      }
    } catch {
      // Silently skip this node if there's an error accessing its properties
      // This can happen during view transitions
    }
  })
}

/**
 * Update edge visibility based on filter settings
 */
export function updateEdgeVisibility(cy: Core, showEdges: Record<string, boolean>): void {
  if (cy.destroyed()) return

  // Batch style updates for better performance
  cy.batch(() => {
    cy.edges().forEach((edge) => {
      const edgeType = edge.data('edge_type')
      const isBundled = edgeType === 'bundled'

      if (isBundled) {
        // For bundled edges, check if any of the bundled types should be shown
        const types = edge.data('types') ?? []
        const shouldShow = types.some((type: string) => showEdges[type])

        edge.style({
          opacity: shouldShow ? 1 : 0,
          events: shouldShow ? 'yes' : 'no',
          'transition-property': 'opacity',
          'transition-duration': '300ms',
          'transition-timing-function': 'ease-in-out',
        })
      } else if (edgeType in showEdges) {
        // Known edge type - use checkbox state with smooth transition
        const shouldShow = showEdges[edgeType]

        edge.style({
          opacity: shouldShow ? 1 : 0,
          events: shouldShow ? 'yes' : 'no',
          'transition-property': 'opacity',
          'transition-duration': '300ms',
          'transition-timing-function': 'ease-in-out',
        })
      } else {
        // Unknown edge type - hide with transition
        edge.style({
          opacity: 0,
          events: 'no',
          'transition-property': 'opacity',
          'transition-duration': '300ms',
          'transition-timing-function': 'ease-in-out',
        })
      }
    })
  })
}
