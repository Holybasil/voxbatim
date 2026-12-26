export const revealTop = ({
  cardTop,
  cardHeight,
  scrollTop,
  clientHeight,
  topInset,
  bottomInset,
}: {
  cardTop: number
  cardHeight: number
  scrollTop: number
  clientHeight: number
  topInset: number
  bottomInset: number
}): number | null => {
  const viewTop = scrollTop + topInset
  const viewBottom = scrollTop + clientHeight - bottomInset
  const cardBottom = cardTop + cardHeight
  const fits = cardHeight <= viewBottom - viewTop
  let target: number
  if (!fits || cardTop < viewTop) target = cardTop - topInset
  else if (cardBottom > viewBottom) target = cardBottom - (clientHeight - bottomInset)
  else return null
  target = Math.max(0, target)
  return Math.abs(target - scrollTop) < 1 ? null : target
}
