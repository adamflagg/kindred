/** Forecast's week menu (`SnapshotDateSelector`), as a page test uses it. */
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

export const weekMenu = () => screen.findByRole('button', { name: /^Forecast week/ })

/** What the closed menu reads. */
export const pickedWeek = async () => (await weekMenu()).textContent

/** Opens the menu and picks `label`. An opening's week is listed twice, among the weeks and the key dates. */
export async function pickWeek(label: string) {
  await userEvent.click(await weekMenu())
  const [option] = await screen.findAllByRole('option', {
    name: (name) => name.replace('✓', '') === label,
  })
  if (!option) throw new Error(`No ${label} in the week menu`)
  await userEvent.click(option)
  await waitFor(() => {
    if (screen.queryByRole('listbox')) throw new Error('The week menu is still open')
  })
}
