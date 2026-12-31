/** Asks before something that can't be taken back, or that drops work. `ConfirmWindow`, mounted once in App, draws it. */
export interface ConfirmQuestion {
  /** The question itself: "Delete the area “North”?" */
  readonly title: string
  /** What a yes does. */
  readonly message: string
  /** What the button does, in Title Case, never "OK": "Delete Area". Cancel is always beside it. */
  readonly confirmLabel: string
  /** It deletes or clears, so the button is red. */
  readonly danger?: boolean
}

export interface AskedQuestion extends ConfirmQuestion {
  readonly id: number
  readonly answer: (yes: boolean) => void
}

let asked: readonly AskedQuestion[] = []
let lastId = 0
const listeners = new Set<() => void>()

function setAsked(next: readonly AskedQuestion[]): void {
  asked = next
  for (const listener of listeners) listener()
}

/**
 * True on the button; false on Cancel, Escape, a click outside, or when the page is left. The page goes on running while
 * it asks, so take what the question is about before you ask, not after. A second question waits for the first.
 */
export function askConfirm(question: ConfirmQuestion): Promise<boolean> {
  return new Promise((resolve) => {
    lastId += 1
    const id = lastId
    const answer = (yes: boolean) => {
      setAsked(asked.filter((other) => other.id !== id))
      resolve(yes)
    }
    setAsked([...asked, { ...question, id, answer }])
  })
}

/** No to every question, the waiting ones too. */
export function cancelQuestions(): void {
  for (const question of asked) question.answer(false)
}

export const currentQuestion = (): AskedQuestion | undefined => asked[0]

export function onQuestionChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
