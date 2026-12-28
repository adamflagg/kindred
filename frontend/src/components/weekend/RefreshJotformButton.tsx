/**
 * `Refresh Jotform` — the adult weekend's twin of `RefreshHousingButton`, in
 * the header slot family weekends give that one (kindred#3666): a short
 * dialog, a running state in place, then a toast. The run is
 * `useJotformPull`'s, the same one Weekend › Setup › Jotform's Pull now uses.
 *
 * ⚠️ The pull covers EVERY enabled adult-weekend form of the season, so no
 * words here may promise one weekend. No progress bar, unlike housing: the
 * pull takes seconds, about one status poll, so a bar would only ever jump.
 */
import { RefreshCw } from 'lucide-react'
import { useState } from 'react'

import { useYear } from '../../hooks/useCurrentYear'
import { useJotformPull } from '../../hooks/useJotformAdmin'
import { BUTTON_LOOK } from '../../kit/buttonLooks'
import { KIT_BTN, KIT_BTN2 } from '../../kit/tokens'
import { Modal } from '../../kit/Modal'
import { Spinner } from '../../kit/States'
import toast from '../../kit/toast'

export function RefreshJotformButton() {
  const [isModalOpen, setIsModalOpen] = useState(false)
  // The season on screen: after the October rollover the adult weekends are
  // the prior one, and the pull must read that season's forms.
  const year = useYear()
  const { pull, isPulling } = useJotformPull(year, {
    onFinish: (outcome, season) => {
      if (outcome === 'failed') {
        toast.error('Jotform refresh failed. Some submissions may be missing.')
        return
      }
      toast.success(`Jotform refreshed for every adult weekend in ${String(season ?? year)}`)
    },
  })

  if (isPulling) {
    return (
      <div className="text-muted-foreground flex flex-col gap-1 px-4 py-2 text-xs">
        <span className="flex items-center gap-2 whitespace-nowrap">
          <Spinner size="3" className="flex-shrink-0" />
          Refreshing Jotform…
        </span>
      </div>
    )
  }

  return (
    <>
      <button
        onClick={() => setIsModalOpen(true)}
        // The season bar's captured button: question 287 picked the headers' look, not the bar's (#3596).
        className={BUTTON_LOOK.lodgePrimaryNav}
        title="Pull the latest adult weekend submissions from Jotform"
      >
        <RefreshCw className="h-4 w-4 flex-shrink-0" />
        <span className="nav-text-short">Refresh</span>
        <span className="nav-text-full">Refresh Jotform</span>
      </button>

      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title="Refresh Jotform submissions"
        size="sm"
        footer={
          <div className="flex justify-end gap-2 pt-4">
            <button onClick={() => setIsModalOpen(false)} className={KIT_BTN2}>
              Not now
            </button>
            <button
              onClick={() => {
                setIsModalOpen(false)
                void pull()
              }}
              className={KIT_BTN}
            >
              Start refresh
            </button>
          </div>
        }
      >
        <div className="text-foreground space-y-3 text-sm">
          <p>
            {`This pulls the latest submissions for every adult weekend in ${String(year)}, not only the one on screen.`}
          </p>
          <p className="text-muted-foreground">
            It usually takes a few seconds. You can keep working — when it is done the page will
            refresh itself.
          </p>
        </div>
      </Modal>
    </>
  )
}
