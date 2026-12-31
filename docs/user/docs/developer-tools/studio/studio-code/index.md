# WordPress Studio Code

WordPress Studio Code is the agent built into WordPress Studio. Describe what you want in the chat, and it builds and changes your site for you.

WordPress Studio Code creates themes and plugins, edits files, runs WP-CLI commands, creates previews, and publishes your site.

**Applies to:** the WordPress Studio desktop app and WordPress Studio CLI (`studio code`). The agent needs an AI provider. This can be WordPress.com, with a WordPress.com account and a payment method, or another provider such as a ChatGPT plan, a Claude subscription, or your own API key.

## Before you start

- <span id="getting-started"></span>An AI provider. To use WordPress.com AI credits, log in with your WordPress.com account and [add a payment method on WordPress.com](https://wordpress.com/me/purchases/add-payment-method), which is required to prevent abuse. The account’s email address must be verified. To use another provider instead, see [AI providers](https://wordpress.studio/docs/studio-code/#ai-providers).
- For the terminal only: [WordPress Studio CLI](https://wordpress.studio/docs/cli/#installation), or Node.js to run it with `npx`.

## Start a chat in the desktop app

1.  <span id="wordpress-studio-code-in-wordpress-studio-desktop"></span>In the sidebar, select a site, or [add a new site](https://wordpress.studio/docs/sites/).
2.  Type your request in the composer at the bottom of the chat, next to the site preview.
3.  Send the message.

The agent replies in the chat and makes the changes in your site. When a reply changes the site, the site preview reloads once the reply ends, so it shows the result. If you haven’t connected an AI provider yet, the composer shows “No AI provider connected.” Click **Connect** to open **Settings → Models**.

![The WordPress Studio window with a site selected: the sidebar, a WordPress Studio Code chat polishing the site’s home page, and the site preview beside it.](../../../../screenshots/images/workspace-chat.webp)

## Start a chat in the terminal

<span id="wordpress-studio-code-in-wordpress-studio-cli"></span>If the WordPress Studio app is installed with the [CLI turned on](https://wordpress.studio/docs/cli/#installation), run:

```bash
studio code
```

Otherwise, run it with `npx`:

```bash
npx wp-studio@latest code
```

Or install it globally:

```bash
npm i -g wp-studio@latest
studio code
```

Press ↓ to work in your local WordPress Studio sites, or ↓ and then → to work in your WordPress.com or Jetpack-connected sites.

### Log in to WordPress.com from the terminal

1.  <span id="connect-to-wordpresscom"></span>Run `studio code`.
2.  Type `/login` in the chat.
3.  In the browser window that opens, log in to your WordPress.com account.
4.  Approve the connection.
5.  Paste the authorization token into the terminal.

To use another AI provider instead, type `/connect` and choose one. In the desktop app, log in from the [account menu](https://wordpress.studio/docs/#connect-to-wordpresscom) or connect a provider in **Settings → Models**.

## Describe what you want

<span id="using-wordpress-studio-code"></span><span id="example-workflows"></span>Type your request in your own words. The agent creates files, runs commands, and changes your site. Here are some examples:

- **Create a site and customize it:** “Create a new WordPress site called ‘My Portfolio’ with PHP 8.3.” “Build a minimal portfolio theme with a dark color scheme.” “Add a homepage with a hero section and project grid.”
- **Set up a site your way:** “Create a site on WordPress 6.7 and PHP 8.3.” “Create a site from this Blueprint: https://example.com/blueprint.json.” “Switch this site to PHP 8.4 and turn on the debug log.”
- **Share your work:** “Create a preview so I can share this with my client.” “Update the preview with my latest changes.”
- **Publish your work:** “Publish ‘My Portfolio’ site to examplesite.com.”
- **Get a domain:** “Find a domain for my bakery site.” The agent suggests available names with their prices, and you complete the purchase at WordPress.com checkout in your browser. See [Get a domain](https://wordpress.studio/docs/cli/#get-a-domain).

The agent can read and write files in your site directory, run WP-CLI commands, take screenshots of your site, create sites (on the WordPress and PHP versions you ask for, or from a Blueprint), change a site’s settings the way `studio site set` does, and publish changes to a connected site on WordPress.com or to another [hosting provider](https://wordpress.studio/docs/sync/#hosting-providers) such as Spacefast. Before it deletes or replaces work you didn’t ask it to, it asks you to [approve the action](https://wordpress.studio/docs/studio-code/#approve-actions-before-they-run). The agent’s own browser, which it uses for screenshots, design checks, and audits, opens only web pages and your WordPress Studio sites, not files or other local addresses. It signs in to a WordPress Studio site when a page needs a login, such as a WP Admin screen, and waits when a public page shows a browser check first. After the agent builds a site, it suggests a performance audit and an SEO audit. WordPress Studio Code does not read or edit WordPress Studio’s settings folder (`~/.studio`, except `tmp`, `skills`, and `knowledge`), where sign-ins and API keys are stored.

To give the agent instructions for every new chat, across all your sites, add them under **Instructions for new chats** in **Settings → Instructions** in the desktop app, and keep **Use custom instructions** turned on. For example: “Always answer in French. My sites are for restaurants.” A site’s own instruction files, such as `AGENTS.md`, are listed on the **Instructions** page of that site’s settings.

### Designing a site

When you ask the agent to build a site, it first offers four looks, then four layouts shown in the look you picked. It skips these questions when your request already describes a design. Your choice is saved as `DESIGN.md` in the site’s root folder, and later chats and other coding agents follow it. Fonts chosen in `DESIGN.md` are self-hosted on the site.

![WordPress Studio Code asking “Which look should I build?” for a slow-fashion journal called Moire, with four looks drawn as design boards (Dia journal, Quiet linen, Monochrome atelier, and Deep wool), Show other options, and the Skip and Done buttons.](../../../../screenshots/images/design-looks.webp)

To review the design system, click **New tab** (**+**) above the site preview and choose **Design System**. It shows the colors, type scale, spacing and corners, components, and guidelines from `DESIGN.md`. You can also choose **Tools → Design System** from the site menu, or click the link when the agent mentions the design system in a chat.

If the theme’s `theme.json` no longer matches `DESIGN.md`, WordPress Studio lists each difference. Choose **Use DESIGN.md** or **Keep theme.json** for each one, or **Apply all from DESIGN.md**.

![The Design System view in the site preview of the Moire journal: its name and tagline, Poppins type styles, and a dark brown, golden yellow, and pale yellow color palette, with a note that theme.json matches DESIGN.md.](../../../../screenshots/images/design-system.webp)

In the desktop app, the agent also shows its options as rendered previews when you ask for choices of something visual on a site you already have, such as “Show me a few heading fonts” or “Try other colors”. Fonts and colors are previewed on one of the site’s own pages, so you judge them in place. The previews don’t change the site: the agent applies the option you pick to the site’s styles and updates `DESIGN.md`. In the terminal, the agent describes the options in text instead.

The agent can also make images for your site. See [Image generation in WordPress Studio Code](https://wordpress.studio/docs/studio-code/image-generation/).

### Add files and images

- <span id="uploads"></span>**Desktop:** drag files into the chat, paste them, or click **+** in the composer and choose **Add files**. You can also drag an image from a web page in your browser into the chat. To attach a screenshot of the site preview, choose **Take screenshot** from **Browser options** above the preview.
- **Terminal:** drag files into the chat, or point to a local file or folder.

When you send images in a site’s chat, WordPress Studio adds them to that site’s **Media Library**. This includes screenshots and reference images you attach. On a live site, anyone with the image URL may be able to view it.

In the desktop app, you can keep typing while a file loads. If you send before it’s ready, the message goes out once every attachment has finished loading. To drop a file that’s still loading, click the close button on its chip.

The Fast tier reads text only. To send an image, choose Balanced or Strong, or another provider’s model, first.

### Send messages while the agent is working

You don’t have to wait for a reply to end before you write the next message.

- **Desktop** — By default, pressing Enter or clicking the send arrow adds your message to the queue above the composer. Messages run in order as each reply finishes. Under **Settings → General → Chat → While the agent is working**, choose **Queue** or **Steer** as the default. Use ⌘Enter (Ctrl+Enter on Windows and Linux) for the other action. Shift+Enter adds a line.
- **Terminal:** type the message and press Enter. Queued messages show under **Up next**.

To change direction during a reply, steer the agent. It can act on your correction at its next opportunity.

- **Desktop** — Click **Steer** beside a queued message. For a new message, use the send arrow if **Steer** is your default, or ⌘Enter (Ctrl+Enter on Windows and Linux) if **Queue** is your default. Press Esc while typing to stop the response and keep your draft.
- **Terminal:** press Ctrl+Enter.

In the desktop app, each queued message also has **Edit** (the pencil) and **Delete** (the trash can). **Edit** moves the message back into the composer; click **Save** to put it back in the queue or **Cancel** to leave it as it was. To change the order, drag a message, or focus its handle and press the Up and Down arrow keys.

If you stop a reply, or a reply ends with an error, the queue pauses and nothing more is sent. Click **Resume queue** or **Retry queue** to continue, or **Steer** to send one queued message. You can edit a failed message without losing a newer draft.

In the terminal, run `/queue` to manage the queue. Choose **Pause queue** or **Resume queue**, or pick a message and choose **Steer**, **Edit message**, **Move up**, **Move down**, or **Remove**. `/queue` followed by a message adds it to the queue, and `/queue pause` and `/queue resume` do the same as the menu.

When the agent is waiting for your answer to a question, pick one of its options to answer. To answer in your own words in the desktop app, choose the question’s open option, such as **Something else**, type your answer in the composer, and click **Send answer**. Any other message you send goes to the agent right away as a separate message, and the question is marked **Skipped**. If messages are already waiting in the queue, a new message joins them and the question stays open. To answer a question from earlier in the chat, such as one left open when you stopped the reply, pick its options: they’re placed in the composer as a reply to that question, ready to send. In the terminal, what you type answers the question on screen instead of joining the queue.

### Open links and save images from a chat

- **Links to your site:** while the site preview is open, a link in the chat to a page on that site opens in a new preview tab. Links to WP Admin pages sign you in. Links to other sites, including your other WordPress Studio sites, open in your browser, as does any link when the preview is hidden or you hold ⌘, Ctrl, Shift, or Alt as you click.
- **Images:** hover over an image the agent shows in the chat and click **Save image**. In the desktop app, you can also right-click an image and choose **Save Image As…**.

## Annotate the site preview

<span id="annotate"></span>Instead of describing which part of the page you mean, point at it. Annotate works on a local site’s preview and on the **Design System** board (including Global Styles) in the desktop app, and on the **Design System** board in `studio ui`. If the site is stopped, turning on Annotate starts it.

1.  Choose **Annotate** from **Browser options**, or click it in the address bar if it’s pinned. The annotation tools appear at the bottom of the preview: **Select** (V), **Draw** (D), and **Discard annotations** (the trash can).
2.  With **Select**, click an element in the preview (or a token on the Design System board), or drag to select an area. To point one note at several areas, hold ⌘ (Ctrl on Windows and Linux) and drag again for each extra area. With **Draw**, sketch on the page or Design System board. A numbered marker appears, with a note box beside the selection.
3.  Type your note in **Describe the change**.
4.  Click the checkmark or press Enter to add the note to the batch. The composer shows the collected notes as one attachment, such as “2 annotations”.
5.  Add more notes the same way.
6.  Send the message from the composer.

The agent gets your message and every note, each with the element or areas it points at. A selected area or a drawing also comes with a screenshot of that part of the page, including the drawing. A note with several areas sends one screenshot for each, and the note box shows them as thumbnails; to drop an area, click **Remove selected area** on its thumbnail.

You can also turn on Annotate from the composer’s **+** menu, or press ⇧⌘. (Ctrl+Shift+. on Windows and Linux). To add a reference image, paste or drop a PNG, JPEG, GIF, or WebP image into the note. Use Shift+Enter to start a new line.

![Two numbered markers on the wordmark and tagline. An open note on the photo reads “Swap in the wool close-up” with a checkmark on the right. The composer shows 2 annotations.](../../../../screenshots/images/annotate-note.webp)

![The WordPress Studio window with Annotate turned on above the site preview: two notes marked 1 and 2 on the page wait in the composer as 2 annotations, ready to send with a message.](../../../../screenshots/images/annotate-staged.webp)

### Edit, send, or discard notes

- **Edit a note:** click its marker, or the note in the composer’s list of annotations.
- **Delete a batched note:** open the list of annotations in the composer and click the trash can beside the note.
- **Send one note right away:** press ⌘Enter (Ctrl+Enter on Windows and Linux) in the note.
- **Send every note as soon as you finish it:** turn off **Send annotations together** in **Settings → General → Chat**. Click the send arrow or press Enter to send the note.
- **Discard an unfinished note:** press Esc, then choose **Discard** or press Esc again within one second. Choose **Cancel** to keep editing. Your other notes stay in the composer.
- **Leave annotation mode:** press Esc after adding a note. To leave with a note still in progress, click **Annotate** again. You can continue the note when you turn Annotate back on.
- **Delete every note and leave annotation mode:** click **Discard annotations**.

If the agent is still replying, a note sent directly from the preview waits in the queue. Notes staged in the composer follow your choice of **Queue** or **Steer**.

### Annotate limits

- Send screenshots of selected areas and drawings with a model that reads images, not Fast.
- You can add up to 100 notes before you send them.
- Annotate isn’t available for the **Database** view or for [live sites](https://wordpress.studio/docs/studio-code/#work-on-live-sites).
- In the `studio ui` browser app, you can annotate the **Design System** board, though not the site preview itself yet.

## Work on live sites

<span id="working-with-wordpresscom-sites"></span><span id="work-on-wordpresscom-sites"></span>The agent can change a hosted site directly, without a local copy. To add one to the sidebar, choose **Work on live site** for a WordPress.com or Pressable site, or for a site on your own server over SSH, in **Add site → Existing site**. See [Bring an existing website into WordPress Studio](https://wordpress.studio/docs/sync/#bring-an-existing-website-into-wordpress-studio).

A chat belongs to one site, local or live, and a live site keeps its own chats, separate from those of a local copy. In a live site’s chat:

- A **Live** label shows beside the site’s name (or **Staging** or **Development**), and the empty chat says “Edits here go live immediately.” The site preview shows the site’s own address.
- On an SSH site, and on a WordPress.com site with hosting features, the agent runs WP-CLI on the server with the site’s plugins and theme loaded, and reads and edits the site’s files there. It can build a whole site this way: scaffold a theme, generate images, take screenshots, and run the performance and SEO audits. It doesn’t run shell commands on the server or edit WordPress’s own files, such as `wp-admin/`, `wp-includes/`, and `wp-config.php`.
- A WordPress.com site without hosting features shows “This site needs hosting features.” above the composer. Click **Activate** to turn them on.
- On a Pressable site, the agent changes the site through the WordPress.com API instead, without WP-CLI or the site’s files.
- With **Ask for approval**, the agent [asks you first](https://wordpress.studio/docs/studio-code/#approve-actions-before-they-run) before a big change that visitors see at once, such as a new theme, a redesigned page, or edits to many posts, even when you asked for it. Small edits you asked for, such as a text fix or a new page, go ahead.
- The composer leaves out what only a local site has: **Start site**, **Stop site**, and **Annotate**. Checkpoints aren’t saved for live sites, so messages there have no **Restore to before this**.

In a chat on a local site, the agent can still reach your WordPress.com sites, so one chat can, for example, copy a live post into the local site. The agent [asks you first](https://wordpress.studio/docs/studio-code/#approve-actions-before-they-run) before it pulls a live site over a local one you didn’t ask it to replace.

### Chat with a site’s own agent

Some sites come with their own agent, such as a WordPress.com site’s agent, or a local site with a plugin that adds one through Agents API. For these sites, the composer has an **Agent** menu that lists **Studio** and each of the site’s agents by name. A new chat on a live site starts with the site’s first agent, and on a local site with **Studio**. A local site’s agents show while the site is running. Pick the agent before you send the first message: the choice stays with the chat. The model menu follows the agent you pick: it lists your models for **Studio**, and is hidden for a site agent that doesn’t offer a choice of models.

When the agent edits a block theme’s template, template part, or styles that you’ve customized in the WordPress Site Editor, it makes the change in your customized copy too, keeps your other edits, and tells you.

## Approve actions before they run

<span id="confirmations"></span>When the agent is about to delete or replace something you didn’t name yourself, it shows a confirmation card in the chat. The card names the action, what it acts on, and what it deletes or replaces. The agent decides when to ask, for example:

- An open-ended request, such as “clean up” or “free up space”, where it picks what to delete, on a site or elsewhere on your computer
- Publishing (pushing) or pulling when you didn’t name the remote site
- A change to a live site that goes beyond what you asked for
- A big change to a [live site](https://wordpress.studio/docs/studio-code/#work-on-live-sites) that visitors see at once, such as a new theme or a redesigned page, even when you asked for it

It doesn’t ask again for something you asked for in so many words, such as “Delete my site ‘Portfolio’”, or for the routine steps of building a site. Tell it not to ask, and it won’t.

If you click **Decline**, the agent doesn’t run the action and asks what you want to do instead. In the desktop app, you can also type a reply instead of choosing. In the terminal, press Esc to decline.

Agent apps connected through `studio mcp` don’t show these cards: they ask for approval in their own way. A `studio code --json` run you start yourself has no one to answer, so the agent declines each card at once, doesn’t run the action, and says so in its reply.

### Choose when the agent asks

<span id="auto"></span>**Confirming changes**, under **Chat** in **Settings → General**, sets when the agent asks in every chat:

- **Ask for approval** (the default): the agent asks before deleting or replacing work you didn’t specify, or making major changes to a live site.
- **Approve for me**: the agent acts without asking. It still asks before something that could do serious harm beyond a site, such as exposing passwords or keys, or changing files outside your sites in a way that could break your computer.

To choose differently for one chat:

- **Desktop:** click **+** in the composer and choose **Changes: Approve for me** or **Changes: Ask for approval** (the menu shows the one the chat isn’t using), or type `/auto`. You can also search for it in the command palette. A notification confirms which one the chat now uses.
- **Terminal:** run `/auto` to switch the chat between **Ask** and **Auto**, the terminal’s names for the same two choices. **Auto** shows below the composer while it’s on. Run `/auto` again to switch back.

A chat you haven’t switched follows **Confirming changes**, which is one setting for the desktop app, the `studio ui` browser app, and the terminal.

## Choose a model tier

<span id="ai-model-tiers"></span>With WordPress.com, you choose a tier instead of a model by name:

| Tier         | Use it for                                      |
| ------------ | ----------------------------------------------- |
| **Fast**     | Everyday changes, small edits, and quick fixes  |
| **Balanced** | Work that benefits from more careful reasoning  |
| **Strong**   | Complex, multi-step, or architecture-level work |

New chats start on Fast. Once your account has purchased AI credits, new chats start on Balanced. Balanced and Strong need purchased AI credits. See [Choosing an AI model tier in WordPress Studio Code](https://wordpress.studio/docs/studio-code/choosing-an-ai-model-tier-in-studio-code/).

To switch tiers, including mid-conversation:

- **Desktop:** click the model button in the composer, which shows the current tier, such as **Fast**. You can also type `/model` and choose **Choose model**.
- **Terminal:** run `/model`.

With another provider, the model menu lists that provider’s models by name instead, such as **Sonnet 5.6** and **Opus 5.6** for Anthropic. For those models, **Effort** in the same menu sets how long the model thinks before it answers in this chat: **Off**, **Low**, **Medium** (the default), or **High**. In the terminal, run `/thinking`.

## AI providers

<span id="use-your-own-anthropic-api-key"></span>The agent needs an AI provider to build. Use the AI you already have, or start with the one-time free allowance from WordPress.com.

- **WordPress.com**, with your WordPress.com account
- **OpenAI**, with a ChatGPT plan or an API key
- **Anthropic**, with a Claude subscription or an API key
- **Google Gemini**, with an API key
- **GitHub Copilot**, with a Copilot plan
- **Meta**, with an API key
- **xAI**, with a SuperGrok or X Premium plan, or an API key
- **OpenRouter**, with an OpenRouter sign-in or an API key
- **Local LLM**, with a model server you run, such as Ollama or LM Studio

![Models in WordPress Studio settings, showing the chat and image generation defaults, pinned models, and the connected WordPress.com account.](../../../../screenshots/images/settings-ai-providers-signed-in.webp)

Set them up in **Settings → Models** in the desktop app, or with `/connect` in the terminal. [Providers in WordPress Studio](https://wordpress.studio/docs/providers/) has the steps for each one, including [your own Anthropic API key](https://wordpress.studio/docs/providers/#anthropic), the models each offers, and who bills you.

**Chat provider**, at the top of **Settings → Models**, sets which connected provider new chats use. The composer’s model menu shows your pinned models first, followed by the active model if it’s unpinned. Open **Other models** for the rest, each with its provider’s icon. When you have more than five models turned on, **Other models** has a **Search** field that finds a model by name or provider. To pin or unpin a model, hover over it in the menu and click its pin; the menu and **Pinned** in **Settings → Models** show the same list. In the terminal, `/provider` switches providers and also changes **Chat provider**.

## Start a new chat

- <span id="new-conversations"></span>**Desktop:** hover over the site in the sidebar and click **New chat** (the pencil icon). You can also choose **New chat** from the site menu or the command palette, type `/new` in the composer, or press ⇧⌘N (Ctrl+Shift+N on Windows and Linux).
- **Terminal:** run `/clear`.

In the desktop app, each site’s chats are listed under the site in the sidebar, and your latest chats also appear under **Recent**. When you switch to another site and back, WordPress Studio reopens the chat you last had open there. Hover over a chat in the sidebar to open its menu and **Pin**, **Rename**, **Mark as unread**, or **Archive** it (or right-click it). Archiving removes the chat from the sidebar; click **Undo** in the notification to bring it back. To find any chat later—including archived chats—press ⌘K (Ctrl+K on Windows and Linux) and search by chat title or message content.

A chat stays with the site it started on. When you ask for a new, separate site, the agent creates it and shows a card titled **Continue on “(site name)” in a new chat**: click **Start chat** to open a chat on the new site, starting with a summary of what you asked for, or keep replying to stay in the current chat. A site the agent makes only to help with the current one, such as a test copy, gets no card.

### Reply to an earlier message

To reply to a specific part of a conversation:

- **Desktop:** hover over any message and click **Reply**, or select text in an assistant reply, right-click, and choose **Quote in composer**. Click the reply chip in the composer or above a sent message to jump back to the original message.
- **Terminal:** run `/reply` (or `/reply <search text>`) to pick a message to reply to.

### Reply in a thread in a local channel

With Multiplayer mode on, hover over a finished message in a local channel or a site’s **#General**, then choose **Reply in thread**. The composer shows the message you’re replying to. Send your reply to start or continue that message’s thread without leaving the channel. To cancel, press **Esc** or click **Cancel reply**; your draft and attachments stay in the composer.

Click the thread row beneath the message to open the thread. The original message appears at the top, with a link back to it in the channel when it’s still available.

### Branch a conversation

To take a completed conversation in a new direction without losing the original thread:

- **Desktop:** hover over a completed reply and click **Branch in new chat**. The new chat shows a **Branched from** divider; click the original chat’s name there to jump back.
- **Terminal:** run `/branch` and pick a completed turn to branch from.

### Undo the changes made for a message

WordPress Studio saves a checkpoint of a local site when you send a message in its chat, before the agent changes anything. To return the site to how it was before a message, hover over the message, click **Restore to before this**, and then click **Restore** to confirm. The action is hidden while the agent is working.

A restore brings back the site’s files and database together. It undoes everything changed in the site since that message, including changes you made outside the chat, such as in the Site Editor or WP Admin, and it first saves the site as it is, so you can undo the restore. The chat keeps all its messages.

If WordPress Studio couldn’t save a checkpoint for a message, the agent still answers it, and the message shows “No checkpoint was saved for this message.” See [Checkpoints](https://wordpress.studio/docs/sites/#checkpoints).

## Send feedback from a chat

The agent can send your feedback about WordPress Studio to the WordPress Studio team. This can be a bug, a feature request, or general feedback. Sending feedback needs a WordPress.com login.

1.  Type `/feedback` in the chat, followed by what you want to say. In the desktop app, you can also choose **Send feedback** from the **+** menu.
2.  Read the report the agent writes. It draws on what happened in the chat, such as the tool that failed and its error, and shows you the exact message.
3.  Reply to send it, ask for changes, or cancel.

Nothing is sent until you approve the message. If you don’t say what the feedback is about, the agent asks, and offers **Bug report**, **Feature request**, and **General feedback**. After sending, the agent gives you the feedback ID. The report includes your WordPress Studio version and operating system, and leaves out passwords, API keys, and private site content unless you ask to include them.

You can also ask the agent in your own words to report something to the WordPress Studio team. To send feedback without a chat, see [WordPress Studio feedback](https://wordpress.studio/docs/feedback/).

## Slash commands

In the desktop app, type `/` in the composer to list the commands and skills that match (or type `$` to search skills only), or click **+** to see the common ones in one list: **Add files** and the commands first, then the skills under **Skills**. Both lists show only what can run in the current chat: **Annotate**, for example, is missing while the site preview can’t be annotated. With the list open, keep typing to filter it. The desktop app shows commands and skills by name, for example **Choose model** for `/model`, **Performance audit** for `/need-for-speed`, **SEO audit** for `/rank-me-up`, and **Send feedback** for `/feedback`. Accepted skills appear as clickable labels in the composer; click one to see what the skill does.

![The composer Add menu showing actions followed by skills.](../../../../screenshots/images/composer-add-menu.webp)

| Command             | Description                                                                                                                                                                                                                                                                                                                             | Available in         |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `/annotate`         | Open a visual inspector to annotate page elements and give the agent instructions                                                                                                                                                                                                                                                       | Terminal and desktop |
| `/auto`             | Switch this chat between asking before the agent deletes or replaces work you didn’t ask it to, and acting without asking (shown as **Changes: Approve for me** or **Changes: Ask for approval** in the desktop app). See [Approve actions before they run](https://wordpress.studio/docs/studio-code/#approve-actions-before-they-run) | Terminal and desktop |
| `/branch`           | Branch from a completed turn into a new chat                                                                                                                                                                                                                                                                                            | Terminal             |
| `/browser`          | Open the active site in your browser                                                                                                                                                                                                                                                                                                    | Terminal             |
| `/clear`            | Clear the conversation and start a new session                                                                                                                                                                                                                                                                                          | Terminal             |
| `/connect`          | Connect a provider: choose one from the list, or name it, such as `/connect anthropic`, `/connect openai`, `/connect gemini`, `/connect github-copilot`, `/connect meta`, `/connect xai`, `/connect openrouter`, or `/connect local-llm`                                                                                                | Terminal             |
| `/connect-provider` | Open **Settings → Models** to choose what powers chat (shown as **Add models…**)                                                                                                                                                                                                                                                        | Desktop              |
| `/create-skill`     | Teach agents a task to do the same way each time (shown as **Create skill**)                                                                                                                                                                                                                                                            | Terminal and desktop |
| `/credits`          | Show your AI credit balance and buy more AI credits                                                                                                                                                                                                                                                                                     | Terminal             |
| `/disconnect`       | Disconnect a provider                                                                                                                                                                                                                                                                                                                   | Terminal             |
| `/exit`             | Exit the chat                                                                                                                                                                                                                                                                                                                           | Terminal             |
| `/feedback`         | Send feedback about WordPress Studio to the WordPress Studio team (shown as **Send feedback**). See [Send feedback from a chat](https://wordpress.studio/docs/studio-code/#send-feedback-from-a-chat)                                                                                                                                   | Terminal and desktop |
| `/liberate`         | Migrate and rebuild a site from a closed platform to WordPress                                                                                                                                                                                                                                                                          | Terminal and desktop |
| `/login`            | Log in to WordPress.com                                                                                                                                                                                                                                                                                                                 | Terminal             |
| `/logout`           | Log out of WordPress.com                                                                                                                                                                                                                                                                                                                | Terminal             |
| `/model`            | Switch the AI model or tier (shown as **Choose model** in the desktop app)                                                                                                                                                                                                                                                              | Terminal and desktop |
| `/need-for-speed`   | Run a performance audit on your site                                                                                                                                                                                                                                                                                                    | Terminal and desktop |
| `/new`              | Start a new chat for the active site (shown as **New chat** when typed)                                                                                                                                                                                                                                                                 | Desktop              |
| `/preview`          | Create or update a preview of the active site on WordPress.com                                                                                                                                                                                                                                                                          | Terminal             |
| `/provider`         | Switch the AI provider, such as WordPress.com, Anthropic, or OpenAI                                                                                                                                                                                                                                                                     | Terminal             |
| `/publish`          | Publish the active site to WordPress.com                                                                                                                                                                                                                                                                                                | Terminal             |
| `/queue`            | Queue a message, or pause, resume, and manage queued messages. See [Send messages while the agent is working](https://wordpress.studio/docs/studio-code/#send-messages-while-the-agent-is-working)                                                                                                                                      | Terminal             |
| `/rank-me-up`       | Run an on-page SEO audit on your site                                                                                                                                                                                                                                                                                                   | Terminal and desktop |
| `/reply`            | Reply to an earlier message in the conversation                                                                                                                                                                                                                                                                                         | Terminal             |
| `/start`, `/stop`   | Start or stop the active site (shown as **Start site** and **Stop site**)                                                                                                                                                                                                                                                               | Desktop              |
| `/thinking`         | Set how long the model thinks in this chat: `default`, `off`, `low`, `medium`, or `high`. In the desktop app, use **Effort** in the model menu                                                                                                                                                                                          | Terminal             |
| `/swag`             | Treat yourself to some WordPress swag                                                                                                                                                                                                                                                                                                   | Terminal             |
| `/taxonomist`       | Optimize your category taxonomy                                                                                                                                                                                                                                                                                                         | Terminal and desktop |
| `/work-of-art`      | Redesign a whole site with a bolder, custom design. It takes longer and can use more AI credits than a regular redesign                                                                                                                                                                                                                 | Terminal and desktop |

## Terminal-specific guidance

<span id="sessions"></span><span id="resume-a-session"></span><span id="delete-a-session"></span><span id="command-references"></span>The terminal version saves your conversation history as sessions, so you can pick up where you left off.

```bash
studio code                                # Start a new chat session
studio code "Create a portfolio site"      # Start with a first message
studio code --path /path/to/site           # Start with a specific site directory
studio code --json "Add a contact page"    # Run one turn without the chat, printing events as JSON
studio code sessions list                  # List saved sessions
studio code sessions resume                # Choose a session to resume from a picker
studio code sessions resume latest         # Resume the most recent session
studio code sessions resume <id>           # Resume a session by ID
studio code sessions delete                # Choose a session to delete from a picker
studio code sessions delete <id>           # Delete a session by ID
studio code --help                         # Show every option
```

## AI credits and usage limits

<span id="usage-limits"></span><span id="ai-credits"></span>With WordPress.com as your AI provider, you start with a one-time free allowance of AI credits for the Fast tier. Your first purchase unlocks Balanced and Strong, and any remaining free allowance works with all three tiers. See [How AI Credits Work](https://wordpress.studio/docs/studio-code/ai-credits-guidelines/) for purchases and account rules.

### Check your usage

- **Desktop:** open **Settings → Usage**, or choose **Usage** from the account menu at the bottom of the sidebar. **Free allowance** and **Purchased credits** each show the credits remaining. A WordPress.com account whose email isn’t verified has no free allowance yet, and Usage asks you to verify the email. For a quick look, hover over the model button in the composer.
- **Terminal:** the stats line at the end of each turn, and the `/credits` command.

In WordPress Studio, a notice above the composer appears when 10% or less of your last available WordPress.com credit balance remains. You can keep chatting, dismiss the notice, or add credits.

![WordPress Studio Settings → Usage showing the Free allowance with the percentage and number of credits left, and the Buy credits group with a top-up amount selector and the Buy credits button.](../../../../screenshots/images/settings-usage.webp)

### What happens when you reach the limit

AI responses pause until you add more AI credits. Your local sites keep running, and only the agent is unavailable. You can:

- **Buy more AI credits.** In the desktop app, open **Settings → Usage**, choose an amount under **Top up your credits**, and click **Buy credits**. You complete the purchase on WordPress.com in your browser. **Add credits**, in the composer’s credit notice and in the account menu when your balance is low or empty, takes you there too. In the terminal, run `/credits`.
- **Connect another AI provider**, such as your own Anthropic API key or your ChatGPT plan. That provider bills you, and it doesn’t use AI credits. See [Providers in WordPress Studio](https://wordpress.studio/docs/providers/).

## Troubleshooting

### Why can’t I send a message?

<span id="when-the-chat-box-cant-send"></span>In the desktop app, when a chat can’t send yet, the composer says why and offers the next step. You can still read the chat while the notice shows.

| The composer shows                        | What to do                                                                                                                                                        |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| “You’re offline.”                         | Reconnect to the internet, then click **Retry**.                                                                                                                  |
| “This preview is expired.”                | Click **Launch** to choose a plan for the site. If WordPress.com hasn’t provided a launch link, click **Learn more** for details about expiration.                |
| “No AI provider connected.”               | Click **Connect** to open **Settings → Models**, and log in with WordPress.com or connect another AI provider.                                                    |
| “No payment method.”                      | Click **Add method** to save one for WordPress.com AI. WordPress Studio checks again when you come back to the app.                                               |
| “Verify your WordPress.com email.”        | Open the verification email from WordPress.com and follow its link, then come back to WordPress Studio or click **Retry**.                                        |
| “Use another AI provider.”                | Click **View models** to choose another provider in **Settings → Models**.                                                                                        |
| “You’re out of WordPress.com AI credits.” | Click **Add credits** to buy more. See [What happens when you reach the limit](https://wordpress.studio/docs/studio-code/#what-happens-when-you-reach-the-limit). |
| “Paid credits required.”                  | Click **Add credits** to buy AI credits, or turn on **Fast** for WordPress.com in **Settings → Models**.                                                          |
| “This site needs hosting features.”       | In a chat on a live WordPress.com site, click **Activate** to turn on hosting features for the site.                                                              |

### Why can’t I choose Balanced or Strong?

Balanced and Strong need purchased AI credits. Until your first purchase, the desktop model menu marks them with a warning icon and **Needs credits**, and choosing one opens **Settings → Usage** so you can buy credits. The terminal’s `/model` command lists them after your first purchase.

### Why doesn’t the agent see my image or screenshot?

The Fast tier reads text only. Choose Balanced or Strong, or another provider’s model, and send the image again.

### Why did switching models start a new chat?

Models from different providers don’t share memory, so switching a chat to another provider’s model starts a new chat. In the desktop app, WordPress Studio asks **Start a new chat?** first, and your previous chat stays in the sidebar.

### Why does Annotate ask me to connect an AI provider?

You haven’t connected an AI provider yet, so turning on Annotate or sending notes opens **Put your feedback to work**. Click **Log in or create account** to use WordPress.com, or **Choose a different provider** to open **Settings → Models**.

## Related

- [Providers in WordPress Studio](https://wordpress.studio/docs/providers/)
- [Choosing an AI model tier in WordPress Studio Code](https://wordpress.studio/docs/studio-code/choosing-an-ai-model-tier-in-studio-code/)
- [How AI Credits Work](https://wordpress.studio/docs/studio-code/ai-credits-guidelines/)
- [Image generation in WordPress Studio Code](https://wordpress.studio/docs/studio-code/image-generation/)
- [WordPress Studio CLI](https://wordpress.studio/docs/cli/)
- [MCP on WordPress Studio](https://wordpress.studio/docs/mcp-on-studio/)
