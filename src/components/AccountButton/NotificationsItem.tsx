"use client"

import { Menu } from "@base-ui/react/menu"
import { Bell, BellOff, BellRing, LoaderCircle } from "lucide-react"

import type { Me } from "@/lib/me"
import { pushMenu } from "@/lib/push-state"
import { turnOff, turnOn } from "@/lib/push-sync"
import { usePushDevice } from "@/stores/push"

const NotificationsItem = ({ me }: { me: Me }) => {
  const device = usePushDevice()
  const menu = pushMenu(
    {
      standalone: device.standalone,
      supported: device.supported,
      permission: device.permission,
    },
    { optedOut: device.optedOut, subscribed: device.subscribed },
  )
  if (!device.checked || menu.kind === "hidden") return null

  if (menu.kind === "denied") {
    return (
      <Menu.Item
        disabled
        label="Notifications"
        className="flex cursor-default items-center gap-3 border-b border-fg/10 px-4 py-3 text-meta outline-hidden select-none"
      >
        <BellOff aria-hidden="true" className="size-4 shrink-0 opacity-40"></BellOff>
        <span className="min-w-0 flex-1">
          <span className="block opacity-40">Notifications</span>
          <span className="block text-fg-muted">Settings › Notifications › Voxbatim</span>
        </span>
      </Menu.Item>
    )
  }

  const Glyph = menu.on ? BellRing : Bell
  return (
    <Menu.CheckboxItem
      checked={menu.on}
      closeOnClick={false}
      onClick={() => {
        if (device.busy) return
        void (menu.on ? turnOff() : turnOn(me.sub))
      }}
      className="flex h-11 cursor-default items-center gap-3 px-4 text-meta outline-hidden select-none data-highlighted:bg-fg/10"
    >
      {device.busy ? (
        <LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin"></LoaderCircle>
      ) : (
        <Glyph aria-hidden="true" className="size-4 shrink-0"></Glyph>
      )}
      Notifications
    </Menu.CheckboxItem>
  )
}

export default NotificationsItem
