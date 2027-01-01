/**
 * PromptEditorTab - Edit AI prompts directly in the browser
 *
 * A full-featured prompt editor with CodeMirror for syntax highlighting,
 * unsaved changes detection, and save functionality.
 */

import { formatDateLook } from '../../kit/dateFormats'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, Check, Clock, Save } from 'lucide-react'
import { EditorView, basicSetup } from 'codemirror'
import type { ViewUpdate } from '@codemirror/view'
import { EditorState } from '@codemirror/state'
import { markdown } from '@codemirror/lang-markdown'
import { oneDark } from '@codemirror/theme-one-dark'
import { usePromptsList, usePrompt, useUpdatePrompt } from '../../hooks/useParseAnalysis'
import { useTheme } from '../../hooks/useTheme'
import { Chip } from '../../kit/Chip'
import { Keycap } from '../../kit/Keycap'
import { LoadError, FailedLine } from '../../kit/QueryGuard'
import { LoadingBlock, Spinner } from '../../kit/States'
import { Picker } from '../../kit/Picker'
import { Toolbar, ToolbarLabel } from '../../kit/Toolbar'
import { Card } from '../../kit/CardSurface'
import { askConfirm } from '../../kit/confirm'
import { hasOpenDialog } from '../../kit/modalStack'
import { KIT_BTN } from '../../kit/tokens'

/**
 * Format a prompt name for display
 * e.g. "parse_bunk_with" -> "Parse Bunk With"
 */
function formatPromptName(name: string): string {
  return name
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

/**
 * Format a date string for display
 */
function formatDate(dateStr: string | null): string {
  if (!dateStr) return 'Unknown'
  try {
    return formatDateLook(new Date(dateStr), 'usMonthDayYearTime')
  } catch {
    return 'Unknown'
  }
}

// Light theme for CodeMirror
const lightTheme = EditorView.theme({
  '&': {
    backgroundColor: '#faf8f5',
    color: '#2d3a2e',
  },
  '.cm-content': {
    caretColor: '#006d4a',
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: '#006d4a',
  },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: '#d4e8dc',
  },
  '.cm-gutters': {
    backgroundColor: '#f0ece6',
    color: '#8a8378',
    border: 'none',
  },
  '.cm-activeLineGutter': {
    backgroundColor: '#e8e4dc',
  },
  '.cm-activeLine': {
    backgroundColor: '#f5f2ed',
  },
})

export function PromptEditorTab() {
  const { resolvedTheme } = useTheme()
  const isDark = resolvedTheme === 'dark'
  const editorRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)

  // State - user-selected prompt (null means use first from list)
  const [userSelectedPrompt, setUserSelectedPrompt] = useState<string | null>(null)
  const [editorContent, setEditorContent] = useState<string>('')
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false)
  const [saveSuccess, setSaveSuccess] = useState(false)
  const [lastLoadedPromptName, setLastLoadedPromptName] = useState<string | null>(null)

  // Queries and mutations
  const {
    data: promptsData,
    isLoading: isLoadingList,
    error: listError,
    isLoadingError: listFailed,
    refetch: refetchList,
  } = usePromptsList()

  // Derive the effective selected prompt (user selection or first from list)
  const selectedPrompt = useMemo(() => {
    if (userSelectedPrompt) return userSelectedPrompt
    return promptsData?.prompts[0]?.name ?? null
  }, [userSelectedPrompt, promptsData])

  const {
    data: promptContent,
    isLoading: isLoadingContent,
    error: contentError,
    isLoadingError: contentFailed,
    refetch: refetchContent,
  } = usePrompt(selectedPrompt)
  const updatePromptMutation = useUpdatePrompt()

  // Nothing to edit because a read failed. A later refresh that fails keeps the text on screen, under one line.
  const loadError = (listFailed ? listError : null) ?? (contentFailed ? contentError : null)
  const retryLoad = () => {
    if (listError) void refetchList()
    if (contentError) void refetchContent()
  }

  // Update editor content when prompt loads
  useEffect(() => {
    if (promptContent?.content && selectedPrompt !== lastLoadedPromptName) {
      setEditorContent(promptContent.content)
      setHasUnsavedChanges(false)
      setLastLoadedPromptName(selectedPrompt)
    }
  }, [promptContent, selectedPrompt, lastLoadedPromptName])

  // Sync editorContent state to existing CodeMirror editor
  // This handles the case where editorContent changes externally (prompt switch)
  // without causing double-render on user typing (content already matches)
  useEffect(() => {
    if (viewRef.current) {
      const currentDoc = viewRef.current.state.doc.toString()
      // Only dispatch if content actually differs (avoids loop from user typing)
      if (editorContent !== currentDoc) {
        viewRef.current.dispatch({
          changes: {
            from: 0,
            to: viewRef.current.state.doc.length,
            insert: editorContent,
          },
        })
      }
    }
  }, [editorContent])

  // Setup CodeMirror
  useEffect(() => {
    if (!editorRef.current) return

    // Destroy existing editor
    if (viewRef.current) {
      viewRef.current.destroy()
    }

    const state = EditorState.create({
      doc: editorContent,
      extensions: [
        basicSetup,
        markdown(),
        isDark ? oneDark : lightTheme,
        EditorView.updateListener.of((update: ViewUpdate) => {
          if (update.docChanged) {
            const newContent = update.state.doc.toString()
            setEditorContent(newContent)
            // Check if content differs from original
            if (promptContent?.content) {
              setHasUnsavedChanges(newContent !== promptContent.content)
            }
          }
        }),
        EditorView.theme({
          '&': {
            height: '100%',
            fontSize: '14px',
          },
          '.cm-scroller': {
            overflow: 'auto',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
          },
        }),
      ],
    })

    viewRef.current = new EditorView({
      state,
      parent: editorRef.current,
    })

    return () => {
      viewRef.current?.destroy()
    }
    // editorContent intentionally excluded - we sync it via dispatch in the
    // useEffect above to avoid recreating the editor on every keystroke
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDark, promptContent?.content])

  // Handle save
  const handleSave = useCallback(async () => {
    if (!selectedPrompt || !hasUnsavedChanges) return

    try {
      await updatePromptMutation.mutateAsync({
        name: selectedPrompt,
        content: editorContent,
      })
      // What was typed while it saved is still unsaved.
      if (viewRef.current?.state.doc.toString() === editorContent) setHasUnsavedChanges(false)
      setSaveSuccess(true)
      setTimeout(() => setSaveSuccess(false), 3000)
    } catch (error) {
      console.error('Failed to save prompt:', error)
    }
  }, [selectedPrompt, hasUnsavedChanges, editorContent, updatePromptMutation])

  const handlePickPrompt = async (name: string) => {
    if (name === selectedPrompt) return
    if (
      hasUnsavedChanges &&
      !(await askConfirm({
        title: 'Switch prompts?',
        message: 'You have unsaved changes. Switching drops them.',
        confirmLabel: 'Switch Prompt',
      }))
    ) {
      return
    }
    // The old prompt's edits go here, not when the new text arrives: if that read fails, Save would
    // write them over the new prompt.
    setHasUnsavedChanges(false)
    // Reset the loaded prompt name so content will load for the new prompt
    setLastLoadedPromptName(null)
    setUserSelectedPrompt(name)
  }

  // Keyboard shortcut for save
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault()
        // Not while it asks whether to drop these edits.
        if (!hasOpenDialog()) void handleSave()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [handleSave])

  // Warn about unsaved changes on navigation
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (hasUnsavedChanges) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [hasUnsavedChanges])

  // Selected prompt metadata
  const selectedPromptMeta = useMemo(() => {
    return promptsData?.prompts.find((p) => p.name === selectedPrompt)
  }, [promptsData, selectedPrompt])

  const isLoading = isLoadingList || isLoadingContent

  return (
    <div className="space-y-4">
      {/* One row: the prompt, its file and when it changed; then what is unsaved, and Save */}
      <Toolbar
        left={
          <>
            <ToolbarLabel text="Prompt" variant="field">
              <Picker
                label="Prompt"
                value={selectedPrompt ?? ''}
                options={(promptsData?.prompts ?? []).map((prompt) => ({
                  value: prompt.name,
                  label: formatPromptName(prompt.name),
                }))}
                placeholder="Select a prompt..."
                disabled={isLoadingList}
                onChange={(name) => void handlePickPrompt(name)}
              />
            </ToolbarLabel>
            {selectedPromptMeta && (
              <>
                <Chip shape="pill" tone="stone">
                  {selectedPromptMeta.filename}
                </Chip>
                <span className="text-muted-foreground flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5" />
                  {formatDate(promptContent?.modified_at ?? selectedPromptMeta.modified_at)}
                </span>
              </>
            )}
          </>
        }
        right={
          <>
            {hasUnsavedChanges && (
              <span className="flex items-center gap-1.5 text-sm font-medium text-amber-600 dark:text-amber-400">
                <AlertCircle className="h-3.5 w-3.5" />
                Unsaved changes
              </span>
            )}
            {/* Save button */}
            <button
              onClick={handleSave}
              disabled={!hasUnsavedChanges || updatePromptMutation.isPending}
              className={KIT_BTN}
            >
              {updatePromptMutation.isPending ? (
                <>
                  <Spinner size="4" />
                  Saving...
                </>
              ) : saveSuccess ? (
                <>
                  <Check className="h-4 w-4" />
                  Saved!
                </>
              ) : (
                <>
                  <Save className="h-4 w-4" />
                  Save
                </>
              )}
            </button>
          </>
        }
      />

      {/* Editor container */}
      {!loadError && (listError ?? contentError) && <FailedLine onRetry={retryLoad} />}
      {loadError ? (
        <LoadError label="prompt" error={loadError} onRetry={retryLoad} />
      ) : (
        <Card surface="kit" className="overflow-hidden">
          {/* CodeMirror editor */}
          <div className="relative" style={{ height: '500px' }}>
            {isLoading ? (
              <LoadingBlock cover>Loading prompt...</LoadingBlock>
            ) : (
              <div ref={editorRef} className="h-full overflow-hidden" />
            )}
          </div>
        </Card>
      )}

      {/* Save error display */}
      {updatePromptMutation.isError && (
        <Card tint="rose" pad="4">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 flex-shrink-0 text-rose-600" />
            <div>
              <p className="font-semibold text-rose-800 dark:text-rose-300">Save Failed</p>
              <p className="mt-1 text-sm text-rose-700 dark:text-rose-400">
                {updatePromptMutation.error instanceof Error
                  ? updatePromptMutation.error.message
                  : 'An unknown error occurred'}
              </p>
            </div>
          </div>
        </Card>
      )}

      {/* Keyboard shortcut hint */}
      <p className="text-muted-foreground text-center text-xs">
        Press <Keycap variant="inline">Ctrl+S</Keycap> or <Keycap variant="inline">Cmd+S</Keycap> to
        save
      </p>
    </div>
  )
}
