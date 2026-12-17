import EpisodeLink from "@/components/EpisodeLink"
import FadedCover from "@/components/FadedCover"
import ListenPill from "@/components/ListenPill"
import { type EpisodeListEntry } from "@/lib/channels"

const NewEpisodeCard = ({ episode, eager = false }: { episode: EpisodeListEntry; eager?: boolean }) => (
  <article className="relative size-42 shrink-0 transform-gpu [clip-path:inset(0_round_var(--radius-card))] md:size-50">
    <EpisodeLink
      href={`/podcasts/${episode.slug}`}
      className="absolute inset-0 block outline-hidden after:pointer-events-none after:absolute after:inset-0 after:rounded-card focus-visible:after:ring-2 focus-visible:after:ring-focus focus-visible:after:ring-inset"
    >
      <FadedCover src={episode.imageURL} blur={episode.imageBlur} size={200} eager={eager} />
      <span
        aria-hidden="true"
        className="absolute inset-x-0 bottom-0 h-4/5 bg-linear-to-t from-scrim/80 via-scrim/50 to-transparent"
      />
      <h3 className="absolute inset-x-3 bottom-14 line-clamp-2 text-body text-fg">{episode.name}</h3>
    </EpisodeLink>

    <div className="absolute bottom-3 left-3 flex min-h-8 items-center">
      <ListenPill
        slug={episode.slug}
        durationSeconds={episode.durationSeconds}
        className="bg-fg/20 text-fg hover:bg-fg/30"
      />
    </div>
  </article>
)

export default NewEpisodeCard
