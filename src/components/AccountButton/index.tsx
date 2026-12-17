"use client"

import { Avatar } from "@base-ui/react/avatar"
import { Menu } from "@base-ui/react/menu"
import { Popover } from "@base-ui/react/popover"
import { useQueryClient } from "@tanstack/react-query"
import { UserRound } from "lucide-react"
import { usePathname } from "next/navigation"

import { useEffect, useRef } from "react"

import { CONFIRM_POPUP_CLASS } from "@/components/ConfirmPopup"
import { Button } from "@/components/ui/button"
import { useMe } from "@/hooks/use-me"
import { useMediaQuery } from "@/hooks/use-media-query"
import { signOut } from "@/lib/account-cache"
import type { Me } from "@/lib/me"
import { signInHref } from "@/lib/sign-in-href"
import { dismissNudge, nudgeDismissed, shouldNudge } from "@/lib/sign-in-nudge"
import { takeSignInReturn } from "@/lib/sign-in-return"
import { endNudge, openNudge, useSignInNudge } from "@/stores/sign-in-nudge"
import { useSiteSearch } from "@/stores/site-search"

import NotificationsItem from "./NotificationsItem"

const BUTTON = "grid size-9 place-items-center rounded-full text-fg outline-hidden"

const Face = ({ me }: { me: Me }) => (
  <Avatar.Root className="grid size-7 place-items-center overflow-hidden rounded-full bg-fg/15 text-label font-medium text-fg select-none">
    {me.picture && (
      <Avatar.Image src={me.picture} referrerPolicy="no-referrer" alt="" className="size-full object-cover" />
    )}
    <Avatar.Fallback>{(me.name || me.email).slice(0, 1).toUpperCase()}</Avatar.Fallback>
  </Avatar.Root>
)

const AccountMenu = ({ me }: { me: Me }) => {
  const client = useQueryClient()

  return (
    <Menu.Root>
      <Menu.Trigger aria-label="Account" className={BUTTON}>
        <Face me={me}></Face>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="z-popup outline-hidden" side="bottom" sideOffset={8} align="end">
          <Menu.Popup className="w-65 origin-(--transform-origin) rounded-card border border-fg/10 bg-panel py-1 text-fg outline-hidden transition-[scale,opacity] duration-100 ease-out data-ending-style:scale-[0.98] data-ending-style:opacity-0 data-starting-style:scale-[0.98] data-starting-style:opacity-0">
            <div className="border-b border-fg/10 px-4 py-3">
              <p className="truncate text-body font-medium">{me.name || me.email}</p>
              {me.name && <p className="truncate text-meta text-fg-muted">{me.email}</p>}
            </div>
            <NotificationsItem me={me}></NotificationsItem>
            <Menu.Item
              onClick={() => void signOut(client)}
              className="flex h-11 cursor-default items-center px-4 text-meta outline-hidden select-none data-highlighted:bg-fg/10"
            >
              Sign out
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

const TABLET_UP = "(min-width: 46.5rem)"

const SignInButton = ({ bar }: { bar: "phone" | "wide" }) => {
  const pathname = usePathname()
  const anchor = useRef<HTMLAnchorElement>(null)
  const phase = useSignInNudge(state => state.phase)
  const searchOpen = useSiteSearch(state => state.open)
  const tabletUp = useMediaQuery(TABLET_UP, true)
  const visible = bar === "wide" ? tabletUp : !tabletUp

  useEffect(() => {
    if (
      shouldNudge({
        status: "signed-out",
        dismissed: nudgeDismissed(),
        shownThisVisit: phase !== "idle" || takeSignInReturn() !== null,
        searchOpen,
        visible,
      })
    )
      openNudge()
  }, [phase, searchOpen, visible])

  useEffect(() => {
    if (searchOpen && phase === "open") endNudge()
  }, [searchOpen, phase])

  const hrefHere = () => signInHref(window.location.pathname + window.location.search)

  return (
    <>
      <a
        ref={anchor}
        href={signInHref(pathname)}
        onClick={event => {
          event.currentTarget.href = hrefHere()
        }}
        aria-label="Sign in"
        className={BUTTON}
      >
        <UserRound aria-hidden="true" className="size-5"></UserRound>
      </a>
      <Popover.Root
        open={phase === "open" && visible && !searchOpen}
        onOpenChange={next => {
          if (!next) endNudge()
        }}
      >
        <Popover.Portal>
          <Popover.Positioner
            anchor={anchor}
            className="z-popup outline-hidden"
            side="bottom"
            align="end"
            sideOffset={8}
            collisionPadding={16}
          >
            <Popover.Popup initialFocus={false} finalFocus={false} className={CONFIRM_POPUP_CLASS}>
              <div className="flex flex-col gap-2">
                <Popover.Title className="text-body font-medium text-fg">
                  Sign in to save progress and unlock more features!
                </Popover.Title>
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  variant="text"
                  size="sm"
                  onClick={() => {
                    dismissNudge()
                    endNudge()
                  }}
                >
                  Not now
                </Button>
                <Button
                  size="sm"
                  render={
                    <a
                      href={signInHref(pathname)}
                      onClick={event => {
                        event.currentTarget.href = hrefHere()
                      }}
                    />
                  }
                >
                  Sign in
                </Button>
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </>
  )
}

const AccountButton = ({ bar }: { bar: "phone" | "wide" }) => {
  const state = useMe()

  if (state.status === "signed-in") return <AccountMenu me={state.me}></AccountMenu>
  if (state.status === "unknown") return <span aria-hidden="true" className={BUTTON}></span>
  return <SignInButton bar={bar}></SignInButton>
}

export default AccountButton
