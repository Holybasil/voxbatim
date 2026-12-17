import EpisodeSkeleton from "@/components/EpisodeSkeleton"

/*
 * What a tap on an episode shows while the page is on its way.
 *
 * Without this file App Router keeps rendering the *previous* page until the RSC payload lands.
 * Measured against production before the page was prerendered, that was 0.91–1.08s of a tap
 * producing no visible change at all — which reads as a broken site rather than a slow one.
 *
 * Most episode links do not prefetch, so the router cannot reach this boundary before the
 * payload arrives; a press on `EpisodeLink` has the root layout's `PendingEpisode` draw the same
 * skeleton until the pathname changes.
 *
 * Deliberately a skeleton of the real layout rather than a spinner. The frame, the background and the
 * header's cover match page.tsx, so the arrival swaps content into a frame that is already in the
 * right place instead of replacing one screen with another.
 */
const Loading = () => <EpisodeSkeleton></EpisodeSkeleton>

export default Loading
