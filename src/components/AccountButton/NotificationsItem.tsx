"use client"

import { Menu } from "@base-ui/react/menu"
import { Bell, LoaderCircle } from "lucide-react"

import { SwitchVisual } from "@/components/ui/switch"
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
        className="cursor-default border-b border-fg/10 px-4 py-3 text-meta outline-hidden select-none"
      >
        <span className="flex items-center gap-3">
          <span className="min-w-0 flex-1 opacity-40">Notifications</span>
          <SwitchVisual checked={false} className="opacity-40">
            <Bell className="size-3"></Bell>
          </SwitchVisual>
        </span>
        <span className="block text-fg-muted">Settings › Notifications › Voxbatim</span>
      </Menu.Item>
    )
  }

  return (
    <Menu.CheckboxItem
      checked={menu.on}
      closeOnClick={false}
      onClick={() => {
        if (device.busy) return
        void (menu.on ? turnOff() : turnOn(me.sub))
      }}
      className="flex h-11 cursor-default items-center gap-3 px-4 text-meta outline-hidden select-none"
    >
      <span className="min-w-0 flex-1">Notifications</span>
      <SwitchVisual checked={menu.on}>
        {device.busy ? <LoaderCircle className="size-3 animate-spin"></LoaderCircle> : <Bell className="size-3"></Bell>}
      </SwitchVisual>
    </Menu.CheckboxItem>
  )
}

export default NotificationsItem
