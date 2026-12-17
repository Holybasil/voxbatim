export const swallowPress = (event: Event) => {
  if (event.type === "click") {
    event.stopPropagation()
    event.preventDefault()
    return
  }
  const swallow = (click: Event) => {
    click.stopPropagation()
    click.preventDefault()
    release()
  }
  const release = () => {
    document.removeEventListener("click", swallow, true)
    document.removeEventListener("pointercancel", release, true)
    document.removeEventListener("pointerdown", release, true)
  }
  document.addEventListener("click", swallow, true)
  document.addEventListener("pointercancel", release, true)
  document.addEventListener("pointerdown", release, true)
}
