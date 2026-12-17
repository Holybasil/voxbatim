interface ScrollBox {
  scrollTop: number
  clientHeight: number
  scrollHeight: number
}

export const scrollsToward = (box: ScrollBox | null, dy: number) => {
  if (!box) return false
  if (dy === 0) return true
  return dy > 0 ? box.scrollTop > 0 : box.scrollTop + box.clientHeight < box.scrollHeight - 1
}
