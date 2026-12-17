import { buttonVariants } from "@/components/ui/button"
import { caption } from "@/lib/fonts"
import { cn } from "@/lib/utils"

export const ROW_CLASS = "w-full px-4 md:px-6"
export const BLOCK_CLASS = "mx-auto flex max-w-page"
export const COLUMN_CLASS = "w-11 shrink-0"
export const LINE_CLASS = "mx-auto w-full min-w-0 max-w-4xl px-3 py-1"
export const SENTENCE_CLASS = cn(caption.className, "text-center text-caption")
export const TAIL_CLASS = "ml-1 select-none align-middle"

export const measureRowHeights = (host: HTMLElement, segments: { text: string }[], selecting: boolean): number[] => {
  const row = document.createElement("div")
  row.className = ROW_CLASS
  const block = document.createElement("div")
  block.className = BLOCK_CLASS
  const line = document.createElement("div")
  line.className = LINE_CLASS
  const sentence = document.createElement("div")
  sentence.className = SENTENCE_CLASS
  const tail = document.createElement("button")
  tail.className = buttonVariants({ variant: "icon", className: TAIL_CLASS })
  sentence.append(document.createElement("span"), tail)
  line.append(sentence)
  const column = () => {
    const cell = document.createElement("span")
    cell.className = COLUMN_CLASS
    return cell
  }
  if (selecting) block.append(column(), line, column())
  else block.append(line)
  row.append(block)

  const rows = segments.map(segment => {
    const copy = row.cloneNode(true) as HTMLElement
    copy.querySelector("span:not([class])")!.textContent = segment.text
    return copy
  })
  host.replaceChildren(...rows)
  const heights = rows.map(node => node.offsetHeight)
  host.replaceChildren()
  return heights
}
