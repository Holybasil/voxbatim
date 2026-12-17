import PageHeader from "@/components/PageHeader"

const EpisodeSkeleton = () => (
  <div className="fixed inset-0 flex flex-col bg-page-gradient bg-page" aria-busy="true">
    <PageHeader
      size="body"
      title={<span className="block h-6 w-48 rounded-mark bg-fg/5 animate-pulse" />}
      back={{ href: "/", label: "Back" }}
      leading={<span className="block size-8 shrink-0 rounded-cover bg-fg/5 animate-pulse md:size-9" />}
    ></PageHeader>
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-1 flex-col items-center justify-center gap-6 px-8">
        <div className="h-7 w-2/3 rounded-mark bg-fg/5 animate-pulse" />
        <div className="h-7 w-4/5 rounded-mark bg-fg/10 animate-pulse" />
        <div className="h-7 w-1/2 rounded-mark bg-fg/5 animate-pulse" />
      </div>
      <div className="flex h-24 items-center justify-center">
        <span className="sr-only">Loading episode…</span>
        <div className="size-11 rounded-full bg-fg/10 animate-pulse" />
      </div>
    </div>
  </div>
)

export default EpisodeSkeleton
