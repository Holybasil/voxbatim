import { create } from "zustand"

import type { Permission } from "@/lib/push-state"

interface PushDeviceState {
  checked: boolean
  standalone: boolean
  supported: boolean
  permission: Permission
  subscribed: boolean
  optedOut: boolean
  busy: boolean
  update: (patch: Partial<Omit<PushDeviceState, "update">>) => void
}

export const usePushDevice = create<PushDeviceState>(set => ({
  checked: false,
  standalone: false,
  supported: false,
  permission: "default",
  subscribed: false,
  optedOut: false,
  busy: false,
  update: patch => set(patch),
}))
