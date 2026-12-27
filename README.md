<p align="center">
  <img src="src/app/icon.svg" alt="Voxbatim" width="140">
</p>

<h1 align="center">Voxbatim</h1>

<p align="center">Everyone should have their own podcast app. Here is mine.</p>

I want just two things from a podcast app:

1. **To practice speaking English as I listen.**
2. **To keep up with the latest in AI.**

So I built Voxbatim. I listen to people building AI, and note down the ideas worth keeping. Along the way, I follow the captions, repeat lines after the speaker, ask my AI mentor about unfamiliar expressions, and save them for review.

<sub>Adding episodes takes a Mac and a Claude subscription, and the AI mentor uses a Claude API key. The other services have free tiers.</sub>

[Set up Voxbatim](#set-up-step-by-step) · [Add your first episode](#4-add-your-first-episode) · [Make it yours](#make-it-yours)

## Features

My screenshots are in Chinese. Yours use [the language you pick](#1-change-these-first).

### Listen and shadow

- **Follow along** as captions light up word by word.
- **Tap a line** to play from there. Tap the bubble beside it for a translation, replay, shadowing, notes, or an explanation.
- **Shadow a line** and see which words you missed. Tap a word to hear it and practice it on its own.
- **[Add an episode](#4-add-your-first-episode)** with an Apple Podcasts link. Claude Code transcribes the audio, removes ads when it can, checks the captions, and translates them.

<p align="center">
  <a href="docs/images/shadow.webp"><img src="docs/images/shadow.webp" width="49%" alt="Word-level pronunciation feedback"></a>
  <a href="docs/images/home.webp"><img src="docs/images/home.webp" width="49%" alt="Episode library and listening progress"></a>
</p>

### Ask for a deeper explanation

- **Tap Explain** to see what the speaker meant, how the sentence works, and which expressions are worth learning.
- **Ask follow-up questions** in your own language. The mentor can also help with the review question, episode list, or learning record you’re looking at.
- **Save expressions** to review later.
- **Diff** shows what a follow-up answer adds to an expression card. **Update** saves the new explanation.

<p align="center">
  <a href="docs/images/mentor.webp"><img src="docs/images/mentor.webp" width="49%" alt="Sentence explanation, expressions, and grammar"></a>
  <a href="docs/images/follow-up.webp"><img src="docs/images/follow-up.webp" width="49%" alt="Compare and update an expression card"></a>
</p>

### Related expressions

- **Saved before.** When you tap **Explain**, the mentor can bring back lines you saved with the same word, a similar expression, or one you might confuse it with.
- **Tap an expression** in **Saved** or **Reviewed** to see similar meanings, related ideas, common mix-ups, and contrasts. Follow any link to the next expression.

<p align="center">
  <a href="docs/images/saved-before.webp"><img src="docs/images/saved-before.webp" width="49%" alt="Saved before in a sentence explanation"></a>
  <a href="docs/images/related-expressions.webp"><img src="docs/images/related-expressions.webp" width="49%" alt="Related expressions grouped by meaning and usage"></a>
</p>

### Review a little every day

- **Listen to the original line** with the expression hidden in the captions. Explain what it means and get feedback from the mentor.
- **Retry missed expressions** later that day by listening and typing the missing words.
- **Review familiar expressions** in another episode or in a new sentence from the mentor.
- **Read your [daily and weekly summaries](#while-you-sleep).** See what to revisit, practice difficult expressions, and shadow individual words.

<p align="center">
  <a href="docs/images/review.webp"><img src="docs/images/review.webp" width="49%" alt="Review answer with the mentor’s feedback"></a>
  <a href="docs/images/practice.webp"><img src="docs/images/practice.webp" width="49%" alt="Practice expressions with the mentor from the weekly summary"></a>
</p>
<p align="center">
  <a href="docs/images/day.webp"><img src="docs/images/day.webp" width="49%" alt="Daily summary"></a>
  <a href="docs/images/week.webp"><img src="docs/images/week.webp" width="49%" alt="Weekly summary"></a>
</p>

### Keep notes

- **Select a few lines** and add your own thoughts. Find your notes by episode.
- **Share a note** as an image with the original passage, its translation, or both. Copy a link to the exact moment in the episode.

<p align="center">
  <a href="docs/images/notes.webp"><img src="docs/images/notes.webp" width="49%" alt="Notes grouped by episode"></a>
  <a href="docs/images/share-note.webp"><img src="docs/images/share-note.webp" width="49%" alt="Note sharing options"></a>
</p>

### Search everything

- **One search** covers shows, episodes, captions, and saved expressions.
- **Tap a matching line** to jump to it in the episode.

<p align="center">
  <a href="docs/images/search.webp"><img src="docs/images/search.webp" width="100%" alt="Saved expressions and matching captions"></a>
</p>

### Use it like an app

- **[Add Voxbatim to your Home Screen](#7-add-it-to-your-home-screen)** and turn on notifications.
- **Sign in** to sync your progress, notes, and saved expressions across devices.

<p align="center">
  <a href="docs/images/phone-home.webp"><img src="docs/images/phone-home.webp" width="32%" alt="Home with a daily review reminder"></a>
  <a href="docs/images/phone-explain.webp"><img src="docs/images/phone-explain.webp" width="32%" alt="Sentence analysis on a phone"></a>
  <a href="docs/images/phone-records.webp"><img src="docs/images/phone-records.webp" width="32%" alt="Learning calendar and daily summary on a phone"></a>
</p>

## While you sleep

Your AI mentor works every night without being asked. It reads what you did: what you listened to, the lines you asked about, the questions you asked, the expressions you saved, your review answers, your practice and your shadowing.

| | Every morning | Every Monday |
|---|---|---|
| **Covers** | yesterday | the week before |
| **Answers** | What did I learn? What remains unresolved? What should I revisit? | What patterns keep coming back? How am I progressing? What should I focus on? |
| **Also** | Picks today's review: what is due, and a few new expressions.<br><br>Connects what you saved into a web of expressions: similar, related, easy to mix up, opposite. | Prepares practice for the expressions that give you the most trouble, and picks words to shadow. |
| **Read it in** | **Records**, that day's **Summary**. Then do the day's **Review**.<br><br>In **Saved**, tap an expression to see the others it connects to. | **Records**, that week's **Summary**. Press **Practice** beside an expression or a word. |

## Set up, step by step

**The short way.** Clone this repository, open it in [Claude Code](https://code.claude.com/docs/en/overview) and say: **Read README.md and set this up with me.** The steps below are what it follows. You can do them by hand too.

### 1. Change these first

| What | Where | What it changes |
|---|---|---|
| **Your language**, the one you think in | `language` in [`shared/settings.json`](shared/settings.json), such as `zh`, `es`, `ja` | Translations, the AI mentor's language and your review answers. **Choose before your first episode**: what is written stays. |
| **Where your day starts** | `utcOffset` in the same file, in whole hours: `8`, `0`, `-5` | Which day and week the AI mentor files what you did under. |
| **When the nightly summary runs** | the hour in [`vercel.json`](vercel.json), in UTC | `19` is 3 am at UTC+8. For 3 am, use 3 minus your offset, plus 24 if below 0. |

Then commit them, or your site goes online with my settings instead of yours:

```bash
git commit -am "My settings"
```

### 2. Preparation

The site runs on your computer with only Node 24 and [pnpm](https://pnpm.io/installation), but its library starts empty: the first episode needs the first two rows below. The rows below **Sign in** need it and **Store app data** too. Skip a row, and only what depends on it fails, with an error where you use it. Review is the exception: its questions are written by the nightly job, so it has none until you [run the AI mentor automatically every night](#6-run-the-ai-mentor-automatically-every-night).

The values go in `.env.local`. Start it with `cp .env.example .env.local`.

| To | You need | How | Put in `.env.local` |
|---|---|---|---|
| **Add episodes** | a Mac, Claude Code with a Claude subscription, the tools below, and **Store audio** | see [The tools](#the-tools) | |
| **Store audio** | [Cloudflare R2](https://developers.cloudflare.com/r2/). Free up to 10 GB. | Create a bucket, give it a [public address](https://developers.cloudflare.com/r2/buckets/public-buckets/), and create an API token with Object Read & Write on that bucket. | `R2_ACCOUNT_ID` `R2_ACCESS_KEY_ID` `R2_SECRET_ACCESS_KEY` `R2_BUCKET` `R2_PUBLIC_BASE` |
| **Store app data** | [Neon](https://neon.com), a Postgres database. Free up to 1 GB and 100 compute hours a month. | Create a project and copy its connection string. | `DATABASE_URL` |
| **Sign in**, so what you do is saved and follows you to every device | Google sign-in. Free. Needs **Store app data**. | Create a Google OAuth client, as below the table. | `GOOGLE_CLIENT_ID` `GOOGLE_CLIENT_SECRET`<br>`AUTH_SECRET`: from `openssl rand -base64 32`<br>`AUTH_ALLOWED_EMAILS`: the Google account you sign in with, with commas between several |
| **Ask the AI mentor** | a Claude API key. Pay as you go. ¹ | [Create a key](https://platform.claude.com/settings/keys). | `ANT_KEY` |
| **Score your shadowing** | Azure Speech. Free up to 5 hours of audio a month. | In the [Azure portal](https://portal.azure.com), create a Speech resource on the free tier and copy its key and region. | `AZURE_SPEECH_KEY` `AZURE_SPEECH_REGION` |
| **Get notifications** | a pair of keys. Free. | `pnpm exec web-push generate-vapid-keys` | `NEXT_PUBLIC_VAPID_PUBLIC_KEY` `VAPID_PRIVATE_KEY`<br>`VAPID_SUBJECT`: your site's address |
| **Get the nightly summaries** | the site online, GitHub Actions, a Claude subscription | see [Run the AI mentor automatically every night](#6-run-the-ai-mentor-automatically-every-night) | |

¹ Claude's Max, Ultra and Team plans [include monthly API credits](https://support.claude.com/en/articles/17154008), so it may cost you nothing more. The site itself cannot sign in with a subscription.

**The Google client.** In [Google Cloud](https://console.cloud.google.com/auth/overview), open **Google Auth Platform** and fill in **Branding**. Under **Audience**, add your own Google account as a test user: while the app is in Testing, only listed test users can sign in. Then, under **Clients**, create an OAuth client of type Web application. Under **Authorized redirect URIs**, add `http://localhost:3001/api/auth/google/callback`, the address `pnpm dev` signs you in at. [Put it online](#5-put-it-online) adds the one for your site. Copy the client's ID and secret into `.env.local`.

#### The tools

```bash
xcode-select --install
brew install ffmpeg whisper.cpp yt-dlp
```

- `ffmpeg` cuts and measures the audio.
- `whisper.cpp` turns speech into captions, on your Mac.
- `yt-dlp` fetches YouTube's captions, to check whisper's when you [add an episode](#4-add-your-first-episode). Optional.

The whisper model is 1.6 GB, and Homebrew does not install it:

```bash
mkdir -p ~/.whisper-models
curl -L -o ~/.whisper-models/ggml-large-v3-turbo.bin \
  https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin
```

### 3. Run it on your computer

Do not fork this repository: a fork of a public repository is always public, and your copy will hold your episodes' captions. Clone it, and when you [put it online](#5-put-it-online), push it to a private repository of your own, which Vercel and the nightly job run from.

```bash
git remote rename origin upstream  # this repository, to pull later changes from
pnpm install
pnpm dev                           # http://localhost:3001
```

If you set up Neon, create its tables:

```bash
node --env-file=.env.local scripts/db-migrate.ts
```

Run it again whenever you pull a new version of Voxbatim, before you push that version to your site.

The site runs at `localhost:3001`, and Google signs you in only there. Keep port 3001 if you can: Google sign-in, the scripts and the tests all expect it. To use another, ask your AI to change it everywhere, and use that port in the Google step.

### 4. Add your first episode

Open `claude` in this folder, trust it, and give the add-episode skill the episode's Apple Podcasts link:

> /add-episode https://podcasts.apple.com/…?i=…

Saying "Add this episode" with the link works too. It downloads the audio, transcribes it, cuts the ads, uploads the audio to R2, times every word, checks the captions, translates, runs the tests and commits. When it is done, Claude Code sums up what it did and anything it could not settle. [`.claude/settings.json`](.claude/settings.json) lets it run the repository's own scripts without asking. Claude Code now starts in auto mode, where a classifier decides the other commands. In Manual mode it may still ask a few times, for a command it makes up along the way, such as a network check.

<details>
<summary><b>How the captions are checked</b></summary>

[whisper.cpp](https://github.com/ggml-org/whisper.cpp) writes the captions on your Mac. Now and then it hears a word as another that sounds alike. So every new episode is compared with two other speech recognizers:

- **Apple Podcasts' own transcript**, fetched by [a script](scripts/apple-transcript.ts).
- **YouTube's automatic captions**, when the episode is on YouTube too. [yt-dlp](https://github.com/yt-dlp/yt-dlp) fetches them. Without it, only Apple's transcript is compared.

Claude reads every line in context, with what YouTube and Apple heard wherever they differ. It corrects misheard words and the spelling of names. Where YouTube and Apple both heard the same other words, it takes their reading, unless that makes no sense there. Then words whisper dropped are put back: where Apple heard words, whisper wrote nothing and the audio is not silent. Only then is the episode translated.

To check an episode that is already live, ask your AI to fix its captions. Then Claude also reads each line beside its translation, because a translation that disagrees with the English often means the English was misheard.

</details>

**Apple's transcript.** [The script](scripts/apple-transcript.ts) that fetches it uses private macOS frameworks and not a public API, so it may break with any update. Apple's [terms](https://www.apple.com/legal/internet-services/itunes/us/terms.html) cover Apple Podcasts and do not allow copying its content with automated tools, so you use it at your own risk. To go without it, ask your AI to take that step out. Without it an episode can still be added, but no sponsor read is cut, and words whisper dropped are not put back. If Claude Code says its helper did not compile, your Xcode is older than macOS: update it, or run `xcode-select --install`.

**Keep your copy private.** Captions, translations and covers belong to the shows you listen to, so put a copy that holds episodes in a private repository. That does not make your site private: anyone who has its address can read the captions and play the audio without signing in. Only what you save is behind sign-in. The site asks search engines not to list it, so keep the address to yourself.

### 5. Put it online

1. Create a private GitHub repository under your own account, push your copy to it, and [import it in Vercel](https://vercel.com/docs/git#deploying-a-git-repository). The free Hobby plan is enough, but it cannot deploy a private repository that a GitHub organization owns. If the repository is not in Vercel's list, [give Vercel's GitHub App access to it](https://vercel.com/docs/git/vercel-for-github#grant-the-vercel-github-app-access-to-the-repository). If you already have a database, leave Neon under **Optional Integrations** alone.

   ```bash
   git remote add origin <your repository>
   git push -u origin main
   ```

2. In Vercel, add the variables you filled in, except the `R2_*` ones, `NEXT_PUBLIC_DEV_LAN_HOST` and `DEV_LAN_SIGN_IN`. They reach only new deployments, so then **Redeploy** the latest one from the **Deployments** tab.
3. In Google Cloud, open the same OAuth client and add `https://<your domain>/api/auth/google/callback` under **Authorized redirect URIs**. `<your domain>` is the address your site opens at, such as `<project name>.vercel.app`. Vercel adds a suffix when the name is taken.
4. In `.env.local`, set `NEXT_PUBLIC_SITE_ORIGIN` to `https://<your domain>`. Links you share from your computer use it, and after adding an episode the script uses it to check that the site has it. Vercel can leave it unset.

Every push to `main` deploys. GitHub Actions runs the type check, lint, tests and a build on it too.

### 6. Run the AI mentor automatically every night

[`mentor-daily.yml`](.github/workflows/mentor-daily.yml) runs on GitHub Actions with your Claude subscription. Vercel's cron starts it, because GitHub's own schedule can run hours late.

| Where | Add |
|---|---|
| GitHub repository, **Settings → Secrets and variables → Actions** | `CLAUDE_CODE_OAUTH_TOKEN`: from `claude setup-token`<br>`DATABASE_URL`: the same database as Vercel's<br>the three `VAPID` values, for notifications |
| Vercel | `CRON_SECRET`: from `openssl rand -hex 32`<br>`GITHUB_DISPATCH_TOKEN`: a fine-grained GitHub token. Choose **Only select repositories**, this repository, and **Actions: Read and write**. Note its expiry date: the nightly job stops when it expires. |

Then **Redeploy** in Vercel, as in [Put it online](#5-put-it-online). To try it now, open **Actions → Mentor daily → Run workflow** in your repository and run it as it is. It worked when **Records** shows yesterday's summary.

### 7. Add it to your Home Screen

This is how I use it: full screen, like an app, and the only way to get notifications on an iPad or iPhone. Open your site in Safari and follow Apple's guide: [Turn a website into an app in Safari on iPad](https://support.apple.com/guide/ipad/open-as-web-app-ipad8f1f7a29/ipados). Then sign in, open the account menu and turn on **Notifications**.

<details>
<summary><b>Optional: open the dev site on your iPad</b></summary>

A browser gives a page the microphone only over https, so shadowing needs this:

1. `scutil --get LocalHostName` prints your Mac's name, say `my-mac`. In `.env.local`, set `NEXT_PUBLIC_DEV_LAN_HOST=my-mac.local`.
2. Make a certificate for it:

   ```bash
   brew install mkcert && mkcert -install
   mkdir -p ~/.config/voxbatim-dev-cert
   mkcert -key-file ~/.config/voxbatim-dev-cert/key.pem -cert-file ~/.config/voxbatim-dev-cert/cert.pem my-mac.local localhost
   ```

3. AirDrop `rootCA.pem`, in the folder `mkcert -CAROOT` prints, to the iPad (never `rootCA-key.pem` beside it). Install it in Settings > General > VPN & Device Management, then turn on full trust for it in Settings > General > About > Certificate Trust Settings.
4. Stop any `pnpm dev` already running: started without these flags, it serves a certificate for `localhost` only. Start the site with the certificate, then open `https://my-mac.local:3001` on an iPad on the same Wi-Fi:

   ```bash
   pnpm dev --experimental-https --experimental-https-key ~/.config/voxbatim-dev-cert/key.pem --experimental-https-cert ~/.config/voxbatim-dev-cert/cert.pem
   ```

Google cannot sign you in at that address. `DEV_LAN_SIGN_IN=1` in `.env.local` signs it in as the account you last used at `localhost:3001`, and so does it for anyone else on your network.

</details>

## Make it yours

Tell your AI what you want. [CLAUDE.md](CLAUDE.md) and [`claude-config/`](claude-config) hold the rules and skills it works by, and [GLOSSARY.md](GLOSSARY.md) explains the terms.

You can change these at any time:

| What | Where | What it changes |
|---|---|---|
| **Your goal**: what you are learning English for | In the app, open the AI mentor. It asks the first time; change it later in its **⋯** menu. | The setting of the example sentences in follow-up answers, and which lines your weekly practice picks first. Not what is due for review or how you are graded. |
| **How an episode is picked** | [`.claude/routine/context.md`](.claude/routine/context.md), a template to fill in | Only the three episodes you are offered each evening. |
| **The shows to pick from** | [`.claude/routine/shows.json`](.claude/routine/shows.json). These are mine. | Only those evening offers. Any other show still works by its link. |
| **Who can sign in** | `AUTH_ALLOWED_EMAILS` | Everyone on the list uses your API key and, if you [run the AI mentor every night](#6-run-the-ai-mentor-automatically-every-night), your Claude subscription. A subscription is [for your own use](https://code.claude.com/docs/en/legal-and-compliance), so if the nightly job is on, list only your own accounts. Take someone off and they are signed out; what they saved stays. |
| **How to sign in** | Ask your AI. I use Google; GitHub, X or anything else works too. | Change it before you save much: a new way to sign in starts an empty account. |
| **Which AI it runs on** | Ask your AI. The scripts and the nightly job run Claude Code, through [`claude-cli.ts`](scripts/lib/claude-cli.ts); the AI mentor on the site calls the Claude API, in [`mentor-model.ts`](src/lib/mentor-model.ts). | As it is, it runs only on Claude, and I have tested the prompts only there. |

The rules live in `claude-config/` because Claude Code [protects `.claude/`](https://code.claude.com/docs/en/permission-modes#protected-paths): it asks you before every write there, or in auto mode has a classifier decide. `.claude/` already links to each file; when your AI adds one, it adds the link.

## My personal preferences

This is my own routine, for reference. Keep what suits you.

### Every evening, three episodes to pick from

The Claude desktop app can run a prompt by itself at a set time every day: a [scheduled task](https://code.claude.com/docs/en/desktop-scheduled-tasks). Mine runs `./scripts/routine/new-episode.sh` every evening, without a link. The script starts a Claude session in [tmux](https://github.com/tmux/tmux), which keeps it running by itself, and does not start without tmux. The session offers me three episodes, and I pick one from my phone through [Remote Control](https://code.claude.com/docs/en/remote-control). Then it adds that episode the same way as in [Add your first episode](#4-add-your-first-episode). It never stops to ask for permission, so it may run any shell command: read [its prompt](.claude/routine/local-task-prompt.md) first. Its report is in `routine/new-episode/`. Before the first night, fill in `.claude/routine/context.md` and replace `.claude/routine/shows.json` with your shows.

1. `brew install tmux`, then run `claude` once in this folder and answer **Yes, I trust this folder**. Until you do, the session waits at that question and nothing runs. On your phone, install the Claude app, sign in with the same account and allow its notifications. Then run `/config` in `claude` and turn on **Push when Claude decides**. Todoist is optional: connect it with its plugin ([Use Todoist in Claude Code](https://www.todoist.com/help/todoist/todoist-and-ai/use-todoist-in-claude-code-b1USJ4HB3)), and a night that gets stuck leaves me a reminder for the next morning. Without it the night still finishes, and its notification says "no reminder".
2. In the desktop app, open **Code**, then **Scheduled**, then **New task**. Turn on **Only on this computer**, choose this folder and a time, and use this prompt:

   ```text
   In this repository, do one thing: run ./scripts/routine/new-episode.sh, then tell me its output in one sentence. Do not pick episodes yourself. If it fails, give me the error verbatim, and do not retry or do it another way.
   ```

3. Click **Run now** once and allow what it asks for. Later runs ask for nothing. The task runs only while the app is open and the Mac is awake.
4. `./scripts/routine/new-episode.sh --probe` tests the connection to your phone without adding anything. Your phone gets a notification, and `routine/probes/<time>.txt` lists what each step returned.

### How the three are picked

[`candidates.ts`](scripts/routine/candidates.ts) lists recent episodes of my [shows](.claude/routine/shows.json). It drops what I already have, the show of my latest episode, anything older than 60 days, anything outside 20 to 120 minutes, and anything offered on three nights that I never picked. The session picks three of the rest by my own `context.md`. These are its points:

- **Topics close to my goals**: AI and building software, product thinking, how people experience software. Best of all where they meet: engineers who think about product.
- **Clear, natural conversation at a moderate pace**, good for shadowing. No crosstalk, music-heavy shows or scripted narration.
- **An accent I can follow well enough to shadow.** For now, American is the easiest for me.
- **The shorter of two that fit equally well.** Adding an episode costs time and tokens by its length, and I read and shadow only some of its sentences.
- **At least two of the three from my core shows**, the ones marked `core` in shows.json.

An episode I never want to see again goes into [`declined.json`](.claude/routine/declined.json), and candidates.ts never offers it again. An entry looks like this, with a made-up show:

```json
{ "trackId": "1000000000001", "show": "Example Show", "title": "Episode 1: An example title", "declinedAt": "2026-11-23" }
```

## License

Copyright (C) 2026 Holybasil

[AGPL-3.0](LICENSE). Use it, change it and run it for yourself as you like. If you let others use a changed version, over a network too, offer them its source under the same license.

The podcast covers, names and photos of people in the screenshots belong to their owners and are not covered by this license.
