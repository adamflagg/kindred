/** What the server could not read for Check Bunking. It answers without it, so the window and the PDF say what is missing. */
export interface CheckUnread {
  last_year_unread?: boolean
  impossible_unread?: boolean
}

/** One line for each, or none when everything was read. */
export function checkUnreadLines({ last_year_unread, impossible_unread }: CheckUnread): string[] {
  return [
    ...(last_year_unread
      ? ["Couldn't load last year's cabins, so nobody is checked for moving down a cabin level."]
      : []),
    ...(impossible_unread
      ? ["Couldn't check which requests are impossible, so they count as unmet."]
      : []),
  ]
}
