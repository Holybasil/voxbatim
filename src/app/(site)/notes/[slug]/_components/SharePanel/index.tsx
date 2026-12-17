"use client"

import { Dialog } from "@base-ui/react/dialog"
import { Toast } from "@base-ui/react/toast"
import clsx from "clsx"
import { ImageDown, Link as LinkIcon } from "lucide-react"

import { useEffect, useMemo, useState } from "react"

import { Button } from "@/components/ui/button"
import { Segmented } from "@/components/ui/segmented"
import { Skeleton } from "@/components/ui/skeleton"
import type { EpisodeListEntry } from "@/lib/channels"
import type { KnowledgeNote } from "@/lib/knowledge-note"
import { loadImageFonts, renderNoteImage } from "@/lib/note-image"
import type { NoteImageInput, NoteLanguage } from "@/lib/note-image-layout"
import { sharedNoteLink } from "@/lib/note-link"
import type { SentenceRow } from "@/lib/sentence-audio"

import { HAS_TRANSLATION, LEARNER_LANGUAGE } from "../../../../../../../shared/language.ts"
import type { LineRange } from "../../../../../../../shared/note-lines.ts"

const LANGUAGE_KEY = "notes-share-language"

const LANGUAGES: { value: NoteLanguage; label: string }[] = [
  { value: "en", label: "En" },
  { value: "zh", label: LEARNER_LANGUAGE === "zh" ? "中" : LEARNER_LANGUAGE.toUpperCase() },
  { value: "both", label: "Both" },
]

const X_LOGO =
  "M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"

const XLogo = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" className="size-4.5 fill-current">
    <path d={X_LOGO}></path>
  </svg>
)

const storedLanguage = (): NoteLanguage => {
  if (!HAS_TRANSLATION) return "en"
  try {
    const value = localStorage.getItem(LANGUAGE_KEY)
    return value === "zh" || value === "both" ? value : "en"
  } catch {
    return "en"
  }
}

const storeLanguage = (language: NoteLanguage) => {
  try {
    localStorage.setItem(LANGUAGE_KEY, language)
  } catch {}
}

interface SharePanelProps {
  open: boolean
  nested?: boolean
  note: KnowledgeNote
  episode: EpisodeListEntry | undefined
  rows: SentenceRow[] | null | undefined
  range: LineRange | null
  onOpenChange: (open: boolean) => void
  onClosed: () => void
}

interface Rendered {
  key: string
  url: string
  file: File
  width: number
  height: number
}

const SharePanel = ({ open, nested = false, note, episode, rows, range, onOpenChange, onClosed }: SharePanelProps) => {
  const toast = Toast.useToastManager()
  const [language, setLanguage] = useState<NoteLanguage>(storedLanguage)
  const [rendered, setRendered] = useState<Rendered | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const link = sharedNoteLink(note.slug, episode?.id, rows, range?.start ?? null)
  const name = episode?.name ?? note.slug
  const input = useMemo<NoteImageInput>(
    () => ({ lines: note.lines, body: note.body, name, show: episode?.publisher ?? "", language }),
    [note.lines, note.body, name, episode?.publisher, language],
  )
  const key = `${note.id}\0${note.updatedAt}\0${language}\0${link}`
  const ready = rendered?.key === key ? rendered : null

  useEffect(() => {
    if (!rendered) return
    const url = rendered.url
    return () => URL.revokeObjectURL(url)
  }, [rendered])

  useEffect(() => {
    if (!open || rows === undefined) return
    let live = true
    void (async () => {
      try {
        if (!(await loadImageFonts(input))) console.error("Share image fonts did not load")
        const { blob, width, height } = await renderNoteImage(input, episode?.imageURL ?? null, link)
        if (!live) return
        const url = URL.createObjectURL(blob)
        const image = new Image()
        image.src = url
        await image.decode().catch(() => {})
        if (!live) {
          URL.revokeObjectURL(url)
          return
        }
        const file = new File([blob], `${note.slug}-note.png`, { type: "image/png" })
        setRendered({ key, url, file, width, height })
        setFailed(null)
      } catch (error) {
        console.error(error)
        if (live) setFailed(key)
      }
    })()
    return () => {
      live = false
    }
  }, [open, rows, input, episode?.imageURL, link, key, note.slug])

  const pickLanguage = (next: NoteLanguage) => {
    setLanguage(next)
    storeLanguage(next)
  }

  const saveImage = () => {
    if (!ready) return
    const files = [ready.file]
    if (navigator.canShare?.({ files })) {
      navigator.share({ files }).catch(() => {})
      return
    }
    const anchor = document.createElement("a")
    anchor.href = ready.url
    anchor.download = ready.file.name
    anchor.click()
  }

  const postOnX = () => {
    const intent = new URL("https://x.com/intent/tweet")
    intent.searchParams.set("text", name)
    intent.searchParams.set("url", link)
    window.open(intent, "_blank", "noopener")
  }

  const copyLink = () => {
    navigator.clipboard.writeText(link).then(
      () => toast.add({ description: "Link copied", timeout: 2000 }),
      () => toast.add({ description: "Couldn’t copy the link." }),
    )
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={next => {
        if (next) return
        setRendered(null)
        onClosed()
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop
          className={clsx(
            "fixed inset-0 min-h-dvh bg-scrim/50 backdrop-blur-md transition-opacity duration-300 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none",
            nested ? "z-modal-nested" : "z-modal",
          )}
        ></Dialog.Backdrop>
        <Dialog.Popup
          className={clsx(
            "pointer-events-none fixed inset-0 flex h-dvh justify-center text-fg-soft outline-hidden transition-[translate,opacity] duration-300 ease-drawer data-ending-style:translate-y-8 data-ending-style:opacity-0 data-starting-style:translate-y-8 data-starting-style:opacity-0 motion-reduce:transition-none md:px-6",
            nested ? "z-modal-nested" : "z-modal",
          )}
        >
          <Dialog.Title className="sr-only">Share</Dialog.Title>
          <div
            onClick={event => {
              if (event.target === event.currentTarget) onOpenChange(false)
            }}
            className="pointer-events-auto flex h-full w-full flex-col overflow-y-auto overscroll-contain no-scrollbar pt-[env(safe-area-inset-top)] pb-[calc(4.5rem+max(1rem,env(safe-area-inset-bottom)))] tablet:pb-[calc(4.5rem+1.5rem)] md:max-w-2xl"
          >
            <div className="my-auto w-full shrink-0 overflow-hidden md:rounded-cover">
              {failed === key ? (
                <p className="py-12 text-center text-meta text-fg-muted">Couldn&rsquo;t make the image.</p>
              ) : rendered ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={rendered.url}
                  alt=""
                  width={rendered.width}
                  height={rendered.height}
                  className="block h-auto w-full"
                />
              ) : (
                <Skeleton className="aspect-square w-full rounded-none"></Skeleton>
              )}
            </div>
          </div>
          <div className="absolute inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] flex justify-center px-4 tablet:bottom-6">
            <div className="glass pointer-events-auto flex items-center justify-center gap-3 rounded-panel p-3 max-tablet:w-full tablet:px-4">
              {HAS_TRANSLATION && (
                <Segmented label="Language" options={LANGUAGES} value={language} onChange={pickLanguage}></Segmented>
              )}
              <div className={clsx("flex gap-2 tablet:gap-3", HAS_TRANSLATION && "border-l border-fg/10 pl-3")}>
                <Button variant="icon" aria-label="Post on X" disabled={rows === undefined} onClick={postOnX}>
                  <XLogo></XLogo>
                </Button>
                <Button variant="icon" aria-label="Copy link" disabled={rows === undefined} onClick={copyLink}>
                  <LinkIcon></LinkIcon>
                </Button>
                <Button variant="icon" aria-label="Save as image" disabled={!ready} onClick={saveImage}>
                  <ImageDown></ImageDown>
                </Button>
              </div>
            </div>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export default SharePanel
