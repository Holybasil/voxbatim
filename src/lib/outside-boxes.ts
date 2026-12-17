interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

export const outsideBoxes = (point: { x: number; y: number }, boxes: Box[]) => {
  const shown = boxes.filter(box => box.right > box.left && box.bottom > box.top)
  if (shown.length === 0) return true
  return (
    point.x < Math.min(...shown.map(box => box.left)) ||
    point.x > Math.max(...shown.map(box => box.right)) ||
    point.y < Math.min(...shown.map(box => box.top)) ||
    point.y > Math.max(...shown.map(box => box.bottom))
  )
}
