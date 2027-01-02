/**
 * A whole line staff press, where a button would be one of many: an answer with its key, a line of a small list, a
 * heading that folds what is under it. Placement (grid, gaps) stays at the call site. First drawn for the Requests
 * page.
 */

/** One answer in a box of answers, each with a line under it but the last. */
export const ANSWER_LINE =
  'border-border flex w-full items-center gap-3 border-b px-3 text-left last:border-b-0'
const ANSWER_LINE_PRESS = 'hover:bg-forest-50/70 dark:hover:bg-forest-900/30 cursor-pointer'
/** An answer: `ANSWER_LINE` alone where it stands already, this where a press picks it. */
export const ANSWER_PICK = `${ANSWER_LINE} ${ANSWER_LINE_PRESS} py-2`
/** What else can be done with them: the same line, words where the names stand. */
export const ANSWER_ACT = `${ANSWER_LINE} ${ANSWER_LINE_PRESS} py-[7px] text-sm leading-5 font-medium`
/** The open one of a list, in the green of every open row. */
export const LIST_LINE_OPEN = 'bg-forest-100/70 dark:bg-forest-600/35'
/** A line of a list that stands in a column of its own. */
export const LIST_LINE = 'w-full cursor-pointer py-[5px] text-left'
export const LIST_LINE_IDLE = 'hover:bg-muted/50'
/** A line inside running text: its green-grey reaches a little past the words. */
export const TEXT_LINE =
  'hover:bg-muted/40 -mx-2 flex w-[calc(100%+16px)] cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1 text-left text-sm leading-5'
/** The head of a part of a list, which folds it. */
export const PART_LINE =
  'bg-muted/50 border-border hover:bg-muted flex h-[30px] w-full cursor-pointer items-center gap-2 border-y px-3 text-left text-xs font-semibold'
/** The words in a text that are asked about. */
export const TEXT_MARK =
  'bg-amber-200 dark:bg-amber-800/60 text-foreground dark:text-amber-50 rounded px-0.5 box-decoration-clone'
