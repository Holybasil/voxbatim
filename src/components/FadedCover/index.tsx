"use client"

import Image from "next/image"

import { useState } from "react"

import { blurPlaceholder } from "@/lib/channels"

const FadedCover = ({
  src,
  blur,
  size,
  eager = false,
}: {
  src: string
  blur: string | undefined
  size: number
  eager?: boolean
}) => {
  const [loaded, setLoaded] = useState(false)
  const placeholder = blurPlaceholder(blur)

  return (
    <>
      {placeholder !== "empty" && (
        <span
          aria-hidden="true"
          className="absolute inset-0 bg-cover bg-center"
          style={{ backgroundImage: `url("${placeholder}")` }}
        />
      )}
      {loaded && (
        <Image
          src={src}
          alt=""
          aria-hidden="true"
          width={size}
          height={size}
          quality={90}
          className="absolute inset-0 size-full object-cover blur-lg"
        />
      )}
      <Image
        src={src}
        placeholder={placeholder}
        alt=""
        width={size}
        height={size}
        quality={90}
        loading={eager ? "eager" : "lazy"}
        onLoad={() => setLoaded(true)}
        className="relative size-full object-cover cover-fade"
      />
    </>
  )
}

export default FadedCover
