# WordPress Studio chat experience

Product audit and proposed delivery plan · December 12, 2026 · Reviewed against `a8570f540`

**Fix the order of the conversation and the reliability of decisions first.** A correction currently moves above the reply that prompted it. A failed approval can look accepted. These failures make it hard to tell what the agent knew or had permission to do. Once the transcript is trustworthy, make sending feel immediate and let people work directly with the images they see.

## What worked and what broke

WordPress Studio already supports editable, reorderable queues, paused recovery, steering, replies with source navigation, branching, grouped questions and image choices. Preserve these features. The gaps show up when people switch between them mid-task.

| Priority | What happens today                                                                                                                                                                                                                                  | User impact                                                                                                        |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| P0       | Steering from the queue or composer puts the correction above earlier assistant text. Two rapid steers stay ordered relative to each other but both jump backward. The misplaced message survived stopping the simulated run.                       | A reader can mistake earlier work for a response to the correction.                                                |
| P0       | With an empty queue, sending “Change the footer too” while a decision is pending submitted a skipped answer. With three messages queued, the same draft left the decision open. This also affected a confirmation. Skipping did not grant approval. | The queue length silently decides what Enter means.                                                                |
| P0       | When the simulated connector rejected an approval, the chat returned to Waiting. The card retained a checkmark beside Approve, with both buttons gone.                                                                                              | The user cannot tell whether the decision arrived or retry it from that card.                                      |
| P1       | Starting to type replaces Stop with a plain up arrow. Steer is available through a shortcut tooltip or a queued row. Even a paused, idle queue labels individual actions Steer.                                                                     | A correction takes extra discovery. A queued task and a change of direction look alike.                            |
| P1       | Existing sessions insert an optimistic prompt. A first site message clears the composer while session creation, model setup, session loading and run startup happen before navigation.                                                              | The first interaction has the most opportunities for a silent delay. A failed send can compete with a newer draft. |
| P1       | A pasted set of three images arrived in the right order as three 96 px squares stacked vertically. A desktop and mobile screenshot pair filled more than two viewport heights in the sample. Replying to an image-only upload showed its filename.  | Comparing variants and asking about one specific screenshot take unnecessary work.                                 |
| P1       | Question choices show letter keys while Keyboard shortcuts says 1–9. Option descriptions supplied by the agent are absent from the card. A three-question batch has no progress count.                                                              | People choose without seeing the tradeoffs or how much is left.                                                    |

## What to borrow

- [Codex](https://developers.openai.com/blog/mastering-codex-remote-for-engineering) separates the next task from a correction to the current task and lets people choose the default. [Cursor](https://cursor.com/changelog/1-4) documents steering at a useful step boundary. Keep Queue as the initial choice for site edits. Explain when the agent can act on a steer.
- [Claude Code on the web](https://code.claude.com/docs/en/claude-code-on-the-web) allows taking back unread input. Keep WordPress Studio’s stronger editing and reordering controls. Mark the point at which an item can no longer be changed.
- [Claude’s Agent SDK](https://code.claude.com/docs/en/agent-sdk/user-input) treats clarification as a structured exchange. [Codex’s approval protocol](https://developers.openai.com/codex/app-server/#approvals) distinguishes a decision from the outcome of the action. Keep a clear record of both.
- [ChatGPT](https://help.openai.com/en/articles/8400551-chatgpt-image-inputs-faq) supports adding visual context through the picker, drag and drop, paste and later turns. WordPress Studio can make this particularly useful by letting someone reply directly to the mobile screenshot of their own site.

These are documented interaction patterns. The recommendations below reflect the WordPress Studio workflow. No cross-product latency or model-quality comparison was run.

## Phase 1 · Correct ordering and decisions

Ship two independent fixes with failing regression tests first.

### 1A · Keep steering in sequence

In the [transcript builder](../../apps/ui/src/features/chats/session-view/conversation/transcript-items.ts), a normal prompt starts a turn. A steer belongs inside it. The final grouping extracts every user row and puts them all before the activity. Only lift the opening prompt and its annotation rows out of the activity. Preserve each subsequent user row as a visible section in the activity at its original entry position. Update the trace's persistent sections, speaker alignment, message actions and grouping together.

Example of the required order, with one running indicator and one elapsed time for the whole turn:

1. User asks to simplify the homepage.
2. Agent explains the navigation change and shows a screenshot.
3. User steers with “Keep the existing navigation.”
4. Agent responds to the correction.
5. The next queued task starts only after this turn completes successfully.

Use session entry order and the existing input ID for reconciliation. Keep a pending steer in its original queue position with “Steering…” until the runtime accepts it. The CLI records it when the agent receives the user message. Render it once there. An HTTP response alone must not cause a disappearing bubble while the event is in flight. If delivery fails definitively, keep it queued and explain the fallback. If delivery is uncertain, reconcile before retrying. Preserve direct replies, attachment order, grouped notes and distinct IDs for repeated text. Do not manufacture extra turns, timers or checkpoints.

**Acceptance.** Assert visible DOM order before and after delivery, during the following stream, after collapsing tools, on stop, and from reloaded session entries. Cover two rapid steers, reordered queue items, image-only input, identical corrections, acknowledgements arriving before or after the event, and a run ending mid-steer. Verify the original prompt and correction each remain independently addressable.

### 1B · Keep questions and approvals explicit

Remove the queue-length-dependent dismissal in [the run hook](../../apps/ui/src/data/agent-runs/use-agent-run.ts). A normal draft always queues behind an unresolved decision. Disable steering until the run can accept guidance again. Show an inline answer field only when the user selects a free-text option supplied by the agent. Offer Skip explicitly for questions. For confirmations, show Decline and Approve in the same bubble as the action details. When the user checks “Switch this chat to ‘Approve for me’”, change the button to “Approve for this chat” and save the chat preference only after approval succeeds. The target site, action and consequences stay visible. Only an explicit approval control grants approval.

In [the run provider](../../apps/ui/src/data/agent-runs/provider.tsx), separate draft choices, sending and acknowledged answers. Today a cached selected label can survive a failed dispatch. Restore the editable batch and all draft answers on a definite failure. For an uncertain result, recheck the active request before enabling retry. Identify decisions by run and request, including repeated headings. Preserve compatibility with existing question-text keyed answers. Send only the chosen option label. Follow-up instructions go through the composer so typing “Approve” can never grant permission.

**Acceptance.** Repeat with zero and several queued messages, a busy composer, a reconnected session and two cards with the same title. Test double activation, failed then retried approval, a stale response after a new question, stop and decline. Never show approval as proof the site was changed. A successful action, failed action and declined action must be distinguishable.

## Phase 2 · Make sending predictable

### Settings and controls

Use the existing **Settings → General → Chat** group. Keep it visible when confirmations are unavailable. Gate each row independently.

| Setting                    | Default          | Behavior                                                                                                                                                                                                                                   |
| -------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| While the agent is working | Queue            | Queue starts the next turn. Steer asks the agent to adjust at its next opportunity. The choice applies to future composer submissions across chats.                                                                                        |
| Send annotations together  | On               | Move the existing switch from Interface and preserve its value. Batch notes in the composer. A note sent directly from the preview still queues during work. An explicit composer submission with notes uses the selected delivery action. |
| Confirming changes         | Ask for approval | Keep the current rules, existing choices and per-chat override. A change to follow-up behavior never changes permissions.                                                                                                                  |

Add optional `followUpBehavior: 'queue' | 'steer'` to shared user preferences through the existing config store and both connectors. Default to Queue for missing values. Offer the preference only where the host can save it and supports steering. Never rewrite a saved choice because one run cannot steer. Preserve settings search, command shortcuts and existing setting IDs. Update the keyboard guide and user docs. Keep provider, model and effort defaults unchanged until task success, cost and latency are measured together.

- While the agent works, show **Stop** in the empty composer. A draft replaces it with a single send arrow. Enter and the arrow use the saved preference. The tooltip shows the current action and Cmd/Ctrl+Enter for the alternative when available. Esc stops the response without clearing the draft. Shift+Enter adds a line. Draft editing still means Save or Cancel.
- Start with the messages themselves. Announce the count to screen readers and show up to three rows before scrolling. Preserve drag and keyboard reordering. Paused queues offer **Resume queue** for the list and **Send now** for one item. Keep these usable with a draft. Stopping pauses delivery. Reopening a saved queue requires explicit resumption. Surface a persistence failure so users know which items are only in memory.

### Send motion and reading position

Give each local send an ID before starting asynchronous work, including before creating a chat. Render the text, reply and attachments together immediately. Animate that same group from the composer to its final position using a short transform and opacity transition with design-system timing. Preserve identity through navigation and acknowledgement. A queue action moves into the queue. A delivered steer appears in sequence without replaying the original send animation.

For a deliberate new turn, position the prompt near the top with a small amount of prior context and space for the answer. Keep the beginning readable when the answer grows past the viewport. A jump-to-latest control resumes following. Never pull someone away from a previous message for an automatic queue dispatch, screenshot decode or background event. Cancel motion on manual scroll and skip it for reduced motion, hydration and history navigation.

On a failed send, retain a single failed item with Retry and Edit. Keep any newer composer draft separate, including its files and reply. Retry reconciles the original ID before resubmitting.

## Phase 3 · Make questions, images and replies useful together

- **Questions.** Show “1 of 3”, short option explanations, Back and explicit Skip. Single choices advance, multiple choices use Next, and a batch ends with a reviewable Send answers action. Keep selections when moving back. Show a compact answer summary afterward. Use the displayed letter keys only while focus is in the choices. Bring offscreen decisions to attention with a jump control without stealing focus from typing.
- **Incoming and outgoing images.** Keep the four-image, 5 MB each and 12 MB total limits. Build on STU-3019’s pending-attachment work when it lands. Reserve ordered slots on paste, drop and selection. Show preparation, cancel and retry per item. Prevent partial submission. Keep image-only messages free of fallback prompt text.
- **Comparison.** Show a single preview or a slightly fanned stack. Announce the image count to screen readers and show the current position and total in the full-size viewer. Group only consecutive images from the same message or artifact. Preserve each annotation’s association and intervening text. Reserve space before decode. Show device labels when provided. Adapt the existing question image viewer for zoom, previous/next, keyboard navigation, Save, close and focus return. Keep the full screenshot uncropped in the viewer.
- **Replies.** Offer Reply on each completed message, selected passage and individual image. Use the artifact’s stable ID and widget position to locate screenshots across streaming and reload. Keep the existing reply reference and add the selected image as one visible attachment through the normal validation path. Count it once against limits. If unavailable, offer a clearly labeled text-only reference. Never fetch arbitrary remote images for resubmission. Preserve draft, source highlight and a return-to-reply action. Make every control accessible on touch and keyboard.

## Measurement and release checks

The audit used Playwright Chromium with the real React components and an in-memory connector, including light and dark views and a 390 px viewport. The queue fixture simulates delivery. For the decision tests, the fixture emitted a question or confirmation and recorded or rejected the answer. No provider, production account or live site was involved.

On the Mac mini, 21 text submissions into an active sample queue took **19.1 ms median and 23 ms p95** from Enter to the first animation frame after the new row entered the DOM. This measures local rendering readiness. It excludes paint completion, network and model time. Six existing suites passed all 106 tests. The above failures require new coverage.

| Check                          | Release criterion                                                                                                                                                                                                                                                                                                                            |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Responsiveness                 | Measure cold first send, warm send, queue, steer acknowledgement, first visible assistant text and full completion separately. Target p95 under 100 ms to visible local feedback on the same machine, including with simulated two-second host latency.                                                                                      |
| Streaming                      | Replay 500 messages, lengthy Markdown, tool output, multiple images and rapid corrections. Profile typing and scrolling during the stream. Preserve frame batching, stable Markdown blocks and cached media. Investigate observed ResizeObserver warnings and avoid scanning every anchor on each update if profiling confirms it is costly. |
| Visual and accessible behavior | Check a narrow chat panel and full window, light and dark, reduced motion, keyboard, touch and screen reader announcements. Confirm no duplicate bubbles, stolen focus or scroll jumps. Capture both themes before and after each visual change.                                                                                             |
| Compatibility                  | Exercise Desktop, `studio ui`, and current and older cloud servers. Confirm unsupported actions stay hidden. Reopen saved chats and queues. Test failures before and after acknowledgement.                                                                                                                                                  |
| Engineering                    | Run focused real-provider UI tests with the fake connector, transcript and connector tests, lint and format changed files, and run typecheck. Build the CLI with the UI before manual verification. Run affected agent evals when agent-facing behavior changes, including questionnaire and screenshot cases where relevant.                |

Ship ordering and decision recovery independently, then follow-up controls, motion, question polish and media replies in separate reviews. Keep the sample pages for repeatable checks. Collect local timing traces without prompt text, screenshots or site content.
