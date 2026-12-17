import { create } from "zustand"

type Phase = "idle" | "open" | "done"

export const useSignInNudge = create<{ phase: Phase }>(() => ({ phase: "idle" }))

export const openNudge = () => useSignInNudge.setState({ phase: "open" })

export const endNudge = () => useSignInNudge.setState({ phase: "done" })
