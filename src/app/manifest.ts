import type { MetadataRoute } from "next"

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Voxbatim",
    short_name: "Voxbatim",
    start_url: "/",
    scope: "/",
    display: "standalone",
    icons: [
      { src: "/app-icon.svg", sizes: "any", type: "image/svg+xml" },
      { src: "/apple-icon.png", sizes: "180x180", type: "image/png" },
    ],
  }
}
