/**
 * The app's only switch: a `role="switch"` button, forest/stone track, white knob. PROVISIONAL (kit
 * capture 09a): moved unchanged from admin `ConfigInputs.ToggleSwitch`. It keeps no `type` attribute, as before.
 */
export function Toggle({
  checked,
  onToggle,
  disabled = false,
}: {
  readonly checked: boolean
  readonly onToggle: () => void
  readonly disabled?: boolean
}) {
  return (
    <button
      onClick={() => !disabled && onToggle()}
      disabled={disabled}
      className={`focus:ring-forest-500 dark:focus:ring-offset-card relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:ring-2 focus:ring-offset-2 focus:outline-none ${
        checked ? 'bg-forest-600 dark:bg-forest-500' : 'bg-stone-300 dark:bg-stone-600'
      } ${disabled ? 'cursor-not-allowed opacity-50' : ''}`}
      role="switch"
      aria-checked={checked}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform ${
          checked ? 'translate-x-6' : 'translate-x-1'
        }`}
      />
    </button>
  )
}
