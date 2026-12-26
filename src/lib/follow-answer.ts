const ANSWER_LINES_SHOWN = 3

export interface FollowGeometry {
  scrollTop: number
  maxTop: number
  questionTop: number | null
  answerTop: number | null
  padTop: number
  visible: number
  line: number
}

export const followTop = ({
  scrollTop,
  maxTop,
  questionTop,
  answerTop,
  padTop,
  visible,
  line,
}: FollowGeometry): number | null => {
  let target = maxTop
  if (questionTop !== null) {
    const questionAtTop = questionTop - padTop
    const answerShown = answerTop === null ? questionAtTop : answerTop + ANSWER_LINES_SHOWN * line - visible
    target = Math.min(target, Math.max(questionAtTop, answerShown))
  }
  return target - scrollTop >= 1 ? target : null
}
