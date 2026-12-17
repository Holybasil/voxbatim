"use client"

import { Slider as SliderPrimitive } from "@base-ui/react/slider"

import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * Base UI slider with a press state, sized for touch.
 *
 * Three things this fixes for iPad, none of which were about dragging — the primitive has always
 * handled that:
 *
 * - The thumb used to be `invisible group-hover:visible`. **Touch has no hover**, so on the device
 *   this app is built for the thumb never appeared and the bar read as a progress meter, not a
 *   control. It is always visible now.
 * - The hit area came from the 16px thumb, so the whole box was 16px against a 44px minimum. `h-11`
 *   makes it 44px while the track stays thin inside it.
 * - Pressing grows the track and the thumb, on `pointerdown` with no delay. A hold-to-activate
 *   threshold would leave the first ~300ms with no feedback, which reads as a dead control.
 *
 * Release is watched on the window, not the element: the pointer routinely leaves the slider mid
 * drag, and a `pointerup` handler on the root alone would leave it stuck in the pressed state.
 *
 * **Migrated from Radix, and three things moved rather than being renamed.** None of it is guessable
 * from Radix's shape:
 *
 * - **`h-11` is on `Control`, not `Root`.** Radix's Root was the interactive element, so the hit area
 *   lived there. Base UI splits them: `Root` is a plain wrapper and `Control` is what receives the
 *   press and the drag. Leaving 44px on `Root` would render identically and give back a hit area the
 *   size of the track.
 * - **`Thumb` is a child of `Control` and a sibling of `Track`, and both halves of that matter.** It
 *   positions itself by reading `Control`'s bounding rect, so it has to be inside `Control`; and
 *   `Track` carries `overflow-hidden` to clip the indicator, which would clip the thumb too.
 * - **`aria-label` goes through `getAriaLabel`, a function.** Base UI's Thumb renders a nested
 *   `<input type="range">` and that input is what carries `role="slider"` — so the label has to reach
 *   the input, and `getAriaLabel` is the only prop that puts it there. `aria-valuetext` is forwarded
 *   to the same input directly. Under Radix both were plain attributes on the thumb `<div>`. Set them
 *   on `Root` instead and the control goes back to announcing itself as an unnamed "slider, 0".
 *
 * `thumbAlignment="edge"` keeps the thumb inside the control at 0% and 100%. Base UI defaults to
 * `center`, which aligns the thumb's centre with the control edge and hangs half of it outside —
 * Radix inset it, so this is what preserves the appearance rather than a preference.
 */
type SliderProps = Omit<SliderPrimitive.Root.Props<number>, "onPointerDown"> & {
  ref?: React.Ref<HTMLDivElement>
  "aria-label"?: string
  "aria-valuetext"?: string
}

const Slider = ({
  ref,
  className,
  "aria-label": ariaLabel,
  "aria-valuetext": ariaValueText,
  ...props
}: SliderProps) => {
  const [isPressed, setIsPressed] = React.useState(false)

  React.useEffect(() => {
    if (!isPressed) return
    const release = () => setIsPressed(false)
    window.addEventListener("pointerup", release)
    window.addEventListener("pointercancel", release)
    return () => {
      window.removeEventListener("pointerup", release)
      window.removeEventListener("pointercancel", release)
    }
  }, [isPressed])

  return (
    <SliderPrimitive.Root
      ref={ref}
      className={cn("w-full data-disabled:opacity-40", className)}
      thumbAlignment="edge"
      {...props}
    >
      <SliderPrimitive.Control
        className="relative flex h-11 w-full touch-none select-none items-center"
        onPointerDown={() => setIsPressed(true)}
      >
        <SliderPrimitive.Track
          className={cn(
            "relative w-full grow overflow-hidden rounded-full bg-fg/20 transition-[height] duration-150",
            isPressed ? "h-3" : "h-1.5",
          )}
        >
          <SliderPrimitive.Indicator className="absolute h-full rounded-full bg-fg" />
        </SliderPrimitive.Track>
        <SliderPrimitive.Thumb
          getAriaLabel={ariaLabel === undefined ? undefined : () => ariaLabel}
          aria-valuetext={ariaValueText}
          className={cn(
            "flex cursor-pointer items-center justify-center rounded-full transition-[height,width] duration-150",
            "focus-within:outline-hidden has-focus-visible:ring-1 has-focus-visible:ring-focus",
            "disabled:pointer-events-none disabled:opacity-50",
            isPressed ? "h-7 w-5" : "h-6 w-4",
          )}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/voxbatim-mark.svg" alt="" draggable={false} className="pointer-events-none h-full max-w-none" />
        </SliderPrimitive.Thumb>
      </SliderPrimitive.Control>
    </SliderPrimitive.Root>
  )
}

export { Slider }
