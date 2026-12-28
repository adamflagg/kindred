import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Core } from 'cytoscape'
import cytoscape from 'cytoscape'
// @ts-expect-error - No types available for cytoscape-fcose
import fcose from 'cytoscape-fcose'
import BubbleSets from 'cytoscape-bubblesets'
// @ts-expect-error - No types available for cytoscape-svg
import cytoscapeSvg from 'cytoscape-svg'
import { useYear } from '../hooks/useCurrentYear'
import { useBunkNames } from '../hooks/useBunkNames'
import { Network } from 'lucide-react'
import { FailedLine, QueryGuard } from '../kit/QueryGuard'
import CamperDetailsPanel from './CamperDetailsPanel'
import clsx from 'clsx'
import {
  ZOOM_SETTINGS,
  GraphControls,
  GraphLegend,
  GraphHelp,
  drawBunkBubbles,
  clearBubbles,
  adjustLabelPositions,
  updateEdgeVisibility,
  getCytoscapeStyles,
  createGraphElements,
  prepareWorkerInput,
  setupGraphEventHandlers,
  getFcoseOptions,
  type PopperRef,
} from './graph'
import { cleanupPoppers, cleanupCytoscape } from '../hooks/graph'
import { useGraphFilter } from '../hooks/useGraphFilter'
import { useScopedGraphData } from '../hooks/useScopedGraphData'
import { GraphFilterButton, GraphFilterPopover, GraphFilterStatus } from './graph/filter'
import GenderTabBar from './graph/GenderTabBar'
import GraphDisplayMenu from './graph/GraphDisplayMenu'
import {
  parseFilterFromSearchParams,
  type BunkSummary,
  type FilterState,
} from './graph/graphFilter'
import { filterBunksByGender, scopeToTab, type BunkSummaryWithGender } from './graph/genderFilter'
import { useSearchParams } from 'react-router'
import { useLinkedAgSessions } from '../hooks/useLinkedAgSessions'
import { resolveEffectiveScope, shouldDegrade, genderBannerText } from './graph/graphScope'
import { readFailure } from '../utils/failedReads'

// Register extensions only once (survives HMR reloads)
// Use a symbol on globalThis to track registration across module reloads
const EXTENSIONS_REGISTERED = Symbol.for('cytoscape-extensions-registered')
if (!(globalThis as Record<symbol, boolean>)[EXTENSIONS_REGISTERED]) {
  if (!cytoscape.prototype.fcose) {
    cytoscape.use(fcose)
  }
  if (!cytoscape.prototype.bubbleSets) {
    cytoscape.use(BubbleSets)
  }
  if (!cytoscape.prototype.svg) {
    cytoscape.use(cytoscapeSvg)
  }
  ;(globalThis as Record<symbol, boolean>)[EXTENSIONS_REGISTERED] = true
}

interface SocialNetworkGraphProps {
  sessionCmId: number
}

// Import worker types and lifecycle guards
import type { LayoutWorkerOutput } from '../workers/layoutWorker'
import { makeLayoutToken, isStaleLayoutMessage } from '../workers/layoutWorkerGuards'
import { LoadingBlock } from '../kit/States'
import { ToolbarRow, ToolbarText } from '../kit/ToolbarParts'

// Module-level constant: request edges are always-on (not user-toggleable).
// Hoisted outside the component so the reference is stable across renders —
// passing a fresh object literal in deps arrays causes infinite re-renders.
const SHOW_EDGES = { request: true } as const

const STALE_WORDS = 'The last refresh failed, so this may be out of date.'

export default function SocialNetworkGraph({ sessionCmId }: SocialNetworkGraphProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const cyRef = useRef<Core | null>(null)
  const layoutRef = useRef<cytoscape.Layouts | null>(null)
  const bubblesetsRef = useRef<unknown | null>(null)
  const pathsRef = useRef<SVGElement[]>([])
  const poppersRef = useRef<PopperRef[]>([])
  const poppersListenerRef = useRef<((evt?: unknown) => void) | null>(null)
  const layoutWorkerRef = useRef<Worker | null>(null)
  // First-run guard for the resize-on-expand effect: the init effect's
  // onLayoutComplete already calls cy.resize() + cy.fit(), so the
  // expand/collapse effect must skip its first run to avoid re-fitting
  // 200ms later against a possibly-different container size.
  const hasMountedExpandRef = useRef(false)
  /** Monotonically-increasing token issued per layout job.
   *  The worker echoes it back; stale responses (old token ≠ current) are dropped
   *  before they can call cy.batch() on a destroyed instance. */
  const layoutTokenRef = useRef<number>(0)
  useYear() // Ensure year context is available

  // Create refs object for bubble rendering - memoized to avoid recreation on every render
  const bubbleRefs = useMemo(
    () => ({ bubblesetsRef, pathsRef, poppersRef, containerRef, poppersListenerRef }),
    []
  )

  const [selectedNodeId, setSelectedNodeId] = useState<number | null>(null)
  const [showBubbles, setShowBubbles] = useState(true)
  const [isExpanded, setIsExpanded] = useState(false)
  const [showHelp, setShowHelp] = useState(false)
  const [showUnits, setShowUnits] = useState(true)
  const [isComputingLayout, setIsComputingLayout] = useState(false)

  // Read gender straight from the URL so dataSessionCmIds can be computed before
  // useBunkNames (which needs it). useGraphFilter (below) is the write authority;
  // this is a read-only peek to break the hook-ordering cycle.
  const [rawSearchParams] = useSearchParams()
  const urlGender = parseFilterFromSearchParams(rawSearchParams).gender

  // The all-gender groups (by parent_id). Gate the AG tab + provide their cm_ids.
  const agGroups = useLinkedAgSessions(sessionCmId)
  const agSessionCmIds = agGroups.data
  const agAvailable = agSessionCmIds !== undefined && agSessionCmIds.length > 0

  // The sessions whose roster + graph we actually fetch: every AG group when the
  // AG tab is active, otherwise the current main session. (An 'ag' URL with no
  // linked AG harmlessly stays on the main session.)
  const dataSessionCmIds =
    urlGender === 'ag' && agSessionCmIds?.length ? agSessionCmIds : [sessionCmId]

  // Bunk roster for the DATA sessions (used by the picker + as a label fallback).
  const bunkNames = useBunkNames(dataSessionCmIds)
  const bunksData = bunkNames.data
  const allBunks: BunkSummary[] = useMemo(() => {
    if (!bunksData) return []
    return Object.entries(bunksData).map(([id, name]) => ({ cmId: Number(id), name: String(name) }))
  }, [bunksData])

  const allBunksWithGender: BunkSummaryWithGender[] = useMemo(() => {
    if (!bunksData) return []
    return Object.entries(bunksData).map(([id, name]) => ({
      cmId: Number(id),
      name: String(name),
      code: String(name).toLowerCase(),
    }))
  }, [bunksData])

  // Filter state from URL (write authority).
  const {
    filter,
    addUnit,
    removeUnit,
    addBunk,
    removeBunk,
    setGender,
    setEdgeMode,
    clear: clearFilter,
  } = useGraphFilter(allBunks)

  // Effective gender: if 'ag' is active without a linked AG session, fall back to 'all'.
  const gender = filter.gender === 'ag' && !agAvailable ? 'all' : filter.gender

  // Cabins dropped from the gender-derived set (ephemeral; reset on session/gender change).
  const [dropped, setDropped] = useState<Set<string>>(() => new Set())
  const dataSessions = dataSessionCmIds.join()
  useEffect(() => {
    setDropped(new Set())
  }, [dataSessions, gender])

  const resolved = useMemo(
    () =>
      resolveEffectiveScope({
        gender,
        manualUnits: filter.units,
        manualBunks: filter.bunks,
        dropped,
        roster: allBunksWithGender,
      }),
    [gender, filter.units, filter.bunks, dropped, allBunksWithGender]
  )

  // The choice that yielded zero nodes, so that we fell back to the full graph. Another choice gets its own chance.
  const choice = [dataSessions, gender, ...resolved.units, ...resolved.bunks].join()
  const [degradedChoice, setDegradedChoice] = useState<string | null>(null)
  const degraded = degradedChoice === choice

  // What we actually fetch: the resolved scope, or unscoped when degraded.
  const fetchFilter: FilterState = useMemo(
    () => ({
      units: degraded ? [] : resolved.units,
      bunks: degraded ? [] : resolved.bunks,
      gender: 'all',
      edgeMode: filter.edgeMode,
    }),
    [degraded, resolved, filter.edgeMode]
  )

  const genderActive = gender !== 'all'

  // Cabins shown in the Cabins popover: the gender's cabins in gender mode, the
  // full roster otherwise. (allBunks keeps the original BunkSummary[] shape.)
  const popoverBunks: BunkSummary[] = useMemo(() => {
    if (!genderActive) return allBunks
    const derived = new Set(filterBunksByGender(allBunksWithGender, scopeToTab(gender)))
    return allBunks.filter((b) => derived.has(b.name.toLowerCase()))
  }, [genderActive, allBunks, allBunksWithGender, gender])

  // Unchecking a cabin in gender mode drops it (ephemeral); re-checking restores
  // it. In manual mode the picker writes the URL bunk list directly.
  const handleDropOrAddBunk = useCallback(
    (code: string, drop: boolean) => {
      if (genderActive) {
        setDropped((prev) => {
          const next = new Set(prev)
          if (drop) next.add(code)
          else next.delete(code)
          return next
        })
      } else if (drop) {
        removeBunk(code)
      } else {
        addBunk(code)
      }
    },
    [genderActive, removeBunk, addBunk]
  )

  const {
    data: graphData,
    isLoading,
    error,
    isFetching,
    isPlaceholderData,
    refetch,
  } = useScopedGraphData(dataSessionCmIds, fetchFilter)

  // With the cabins never read there was nobody to pick, which is not "no boys". Cabins chosen by hand need no such read.
  const mayDegrade = resolved.active && (!genderActive || readFailure(bunkNames) !== 'unread')

  // Graceful degradation: an active scope that resolves to zero nodes falls back
  // to the full graph for this data-session. URL keeps ?gender so the scoped view
  // self-restores on a session where that gender IS bunked.
  useEffect(() => {
    if (
      !degraded &&
      shouldDegrade({
        scopeActive: mayDegrade,
        // The last choice's answer standing in says nothing about this one: an empty AG is not "no boys".
        isLoading: isLoading || isPlaceholderData,
        hasError: error != null,
        nodeCount: graphData?.nodes.length ?? 0,
      })
    ) {
      setDegradedChoice(choice)
    }
  }, [degraded, choice, mayDegrade, isLoading, isPlaceholderData, error, graphData])

  // With a group left out, an empty choice can be that group's cabins, and those are not without campers.
  const emptyChoice = graphData?.session_left_out
    ? 'Nobody in the chosen cabins can be drawn, so the others are shown.'
    : genderBannerText(gender)
  const banner = [
    degraded && emptyChoice,
    graphData?.session_left_out &&
      'Some all-gender cabins have no bunk requests yet, so their campers are not drawn.',
  ]
    .filter(Boolean)
    .join(' ')

  // Suppress the "no data" empty state while a non-empty graph is still coming:
  // (a) an active scope resolved to zero nodes and we're about to degrade, or
  // (b) we've degraded and the unscoped full-graph fetch is still in flight, or
  // (c) the empty answer belongs to the choice staff just left.
  // Without this, the degrade path briefly flashes the very "No social network
  // data available" message this feature exists to avoid. A genuinely empty
  // session (degraded, fetch settled, still zero nodes) correctly shows empty.
  const fallbackPending =
    error == null &&
    (graphData?.nodes.length ?? 0) === 0 &&
    ((mayDegrade && !degraded) || (degraded && isFetching) || isPlaceholderData)
  // With an error it is the last good answer: the graph stays, under a line saying the refresh failed.
  const shownGraph =
    isLoading || fallbackPending || !graphData?.nodes.length ? undefined : graphData

  // The cabins and the all-gender groups are small reads of their own. Without them the graph is drawn, but unnamed or
  // with a choice missing, and that has to be said: it would look like a session that has none.
  const smallReads = [
    {
      read: bunkNames,
      unread:
        "Couldn't load this session's cabins, so they are not outlined or named here and can't be chosen.",
    },
    { read: agGroups, unread: "Couldn't load the all-gender cabins, so AG can't be chosen." },
  ].map((small) => ({ ...small, failure: readFailure(small.read) }))
  const unreadWords = smallReads.filter((s) => s.failure === 'unread').map((s) => s.unread)
  const staleRead =
    (shownGraph !== undefined && error != null) || smallReads.some((s) => s.failure === 'stale')
  const retryFailed = () => {
    if (error) void refetch()
    for (const { read, failure } of smallReads) if (failure) void read.refetch()
  }

  // Compute the set of grades present in the current data for the legend
  const existingGrades = useMemo(() => {
    if (!graphData) return undefined
    const grades = new Set<number>()
    for (const node of graphData.nodes) {
      if (node.grade != null) grades.add(node.grade)
    }
    return grades.size > 0 ? grades : undefined
  }, [graphData])

  const [filterOpen, setFilterOpen] = useState(false)
  const filterButtonRef = useRef<HTMLButtonElement>(null)

  // selectedNodeId drives the camper detail panel (#35)

  // Derive the bunk roster for the selected camper so CamperDetailsPanel can
  // compute accurate unsatisfied-requests alerts (Issue #1061). Filter all
  // graph nodes to those sharing the selected camper's bunk_cm_id.
  const bunkCampers = useMemo(() => {
    if (!graphData || selectedNodeId == null) return undefined
    const selectedNode = graphData.nodes.find((n) => n.id === selectedNodeId)
    if (!selectedNode?.bunk_cm_id) return undefined
    return graphData.nodes
      .filter((n) => n.bunk_cm_id === selectedNode.bunk_cm_id)
      .map((n) => ({ cmId: n.id, grade: n.grade }))
  }, [graphData, selectedNodeId])
  // The all-gender groups are sessions of their own: the panel opens for the one this camper is in.
  const selectedSessionCmId =
    [...(graphData?.nodes ?? []), ...(graphData?.cross_scope_nodes ?? [])].find(
      (n) => n.id === Number(selectedNodeId)
    )?.session_cm_id ?? dataSessionCmIds[0]

  // Handle escape key for expanded mode.
  //
  // CORRECT AS-IS, no overlay token (kindred#2237). This is a CONTAINER: the
  // expanded graph is the bottom of its own stack and never sits on top of
  // another Escape-handling surface. The two overlays it hosts --
  // `GraphFilterPopover` and `CamperDetailsPanel` -- both went through
  // `useOverlayEscape` in kindred#2237, and that hook stops propagation in the
  // document CAPTURE phase while topmost, which lands before this `window`
  // bubble listener ever runs. So the pairing that used to double-close (open
  // the filter inside the expanded graph, press Escape, watch the graph
  // collapse out from under it) is already fixed from the child's side. Giving
  // this a token would add a lifetime to get wrong for no behaviour gained.
  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isExpanded) {
        setIsExpanded(false)
      }
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [isExpanded])

  // Initialize Cytoscape
  useEffect(() => {
    // Clean up any existing instances before creating new ones
    cleanupPoppers(poppersRef)

    // Always use main container for initial render - isExpanded switching handled by separate effect
    const targetContainer = containerRef.current
    if (!targetContainer || !graphData) return

    // Don't wait for bunksData here: the cabin boxes it names draw no text of their own, and the coloured labels
    // are drawn by the bubble effect below once it arrives. Waiting would rebuild the graph and run the layout again.

    // Destroy existing instance when switching views
    if (cyRef.current) {
      if (layoutRef.current && typeof layoutRef.current.stop === 'function') {
        layoutRef.current.stop()
      }
      cyRef.current.destroy()
      cyRef.current = null
      // Re-arm the first-run guard so the expand/fit RAF chain doesn't race
      // the new instance's worker layout+fit on the next rebuild.
      hasMountedExpandRef.current = false
    }

    const cy = cytoscape({
      container: targetContainer,
      layout: { name: 'preset' }, // Prevent default grid layout
      style: getCytoscapeStyles(),
      panningEnabled: true,
      userPanningEnabled: true,
      zoomingEnabled: true,
      userZoomingEnabled: true,
      boxSelectionEnabled: false,
      minZoom: 0.1,
      maxZoom: 10,
    })

    cyRef.current = cy

    // Create graph elements using extracted utility. When the user has
    // toggled "Show cross-scope edges", the API returns the boundary edges
    // and their out-of-scope endpoint nodes as separate lists — thread both
    // through so the renderer can ghost them (edge[?cross_scope] for edges,
    // node[?cross_scope] for nodes), and the ghost campers stay clickable
    // so users can open the detail panel for potential connections.
    const { parentNodes, nodes, edges } = createGraphElements(
      graphData.nodes,
      graphData.edges,
      bunksData,
      SHOW_EDGES,
      graphData.cross_scope_edges,
      graphData.cross_scope_nodes
    )

    // Single-shot batched add. The previous RAF-chunked staging approach added
    // ~500-800ms of pre-layout overhead (one RAF per 20-50 elements × N batches)
    // and forced cytoscape to re-run style application on every cy.add() call.
    // cy.batch() suppresses notifications/restyle until the end so a bulk add
    // is dramatically faster than incremental adds.
    const addAllElements = async () => {
      cy.batch(() => {
        // Order matters: parent compound nodes before children, edges last.
        cy.add(parentNodes)
        cy.add(nodes as cytoscape.ElementDefinition[])
        updateEdgeVisibility(cy, SHOW_EDGES)
        cy.add(edges)
      })
      // Yield once so React can paint a "Computing layout..." state before
      // the worker blocks the worker thread.
      await new Promise<void>((r) => requestAnimationFrame(() => r()))
    }

    const runLayout = () => {
      if (!cyRef.current) return
      const cy = cyRef.current

      // Post-layout completion handler.
      // Bubbles need a tick for the bubblesets DOM to settle so they're scheduled
      // on a microtask rather than a 500ms timer; node-label adjustment runs
      // synchronously alongside the cy.fit() call (see worker handler) so labels
      // don't visibly shift after the initial paint.
      const onLayoutComplete = () => {
        setIsComputingLayout(false)
        if ((showBubbles || showUnits) && bunksData) {
          // RAF lets cy emit its final pan/zoom events before bubbles snapshot
          // node positions, avoiding a stale draw.
          requestAnimationFrame(() => {
            if (cy.destroyed()) return
            try {
              clearBubbles(bubbleRefs)
              drawBunkBubbles(cy, bunksData, bubbleRefs, undefined, showUnits, showBubbles)
            } catch (error) {
              console.error('Error drawing bubbles:', error)
            }
          })
        }
      }

      // Prepare data for worker
      const workerInput = prepareWorkerInput(parentNodes, nodes, edges)

      // Try to use WebWorker for layout computation
      try {
        setIsComputingLayout(true)

        // Create worker if not exists
        layoutWorkerRef.current ??= new Worker(
          new URL('../workers/layoutWorker.ts', import.meta.url),
          { type: 'module' }
        )

        const worker = layoutWorkerRef.current

        // Issue a new instance token for this layout job.
        // The worker echoes it back; if cy has been replaced before the
        // message arrives, the stale token prevents cy.batch() from running
        // against a destroyed instance (avoiding the endBatch → null.notify crash).
        layoutTokenRef.current = makeLayoutToken()
        // Capture our token in closure so we react only to OUR reply. The
        // worker is shared/long-lived across effect runs and fires every
        // response to ALL attached listeners; without this, an older listener
        // would inspect a newer listener's response (or vice versa), see the
        // wrong token, and detach itself — leaving no handler when the right
        // response finally arrives, which is what was stranding the spinner.
        const myToken = layoutTokenRef.current

        // Handle worker response
        const handleMessage = (event: MessageEvent<LayoutWorkerOutput & { token?: number }>) => {
          const { type, positions, error } = event.data
          const messageToken = event.data.token

          // Not our reply — another listener will handle it. Do NOT detach.
          if (messageToken !== myToken) return

          // It's our reply — detach now whatever happens next.
          worker.removeEventListener('message', handleMessage)

          // Our reply, but a newer layout job was issued before we came back.
          // Don't overwrite the newer state; the newer handler will clear the
          // spinner.
          if (isStaleLayoutMessage(myToken, layoutTokenRef.current)) {
            return
          }
          if (cy.destroyed()) {
            // Spinner safety net: cy was torn down between postMessage and reply
            // (StrictMode double-invoke or rapid effect re-runs). Clear the overlay
            // so the user isn't stuck on "Computing layout..." forever.
            setIsComputingLayout(false)
            return
          }

          if (type === 'positions' && positions) {
            // Apply positions to visible graph
            cy.batch(() => {
              Object.entries(positions).forEach(([nodeId, pos]) => {
                const node = cy.getElementById(nodeId)
                if (node.length > 0) {
                  node.position(pos)
                }
              })
            })
            // Resize before fitting so we measure against the actual container size —
            // without this, the initial fit can be calculated against a partially-laid-out
            // container, causing a slight off-center on first render that "snaps" when
            // the resize effect later fires (e.g. on first checkbox toggle).
            cy.resize()
            cy.fit(undefined, 50)
            // Adjust node-label positions synchronously after fit. Wrapped in a
            // batch so per-node text-margin-y mutations don't each trigger an
            // individual style recompute.
            cy.batch(() => {
              adjustLabelPositions(cy)
            })
            setupGraphEventHandlers(cy, {
              onNodeSelect: (nodeId) => setSelectedNodeId(nodeId),
              onClearSelection: () => setSelectedNodeId(null),
            })
            onLayoutComplete()
          } else if (type === 'error') {
            console.error('[SocialNetworkGraph] Worker error:', error)
            runFallbackLayout()
          }
        }

        worker.addEventListener('message', handleMessage)
        // Stash the listener so the effect cleanup can detach it if the
        // component unmounts (or the effect re-runs) before our reply arrives.
        // Otherwise the shared worker keeps a closure ref to a dead cy.
        pendingWorkerListener = handleMessage
        worker.postMessage({ ...workerInput, token: layoutTokenRef.current })
      } catch (error) {
        console.warn('[SocialNetworkGraph] WebWorker failed, using main thread:', error)
        runFallbackLayout()
      }

      // Fallback layout on main thread (if worker fails). Uses the same
      // single-source-of-truth options as the worker path so layouts match.
      function runFallbackLayout() {
        const hasCompound = parentNodes.length > 0
        const layoutOpts = getFcoseOptions({ hasCompoundNodes: hasCompound })
        const layout = cy.layout(layoutOpts)
        layoutRef.current = layout
        layout.on('layoutstop', () => {
          setupGraphEventHandlers(cy, {
            onNodeSelect: (nodeId) => setSelectedNodeId(nodeId),
            onClearSelection: () => setSelectedNodeId(null),
          })
          onLayoutComplete()
        })
        layout.run()
      }
    } // End of runLayout function

    // Cancellation guard: prevent stale async work from applying to a newer graph
    // instance after this effect is cleaned up (e.g., deps change mid-build).
    let cancelled = false
    // Tracks the worker message listener for THIS effect's pending layout job.
    // Detached on cleanup so the long-lived shared worker doesn't keep a
    // closure reference to a destroyed cy.
    let pendingWorkerListener:
      ((event: MessageEvent<LayoutWorkerOutput & { token?: number }>) => void) | null = null

    void addAllElements().then(() => {
      if (cancelled || !cyRef.current || cyRef.current !== cy || cy.destroyed()) return
      runLayout()
    })

    return () => {
      cancelled = true
      if (pendingWorkerListener && layoutWorkerRef.current) {
        layoutWorkerRef.current.removeEventListener('message', pendingWorkerListener)
        pendingWorkerListener = null
      }
      // Tear down the worker between layout jobs so each rebuild starts with
      // fresh fcose state. The worker module persists otherwise, and on this
      // codebase that has historically caused the second layout to crash
      // ("Cannot read properties of undefined") in fcose internals.
      layoutWorkerRef.current?.terminate()
      layoutWorkerRef.current = null
      cleanupCytoscape(cyRef, layoutRef, bubblesetsRef, poppersRef)
    }
    // showBubbles intentionally excluded: toggling bubbles is handled by the
    // resize/bubble effect below, avoiding a full graph rebuild + worker restart.
    // The closure reads showBubbles at effect-creation time to restore bubbles
    // after graph rebuilds triggered by other deps.
    //
    // bunksData intentionally excluded: only the coloured cabin labels need it, and the bubble effect below draws
    // them when it arrives. Including it would rebuild the graph and run the layout again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graphData, bubbleRefs])

  // Resize+fit the graph whenever the user toggles fullscreen. The init
  // effect's worker handler already does the initial resize+fit on first
  // load, so we skip the very first run of THIS effect (which fires on
  // mount alongside the init effect) — but every subsequent isExpanded
  // change runs a fresh resize+fit chained across three animation frames
  // so React's commit, the browser's CSS layout pass, and the paint all
  // settle before cytoscape reads the new container dimensions. Without
  // the multi-frame chain, toggling fullscreen immediately after initial
  // load could measure the still-transitioning container and leave the
  // graph laid out for the pre-fullscreen size (small, upper-left).
  useEffect(() => {
    if (!hasMountedExpandRef.current) {
      hasMountedExpandRef.current = true
      return
    }

    let cancelled = false
    const fitNow = () => {
      if (cancelled) return
      const cy = cyRef.current
      if (!cy || cy.destroyed()) return
      cy.resize()
      cy.fit(undefined, 50)
    }
    const rafIds: number[] = []
    rafIds.push(
      requestAnimationFrame(() => {
        rafIds.push(
          requestAnimationFrame(() => {
            rafIds.push(requestAnimationFrame(fitNow))
          })
        )
      })
    )

    return () => {
      cancelled = true
      rafIds.forEach(cancelAnimationFrame)
    }
  }, [isExpanded])

  // Separately, observe the container for non-toggle reflows (window
  // resize, sidebar open/close, devtools panel) so the graph stays fitted
  // even when isExpanded hasn't changed. Reads cyRef inline so a graph
  // rebuild swap doesn't leave a stale closure.
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    let rafId = 0
    let isInitialObservation = true
    const observer = new ResizeObserver(() => {
      if (isInitialObservation) {
        // Drop the initial observation (it fires synchronously when we
        // attach with the current size — that's not a "change").
        isInitialObservation = false
        return
      }
      cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() => {
        const cy = cyRef.current
        if (!cy || cy.destroyed()) return
        cy.resize()
        cy.fit(undefined, 50)
      })
    })
    observer.observe(container)
    return () => {
      cancelAnimationFrame(rafId)
      observer.disconnect()
    }
  }, [])

  // Bubble draw/clear when toggling Bunks/Units checkboxes OR when bunksData
  // first arrives. The init effect's onLayoutComplete only draws bubbles if
  // bunksData was already present at layout time; when bunksData arrives
  // after layout (the common case now that the init effect no longer waits
  // on it), this effect is the authority for drawing the initial bubbles.
  // drawBunkBubbles is idempotent (clearBubbles runs first), so even if init
  // already drew, the worst case is one redraw 200ms later — preferable to
  // the previous regression where bubbles silently never appeared until a
  // checkbox toggle.
  useEffect(() => {
    const cy = cyRef.current
    if (!cy || cy.destroyed() || !bunksData) return

    const timeoutId = setTimeout(() => {
      if (!cy.destroyed()) {
        clearBubbles(bubbleRefs)
        if (showBubbles || showUnits) {
          drawBunkBubbles(cy, bunksData, bubbleRefs, undefined, showUnits, showBubbles)
        }
      }
    }, 200)

    return () => clearTimeout(timeoutId)
  }, [showBubbles, showUnits, bunksData, bubbleRefs])

  const handleZoomIn = () => {
    cyRef.current?.zoom(cyRef.current.zoom() * ZOOM_SETTINGS.inMultiplier)
  }

  const handleZoomOut = () => {
    cyRef.current?.zoom(cyRef.current.zoom() * ZOOM_SETTINGS.outMultiplier)
  }

  const handleFit = () => {
    // Match the 50px padding the auto-fit (initial load + fullscreen
    // toggle) uses. Calling cy.fit() with no padding lets nodes hug the
    // container edges, where labels and bubbles get clipped under the
    // header divider, and the legend / controls overlap the corners of
    // the graph area.
    cyRef.current?.fit(undefined, 50)
  }

  const handleDownload = async (mode: 'fit' | 'viewport') => {
    const cy = cyRef.current
    const container = containerRef.current
    if (!cy || cy.destroyed() || !container) return
    const { exportSessionGraphPng } = await import('./graph/graphPngExport')
    const blob = await exportSessionGraphPng(cy, container, mode)
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `social_network_session_${sessionCmId}.png`
    link.click()
    URL.revokeObjectURL(url)
  }

  const handleExpandToggle = () => {
    setIsExpanded(!isExpanded)
  }

  return (
    <>
      {/* Backdrop - only shown when expanded */}
      {isExpanded && (
        // Decorative full-viewport dismiss backdrop for the expanded view;
        // `aria-hidden` marks it non-perceivable rather than bolting on a
        // fake interactive role. The keyboard equivalent is the Escape
        // listener above (handleEscape), not an onKeyDown on this element.
        <div
          className="fixed inset-0 z-40 bg-black/50"
          onClick={handleExpandToggle}
          aria-hidden="true"
        />
      )}

      {/* Main container - card style when normal, fixed fullscreen when expanded */}
      <div
        className={clsx(
          'flex flex-col overflow-hidden',
          isExpanded
            ? 'bg-card border-border shadow-lodge-xl fixed inset-4 z-50 rounded-2xl border'
            : // Its toolbar (z-30) stays inside the card, or it covers the page's tabs as the page scrolls.
              'card-lodge isolate'
        )}
      >
        <ToolbarRow variant="graphHead">
          <ToolbarText variant="graphTitle">
            <Network className="text-primary h-5 w-5 shrink-0" />
            <span className="truncate">
              Social Network Graph{isExpanded ? ' - Expanded View' : ''}
            </span>
          </ToolbarText>

          {/* Right control cluster: gender + display + canvas controls */}
          <div className="flex flex-1 items-center justify-end gap-2">
            {(agAvailable || genderActive || allBunksWithGender.length > 0) && (
              <GenderTabBar
                gender={gender}
                agAvailable={agAvailable}
                onSelect={(scope) => {
                  setDropped(new Set())
                  setGender(scope)
                }}
              />
            )}

            <GraphDisplayMenu
              showBubbles={showBubbles}
              onToggleBubbles={setShowBubbles}
              showUnits={showUnits}
              onToggleUnits={setShowUnits}
              crossScope={filter.edgeMode === 'cross-scope'}
              onToggleCrossScope={(next) => setEdgeMode(next ? 'cross-scope' : 'strict')}
            />

            <GraphControls
              showHelp={showHelp}
              onToggleHelp={() => setShowHelp(!showHelp)}
              isExpanded={isExpanded}
              onToggleExpand={handleExpandToggle}
              onZoomIn={handleZoomIn}
              onZoomOut={handleZoomOut}
              onFit={handleFit}
              onDownload={handleDownload}
              filterButton={
                <div className="relative">
                  <GraphFilterButton
                    ref={filterButtonRef}
                    count={resolved.bunks.length + resolved.units.length}
                    open={filterOpen}
                    onToggle={() => setFilterOpen((v) => !v)}
                    label="Cabins"
                  />
                  <GraphFilterPopover
                    open={filterOpen}
                    onClose={() => setFilterOpen(false)}
                    triggerRef={filterButtonRef}
                    selectedUnits={genderActive ? [] : filter.units}
                    selectedBunks={resolved.bunks}
                    allBunks={popoverBunks}
                    disableUnitSelect={genderActive}
                    onAddUnit={addUnit}
                    onRemoveUnit={removeUnit}
                    onAddBunk={(b) => handleDropOrAddBunk(b.toLowerCase(), false)}
                    onRemoveBunk={(b) => handleDropOrAddBunk(b.toLowerCase(), true)}
                    onClear={() => {
                      setDropped(new Set())
                      clearFilter()
                    }}
                  />
                </div>
              }
            />
          </div>
        </ToolbarRow>

        {(unreadWords.length > 0 || staleRead) && (
          <FailedLine onRetry={retryFailed} className="px-4 py-2">
            {[...unreadWords, ...(staleRead ? [STALE_WORDS] : [])].join(' ')}
          </FailedLine>
        )}
        {/* Only the drawing gives way to a loading, failed or empty note. The row above holds the All / Boys / Girls /
            AG switch, which is the way back from a choice with nothing to draw. */}
        <QueryGuard
          isLoading={isLoading || fallbackPending}
          error={shownGraph ? null : error}
          data={shownGraph}
          label="social network"
          onRetry={() => void refetch()}
          emptyMessage={graphData?.warnings?.[0] ?? 'No social network data available'}
          frame={false}
        >
          {() => (
            <>
              {banner && (
                <div className="border-border flex items-center gap-2 border-b bg-amber-50 px-4 py-2 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
                  <span aria-hidden>⚠</span>
                  {banner}
                </div>
              )}

              {/* Graph container - ALWAYS in same tree position */}
              {/* Mobile-responsive: min-h-[50vh] on mobile, h-[600px] on desktop */}
              <div
                className={clsx(
                  'relative',
                  isExpanded
                    ? 'flex min-h-0 flex-1 flex-col'
                    : 'h-[50vh] min-h-[50vh] sm:h-[60vh] lg:h-[600px]'
                )}
              >
                <div
                  ref={containerRef}
                  className={clsx(
                    'overflow-hidden',
                    isExpanded ? 'w-full flex-1' : 'h-full w-full'
                  )}
                />

                {/* Layout Computing Overlay */}
                {isComputingLayout && <LoadingBlock cover>Computing layout...</LoadingBlock>}

                <GraphFilterStatus
                  unitCount={resolved.units.length}
                  bunkCount={resolved.bunks.length}
                  onClick={() => setFilterOpen(true)}
                />

                <GraphLegend {...(existingGrades ? { existingGrades } : {})} />
              </div>
            </>
          )}
        </QueryGuard>

        {showHelp && <GraphHelp />}
      </div>

      {/* Camper detail panel — opens when a node is tapped (#35). */}
      {shownGraph && selectedNodeId != null && (
        <CamperDetailsPanel
          camperId={selectedNodeId.toString()}
          onClose={() => setSelectedNodeId(null)}
          {...(selectedSessionCmId !== undefined && { openedFromSessionCmId: selectedSessionCmId })}
          {...(bunkCampers != null && { bunkCampers })}
        />
      )}
    </>
  )
}
