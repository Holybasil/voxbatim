import type { NextConfig } from "next"
import { readFileSync } from "node:fs"

import { TRANSLATION_FILE } from "./shared/language.ts"
import { shortLinkRedirects } from "./src/lib/short-link"

const LIBRARY_FILES = [
  "./public/podcast-folder/index.json",
  "./public/podcast-folder/*/index.csv",
  `./public/podcast-folder/*/${TRANSLATION_FILE}`,
]
const NOT_LIBRARY_FILES = [
  "./public/podcast-folder/*/*.{mp3,jpg,png,vtt,ttml}",
  "./public/podcast-folder/*/*words.json",
  "./public/podcast-folder/*/index.json",
  "./public/podcast-folder/*/*.partial.json",
]
const SHADOW_ORIGINAL_FILES = ["./public/podcast-folder/*/index.{json,csv}"]
const NOT_SHADOW_ORIGINAL_FILES = [
  "./public/podcast-folder/*/*.{mp3,jpg,png,vtt,ttml}",
  "./public/podcast-folder/*/*words.json",
  `./public/podcast-folder/*/${TRANSLATION_FILE}`,
  "./public/podcast-folder/*/*.partial.json",
]
const SHADOW_SCORE_FILES = ["./public/podcast-folder/*/index.csv"]
const NOT_SHADOW_SCORE_FILES = ["./public/podcast-folder/*/*.{mp3,jpg,png,vtt,ttml,json}"]
const NOT_EPISODE_PAGE_FILES = [
  "./public/podcast-folder/*/*.{mp3,jpg,png,vtt,ttml}",
  "./public/podcast-folder/*/*.whisper-words.json",
  "./public/podcast-folder/*/*.partial.json",
]

const lanHost = process.env.NEXT_PUBLIC_DEV_LAN_HOST

const nextConfig: NextConfig = {
  outputFileTracingIncludes: {
    "/api/review/grade": LIBRARY_FILES,
    "/api/review/answer": LIBRARY_FILES,
    "/api/mentor/analysis": LIBRARY_FILES,
    "/api/mentor/ask": ["./public/podcast-folder/index.json"],
    "/api/mentor/chat": LIBRARY_FILES,
    "/api/shadow/original": SHADOW_ORIGINAL_FILES,
    "/api/shadow/score": SHADOW_SCORE_FILES,
    "/api/shadow/word-score": SHADOW_SCORE_FILES,
  },
  outputFileTracingExcludes: {
    "/api/review/grade": NOT_LIBRARY_FILES,
    "/api/review/answer": NOT_LIBRARY_FILES,
    "/api/mentor/analysis": NOT_LIBRARY_FILES,
    "/api/mentor/ask": ["./public/podcast-folder/*/*"],
    "/api/mentor/chat": NOT_LIBRARY_FILES,
    "/api/shadow/original": NOT_SHADOW_ORIGINAL_FILES,
    "/api/shadow/score": NOT_SHADOW_SCORE_FILES,
    "/api/shadow/word-score": NOT_SHADOW_SCORE_FILES,
    "/podcasts/*": NOT_EPISODE_PAGE_FILES,
  },
  images: {
    // Next 16 defaults to [75] and rejects any other `q`. Covers are downsampled from a 600px
    // source to the 384px the 2x srcset asks for; at 75 that reads soft, at 100 the extra bytes
    // are encoder noise. Measured delivered size at w=384: q75 17,846 / q90 27,940 / q100 64,709.
    qualities: [75, 90],
  },
  experimental: {
    turbopackChunking: { generateComponentChunks: true },
  },
  allowedDevOrigins: ["127.0.0.1", ...(lanHost ? [lanHost] : [])],
  agentRules: false,
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ...(process.env.VERCEL_GIT_COMMIT_SHA
          ? [{ key: "x-vb-t", value: process.env.VERCEL_GIT_COMMIT_SHA.slice(0, 12) }]
          : []),
      ],
    },
  ],
  redirects: async () => [
    { source: "/finished", destination: "/episodes?show=finished", permanent: false },
    { source: "/collection", destination: "/records", permanent: false },
    ...shortLinkRedirects(JSON.parse(readFileSync("./public/podcast-folder/index.json", "utf-8"))),
  ],
}

export default nextConfig
