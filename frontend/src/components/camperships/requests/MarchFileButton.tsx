import { Download } from 'lucide-react'

import { MenuRow } from '../../../kit/MenuRow'
import { MARCH_FILE_HINT } from './marchFile'
import type { MarchFile } from './useMarchFile'

/**
 * The March File's item in Download CSV's menu (`csvMenu`; variant A), on Requests › Needs an offer with
 * the Round 1 chip lit, for casework on a live read (the page decides). Its hint is the one line of
 * words the file needs; its result says itself in the toolbar's status slot (requestsStatus).
 */
export function MarchFileItem({ march }: { march: MarchFile }) {
  return (
    <MenuRow
      button
      icon={Download}
      label={march.busy ? 'Making the File…' : 'Download the March File, for CampMinder'}
      detail={MARCH_FILE_HINT}
      disabled={march.busy}
      onClick={march.download}
    />
  )
}
