const DAY = 86_400_000

const KEEP_DAYS = { runs: 14, newEpisode: 30, probes: 7, captions: 30 }
const RUN_KEEPS = new Set(["sponsors.json"])
const NIGHT_KEEPS = new Set(["offered.json", "selected.json"])

const nameDay = name => {
  const day = name.match(/^(\d{4}-\d{2}-\d{2})/)?.[1]
  return day ? Date.parse(`${day}T00:00:00Z`) : null
}

const expired = (ms, days, now) => ms !== null && now - ms >= days * DAY

const ageOfRun = entries => Math.max(0, ...entries.filter(e => !RUN_KEEPS.has(e.name)).map(e => e.newestMs))

const thinned = (dir, entries, keeps) => {
  const drop = entries.filter(entry => !keeps.has(entry))
  return drop.length === entries.length ? [dir] : drop.map(entry => `${dir}/${entry}`)
}

export function pruneList(tree, { now, live, latestNight }) {
  const runs = tree.runs
    .filter(run => live.has(run.name) && expired(ageOfRun(run.entries), KEEP_DAYS.runs, now))
    .flatMap(run =>
      thinned(
        `runs/${run.name}`,
        run.entries.map(e => e.name),
        RUN_KEEPS,
      ),
    )
  const nights = tree.newEpisode
    .filter(night => night.name !== latestNight && expired(nameDay(night.name), KEEP_DAYS.newEpisode, now))
    .flatMap(night => thinned(`new-episode/${night.name}`, night.entries, NIGHT_KEEPS))
  const dated = ["probes", "captions"].flatMap(dir =>
    tree[dir].filter(name => expired(nameDay(name), KEEP_DAYS[dir], now)).map(name => `${dir}/${name}`),
  )
  return [...runs, ...nights, ...dated]
}

export const latestNightName = text => text.match(/routine\/new-episode\/([^/\s]+)\//)?.[1] ?? null
