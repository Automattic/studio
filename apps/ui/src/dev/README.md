# Playground pages

Development pages that render real components with sample data on the in-memory connector, with no Studio backend, so you can iterate on a design without driving the app into each state. They are Vite entries outside the Desktop and `studio ui` builds.

```bash
npm -w @studio/ui run playground
```

It opens http://localhost:5300, which links to each page:

- `/chat.html`: the chat transcript in every state: Markdown, tool calls with results, diffs and errors, a running turn, streaming, pending and answered questions, the image picker, screenshots, annotations and the error markers. Samples are in `chat-samples.ts`. Use `/chat.html?bot-status=1` to review composer status for working, waiting, needs you, offline, or several bots in both themes. Use `/chat.html?bot-routing=1` to review the settings for when a bot answers, and who the composer says a reply goes to.
- `/chat.html?bot-steps=1`: a site bot’s completed and running steps, including a failed step whose details are withheld. Try all three visibility settings, or add `&before=1` to compare the answers-only layout before this feature.
- `/animation.html`: the preview loading animation, active, still, easing and the selection wave.

Each page shows light and dark side by side, or one scheme from the header. To add a page, add `<name>.html` next to `index.html`, an entry here that imports the theme CSS first and calls `renderPlayground`, a link in `playground.html`, and the entry to `knip.json`.

- `/annotate-tip.html`: accent feature announcements and a two-step walkthrough, with optional badges and footer actions in light and dark. Use `?side=top|right|bottom|left` to check directional motion.
- `/update-preview.html`: app update failure, dismissal, retry, download, and restart states. Use `?scheme=dark` for dark mode, `?result=error` for a failed retry, `?state=ready` to start with a downloaded update, or `?state=available` for one that waits for a click to download.
- `/email-preview.html`: the email log loading skeleton, empty state, multiple selectable sample emails, and loading error. Use `?state=skeleton`, `?state=empty`, `?state=multiple`, or `?state=error` to start in a particular state.
- `/sidebar-preview.html`: the real app shell with its sidebar held in loading. Use the links to switch to loaded rows or between light and dark mode.
  Add `&rows=30` for a scrolling sidebar or `&chat=long` for a sample conversation.
- `/tour.html`: the interactive tour in the actual app with sample data. Use `?stage=options` for the existing-site introduction, `?stage=workspace` for the composer, `&scheme=dark` for dark mode, `&host=browser` to omit annotation controls, `&account=connected` for WordPress.com, or `&provider=anthropic` for an API key. Reload to restart.
  Use `&site=running` to check that guidance pauses while annotating. Composer branches are available with `&credits=empty` or `&gate=email|payment|access|access-returning|blocked|offline|provider-error|quota-error` (WordPress.com gates require `&account=connected`).

Replay the tour with **Take a tour** in Help (Desktop) or command search. Searching **Tour guide** or **Getting started** also finds it. Replaying preserves Welcome, account setup, and interface preferences.

`chat-branching.html` opens completed turns with a Branch in new chat action and a parent marker. Add `?scheme=dark` or `?legacy=1` to review the older-host fallback. Branch creation is simulated in the in-memory connector.

- `/chat-replies.html` opens a sample chat about a homepage redesign. Scroll up for attachments, annotations, tool output, a retry and a branch. Approve or decline the draft change, then send a reply to see a simulated response. Refresh to reset the demo. Use `?scheme=dark` for dark mode, `?short=1` for the short reply example, or `?image=1` for an image-only message.

- `/chat-queue.html`: real queued messages, grouped annotations and an inline image, with simulated active work. Try drag or keyboard reordering, Steer, Stop/Resume, and editing with a separate draft. Enter queues by default. Cmd+Enter (Ctrl+Enter elsewhere) steers the composer draft. Use ?steer=1 to reverse the shortcuts, ?gallery=1 to try replying with a screenshot, or ?long=1 to add 500 sample messages. Use `?scheme=dark`, `?paused=1` or `?error=1`. No provider or real site is used.
