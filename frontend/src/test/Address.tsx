import { useLocation } from 'react-router'

/** What stands behind the ? in the address, for a test to read. */
export const Address = () => <output data-testid="address">{useLocation().search}</output>
