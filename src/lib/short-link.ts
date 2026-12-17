export const shortPath = (id: number) => `/p/${id}`

export const shortLinkRedirects = (list: { id?: number; slug: string }[]) =>
  list.flatMap(({ id, slug }) =>
    typeof id === "number" ? [{ source: shortPath(id), destination: `/podcasts/${slug}`, permanent: false }] : [],
  )
