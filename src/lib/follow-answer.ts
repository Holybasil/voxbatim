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

const targetTop = ({ maxTop, questionTop, answerTop, padTop, visible, line }: FollowGeometry) => {
  if (questionTop === null) return maxTop
  const questionAtTop = questionTop - padTop
  const answerShown = answerTop === null ? questionAtTop : answerTop + ANSWER_LINES_SHOWN * line - visible
  return Math.min(maxTop, Math.max(questionAtTop, answerShown))
}

export const followTop = (geometry: FollowGeometry): number | null => {
  const target = targetTop(geometry)
  return target - geometry.scrollTop >= 1 ? target : null
}

export const restTop = (geometry: FollowGeometry): number | null => {
  const target = targetTop(geometry)
  return Math.abs(target - geometry.scrollTop) >= 1 ? target : null
}

export const scrollsToRow = ({
  cardAnswered,
  placed,
  below,
  rowHeight,
}: {
  cardAnswered: boolean
  placed: boolean
  below: number
  rowHeight: number
}) => cardAnswered || (!placed && below - rowHeight <= 1)
