import nextVitals from "eslint-config-next/core-web-vitals"
import nextTs from "eslint-config-next/typescript"
import prettierRecommended from "eslint-plugin-prettier/recommended"
import { defineConfig, globalIgnores } from "eslint/config"
import { builtinRules } from "eslint/use-at-your-own-risk"

const lazyMessage = "Load a piece lazily through lazyPiece in components/Boundary/lazy-piece.tsx."

const lazyImports = [{ name: "next/dynamic", message: lazyMessage }]

const motionImports = [
  {
    name: "motion/react",
    importNames: ["motion"],
    message: "Render m from motion/react-m; the LazyMotion in providers/motion-provider.tsx loads its features.",
  },
]

const motionPatterns = [
  { group: ["framer-motion", "framer-motion/*"], message: "Import from motion/react or motion/react-m." },
]

const fetchMessage = "Request with plain fetch, which the preloaded GETs and keepalive writes depend on."

const fetchImports = [{ name: "axios", message: fetchMessage }]

const fetchPatterns = [{ group: ["axios/*"], message: fetchMessage }]

const episodePageImports = [
  {
    name: "next/navigation",
    importNames: ["useSearchParams"],
    message:
      "The episode page reads ?sentence= and ?play=1 through episodeIntent; useSearchParams drops its captions from the prerendered HTML.",
  },
  {
    name: "nuqs",
    message: "nuqs reads useSearchParams, which drops the episode page's captions from the prerendered HTML.",
  },
]

const literal = pattern => `:matches(Literal[value=${pattern}], TemplateElement[value.raw=${pattern}])`

const guardedSyntax = [
  {
    selector: `JSXOpeningElement[name.name=/^(Link|a)$/] > JSXAttribute[name.name='href'] ${literal("/^.podcasts./")}`,
    message: "Link to an episode through EpisodeLink, which never prefetches it.",
  },
  { selector: "ImportDeclaration[source.value='react'] > ImportSpecifier[imported.name='lazy']", message: lazyMessage },
  { selector: "MemberExpression[object.name='React'][property.name='lazy']", message: lazyMessage },
]

const mutateMessage =
  "Call mutateAsync and render its rejection, which per-call mutate callbacks would report only for the latest call."

const storageMessage =
  "Keep units and review state on the server, which outlives iOS clearing this origin's storage after seven days without a visit."

const scrollbarMessage =
  "Hide a scrollbar with no-scrollbar instead of setting scrollbar-width or scrollbar-color, which makes Chrome ignore ::-webkit-scrollbar and draw its default full-height scrollbar."

const runtimeSyntax = [
  {
    selector: "JSXAttribute[name.name='role'][value.value='button']",
    message:
      'Use a real <button> instead of role="button", which on selectable text would add a keyboard path that seeking to a line deliberately lacks.',
  },
  ...[
    "JSXAttribute[name.name='data-index'] ~ JSXAttribute[name.name='tabIndex']",
    "JSXAttribute[name.name='tabIndex'] ~ JSXAttribute[name.name='data-index']",
  ].map(selector => ({
    selector,
    message: "Leave caption rows out of the tab order, which seeking to a line deliberately has no keyboard path for.",
  })),
  ...["Property[key.name='WebkitTouchCallout']", literal("/touch-callout/")].map(selector => ({
    selector,
    message:
      "Leave -webkit-touch-callout at its default, which lets iOS draw its own Copy / Look Up menu against selected text.",
  })),
  ...[
    "CallExpression:matches([callee.name=/^(add|remove)EventListener$/], [callee.property.name=/^(add|remove)EventListener$/]):matches([arguments.0.value=/^(before)?unload$/], [arguments.0.quasis.0.value.raw=/^(before)?unload$/])",
    "AssignmentExpression[left.property.name=/^on(before)?unload$/]",
  ].map(selector => ({
    selector,
    message: "Save on visibilitychange instead of unload, which mobile browsers often never fire.",
  })),
  ...[
    "JSXOpeningElement[name.name='source']",
    "CallExpression[callee.property.name='createElement'][arguments.0.value='source']",
  ].map(selector => ({
    selector,
    message:
      "Give <audio> its src directly instead of a <source> child, whose failures never reach the element's error handler.",
  })),
  ...[literal("/scrollbar-(width|color)/"), "Property[key.name=/^scrollbar(Width|Color)$/]"].map(selector => ({
    selector,
    message: scrollbarMessage,
  })),
  {
    selector: `JSXOpeningElement[name.name='ChromeBar'] JSXAttribute[name.name='className'] ${literal("/backdrop-/")}`,
    message:
      "Leave the blur to ChromeFrame's one layer per edge, which a bar's own backdrop-filter would split with a seam where bars meet.",
  },
  {
    selector:
      "JSXElement[openingElement.name.name=/^(a|Link|EpisodeLink)$/] JSXElement[openingElement.name.name='ListenPill']",
    message:
      "Render ListenPill as a sibling of the card's link, which keeps the browser from dropping its href as a nested anchor.",
  },
  ...[
    "VariableDeclarator[init.callee.name=/^use(SaveUnit|RemoveUnit|UpdateSource)$/] > ObjectPattern > Property[key.name='mutate']",
    "MemberExpression[object.callee.name=/^use(SaveUnit|RemoveUnit|UpdateSource)$/][property.name='mutate']",
  ].map(selector => ({ selector, message: mutateMessage })),
]

const storeMessage =
  "Read the episode store only from Player, PodcastRollingCaptions, NoteBar or NoteCard, which sit under the provider the episode page mounts per slug."

const progressMessage =
  "Play a single sentence without touching progress, whose last-write-wins /api/progress would overwrite where the reader got to."

const runtimeRules = {}

const scoped = (name, { files, ignores = [], imports, syntax }) => {
  runtimeRules[name] = builtinRules.get(imports ? "no-restricted-imports" : "no-restricted-syntax")
  return { files, ignores, rules: { [`runtime/${name}`]: ["error", ...(imports ? [imports] : syntax)] } }
}

const srcApartMessage = "Keep the two halves apart: src/ never imports from scripts/."
const scriptsApartMessage = "Keep the two halves apart: scripts/ never imports from src/."

const sharedMessage =
  "Keep shared/ self-contained: it imports only files beside it, so scripts/ and src/ can both import it."

const erasableMessage =
  "Write only TypeScript that Node can strip: scripts run shared/*.ts with type stripping, which cannot run enums, parameter properties, namespaces or <T>value assertions."

const scopedBlocks = [
  scoped("shared-self-contained", {
    files: ["shared/**/*.{ts,mjs}"],
    ignores: ["shared/**/*.test.mjs"],
    imports: { patterns: [{ regex: "^(?!\\./[^/]+$)", message: sharedMessage }] },
  }),
  scoped("shared-self-contained-dynamic", {
    files: ["shared/**/*.{ts,mjs}"],
    ignores: ["shared/**/*.test.mjs"],
    syntax: [
      { selector: "ImportExpression[source.value!=/^\\.\\x2F[^\\x2F]+$/]", message: sharedMessage },
      { selector: "ImportExpression:not([source.type='Literal'])", message: sharedMessage },
    ],
  }),
  scoped("shared-erasable-syntax", {
    files: ["shared/**/*.ts"],
    syntax: [
      { selector: "TSEnumDeclaration", message: erasableMessage },
      { selector: "TSParameterProperty", message: erasableMessage },
      { selector: "TSModuleDeclaration[declare!=true]", message: erasableMessage },
      { selector: "TSImportEqualsDeclaration", message: erasableMessage },
      { selector: "TSTypeAssertion", message: erasableMessage },
    ],
  }),
  scoped("src-apart-from-scripts", {
    files: ["src/**/*.{ts,tsx}"],
    imports: { patterns: [{ regex: "(^|/)scripts/", message: srcApartMessage }] },
  }),
  scoped("src-apart-from-scripts-dynamic", {
    files: ["src/**/*.{ts,tsx}"],
    syntax: [{ selector: "ImportExpression[source.value=/(^|\\x2F)scripts\\x2F/]", message: srcApartMessage }],
  }),
  scoped("scripts-apart-from-src", {
    files: ["scripts/**/*.{js,mjs,cjs,ts}"],
    imports: { patterns: [{ regex: "^(@/|(\\.{1,2}/)+src/)", message: scriptsApartMessage }] },
  }),
  scoped("scripts-apart-from-src-dynamic", {
    files: ["scripts/**/*.{js,mjs,cjs,ts}"],
    syntax: [
      { selector: "ImportExpression[source.value=/^(@\\x2F|(\\.{1,2}\\x2F)+src\\x2F)/]", message: scriptsApartMessage },
    ],
  }),
  scoped("episode-page-imports", {
    files: ["src/app/podcasts/**/*.{ts,tsx}", "src/components/MentorDialog/**/*.{ts,tsx}"],
    imports: { paths: episodePageImports },
  }),
  scoped("runtime-syntax", { files: ["src/**/*.{ts,tsx}"], syntax: runtimeSyntax }),
  scoped("podcast-store", {
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "src/providers/podcast-store-provider.tsx",
      "src/stores/podcast.ts",
      "src/stores/podcast.test.ts",
      "src/app/podcasts/*/page.tsx",
      "src/app/podcasts/*/_components/{Player,PodcastRollingCaptions,NoteBar,NoteCard}/**",
      "src/app/podcasts/*/_components/episode-notes.ts",
    ],
    imports: {
      patterns: [
        {
          regex: "(^|/)providers/podcast-store-provider$",
          importNames: ["PodcastStoreProvider"],
          message:
            "Mount PodcastStoreProvider in the episode page, keyed by slug, which gives each episode its own store instead of one per tab.",
        },
        { regex: "(^|/)(providers/podcast-store-provider|stores/podcast)$", message: storeMessage },
      ],
    },
  }),
  scoped("play-param", {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/components/ListenPill/**", "src/**/*.test.ts"],
    syntax: [
      literal("/[?&]play=1/"),
      "CallExpression[callee.property.name=/^(set|append)$/][arguments.0.value='play']",
      "Property[key.name='play'][value.value='1']",
    ].map(selector => ({
      selector,
      message: "Start playback through ListenPill, which is the only place that sets ?play=1.",
    })),
  }),
  scoped("units-mutation-imports", {
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "src/hooks/use-save-expression.ts",
      "src/app/*/records/**/SavedList/index.tsx",
      "src/lib/units-sync.ts",
      "src/lib/units-sync.test.ts",
    ],
    imports: {
      patterns: [
        {
          regex: "(^|/)units-sync$",
          importNames: ["useSaveUnit", "useRemoveUnit", "useUpdateSource"],
          message: "Save, remove or re-source a unit through useSaveExpression, which renders every outcome.",
        },
      ],
    },
  }),
  scoped("units-mutate", {
    files: ["src/hooks/use-save-expression.ts", "src/app/*/records/**/SavedList/index.tsx"],
    syntax: ["MemberExpression[property.name='mutate']", "Property[key.name='mutate']"].map(selector => ({
      selector,
      message: mutateMessage,
    })),
  }),
  scoped("server-only-storage", {
    files: [
      "src/lib/units-store.ts",
      "src/lib/units-sync.ts",
      "src/hooks/use-save-expression.ts",
      "src/app/*/review/**/*.{ts,tsx}",
      "src/lib/review-*.ts",
      "src/lib/cloze.ts",
    ],
    syntax: [{ selector: "Identifier[name=/^(localStorage|sessionStorage|indexedDB)$/]", message: storageMessage }],
  }),
  scoped("sentence-progress-imports", {
    files: ["src/hooks/use-sentence-playback.ts", "src/lib/sentence-audio.ts", "src/lib/episode-assets.ts"],
    imports: { patterns: [{ regex: "(^|/)episode-progress(-sync)?$", message: progressMessage }] },
  }),
  scoped("sentence-progress", {
    files: ["src/hooks/use-sentence-playback.ts", "src/lib/sentence-audio.ts", "src/lib/episode-assets.ts"],
    syntax: [literal("/\\/api\\/progress/"), "Identifier[name='PROGRESS_KEY']"].map(selector => ({
      selector,
      message: progressMessage,
    })),
  }),
  scoped("service-worker", {
    files: ["src/lib/service-worker.ts"],
    syntax: [
      "CallExpression:matches([callee.name='addEventListener'], [callee.property.name='addEventListener']):matches([arguments.0.value='fetch'], [arguments.0.quasis.0.value.raw='fetch'])",
      "AssignmentExpression[left.property.name='onfetch']",
    ].map(selector => ({
      selector,
      message: "Give the service worker a push handler only, which keeps pages and audio from ever passing through it.",
    })),
  }),
  scoped("marked-trigger", {
    files: ["src/app/podcasts/*/_components/Player/index.tsx", "src/components/CountdownMenu/**/*.{ts,tsx}"],
    syntax: [
      {
        selector: "JSXAttribute[name.name=/^aria-(pressed|disabled)$/]",
        message:
          "Put the marked state in the trigger's aria-label, which carries it instead of aria-pressed or aria-disabled.",
      },
    ],
  }),
  scoped("seek-on-release", {
    files: ["src/app/podcasts/*/_components/Player/index.tsx"],
    syntax: [
      "JSXAttribute[name.name='onValueChange'] :matches(CallExpression[callee.name=/^(seekTo|jumpToTime|playFromTime|handleCommitProgress|changeProgress|setProgress)$/], CallExpression[callee.property.name=/^(seekTo|jumpToTime|playFromTime|setProgress)$/], AssignmentExpression[left.property.name='currentTime'])",
      "JSXAttribute[name.name='onValueChange'] > JSXExpressionContainer > Identifier",
    ].map(selector => ({
      selector,
      message:
        "Seek on release in onValueCommitted and keep onValueChange an inline function that moves only the scrub position, which keeps the slider from seeking on move.",
    })),
  }),
  scoped("provider-order", {
    files: ["src/app/layout.tsx", "src/app/*/records/**/*.tsx"],
    syntax: [
      {
        selector:
          "JSXElement[openingElement.name.name='NuqsAdapter']:not(JSXElement[openingElement.name.name='QueryProvider'] JSXElement)",
        message: "Mount NuqsAdapter inside QueryProvider, which is the order the root layout keeps its providers in.",
      },
      {
        selector:
          "JSXElement[openingElement.name.name='SavedList']:not(JSXElement[openingElement.name.name='Suspense'] JSXElement)",
        message:
          "Wrap SavedList in a Suspense, which its nuqs search params need to keep the records page prerendered.",
      },
    ],
  }),
  scoped("word-transition", {
    files: ["src/components/caption-parts.tsx", "src/app/*/records/**/CaptionParts/**/*.tsx"],
    syntax: [
      {
        selector:
          ":matches(Literal[value=/\\btransition/]:not([value=/\\bduration-75\\b/]), TemplateElement[value.raw=/\\btransition/]:not([value.raw=/\\bduration-75\\b/]))",
        message: "Keep the word transition at duration-75, which stays well under the length of a word.",
      },
    ],
  }),
  scoped("no-proxy", {
    files: ["middleware.*", "proxy.*", "src/middleware.*", "src/proxy.*"],
    syntax: [
      {
        selector: "Program",
        message:
          "Route through next.config.ts and the prerendered pages instead of a proxy or middleware, which would run in front of every request.",
      },
    ],
  }),
]

// prettierRecommended has to come after the Next configs: it bundles eslint-config-prettier,
// which switches off the stylistic rules they turn on, and it sets prettier/prettier to error.
export default defineConfig([
  ...nextVitals,
  ...nextTs,
  prettierRecommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": "warn",
      "react-hooks/exhaustive-deps": "error",
      "react/display-name": "off",
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/components/Boundary/lazy-piece.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        { paths: [...lazyImports, ...motionImports, ...fetchImports], patterns: [...motionPatterns, ...fetchPatterns] },
      ],
      "no-restricted-syntax": ["error", ...guardedSyntax],
    },
  },
  { plugins: { runtime: { rules: runtimeRules } } },
  ...scopedBlocks,
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    ".claude/worktrees/**",
    "routine/**",
    "public/pagefind/**",
  ]),
])
