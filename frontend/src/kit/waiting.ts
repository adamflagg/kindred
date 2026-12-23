/** Whether the enrolled numbers in view are still rising, because the office has sign-ups to approve. */
import { createContext, useContext } from 'react'

export const waitingContext = createContext(false)

/** True inside a `WaitingScope` that is on: draw a change in enrolment grey, neither good news nor bad yet. */
export const useWaiting = () => useContext(waitingContext)
