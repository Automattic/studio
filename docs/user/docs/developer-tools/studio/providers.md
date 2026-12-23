# Providers in WordPress Studio

WordPress Studio works with the AI you already have, and with the host where your site will live. Open **Settings** and select **Models** or **Hosting** in the sidebar.

There are two kinds of provider. An **AI provider** powers the agent, WordPress Studio Code, which builds and changes your site. A **hosting provider** is where your site goes when you publish it.

WordPress.com is both. When you sign in with WordPress.com, you get a one-time free allowance of AI use and a place to publish. Every other provider is optional.

**Applies to:** the WordPress Studio app, WordPress Studio UI, and WordPress Studio Code in the terminal. Each provider needs its own account, plan, or API key, listed in the tables below. Local LLM needs a model server you run.

## Open provider settings

In the desktop app, open **Settings** from the account menu at the bottom of the sidebar. You can also press ⌘, (Ctrl+, on Windows and Linux).

To open Models, choose **Manage models** from the account menu, or **Other models → Manage models…** from the composer’s model picker. To connect from the composer, open the model picker and choose **Other models → Connect providers**. Once you finish, the provider’s models appear in the picker.

Under **Defaults**, choose providers for **Chat provider** and **Image generation provider** in **Models**. In **Hosting**, choose a provider for **Default hosting provider**. Each tab lists the providers you’ve set up under **Connected** and the other supported options under **Available model providers** in **Models**, or **Available** in **Hosting**. The connected list puts the default provider first when possible. Local LLM appears last.

![Models in WordPress Studio settings, showing the chat and image generation defaults, pinned models, and the connected WordPress.com account.](../../../screenshots/images/settings-ai-providers-signed-in.webp)

WordPress Studio UI, which you start with `studio ui`, has the same page. In the terminal you use commands instead. See [Providers in the terminal](https://wordpress.studio/docs/providers/#providers-in-the-terminal).

## AI providers

The agent needs one AI provider before it can build. Use a plan or key you already have, or start with the free allowance from WordPress.com.

| Provider           | What you need                                       | Who bills you                                                                                                                                        | Models                                                                                                              | Makes images |
| ------------------ | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------ |
| **WordPress.com**  | A WordPress.com account                             | Nothing at first. You get a one-time free allowance, then you can buy [AI credits](https://wordpress.studio/docs/studio-code/ai-credits-guidelines/) | Fast, Balanced, Strong                                                                                              | Yes          |
| **ChatGPT**        | A ChatGPT plan                                      | Your ChatGPT plan                                                                                                                                    | GPT-6.1 Terra, GPT-6.2 Sol, GPT-6.3 Astra, or others your plan includes                                             | No           |
| **OpenAI API**     | An OpenAI API key                                   | Your OpenAI account                                                                                                                                  | GPT-6.1 Terra, GPT-6.2 Sol, GPT-6.3 Astra, or others your account runs                                              | Yes          |
| **Anthropic**      | A Claude subscription, or an Anthropic API key      | Your Claude plan, or your Anthropic account                                                                                                          | Sonnet 5.5, Opus 5.5, Fable 5.2, Haiku 5.5, or others your account runs                                             | No           |
| **Google Gemini**  | A Gemini API key                                    | Your Google AI Studio project                                                                                                                        | Gemini 3.8 Flash, Gemini 4 Argon, or others your account runs                                                       | Yes          |
| **GitHub Copilot** | A GitHub account with a Copilot plan                | Your Copilot plan                                                                                                                                    | The ones your plan includes, from Sonnet 5.5, GPT-6.1 Terra, and others                                             | No           |
| **Meta**           | A Meta API key                                      | Your Meta Model API account                                                                                                                          | Muse Spark 1.3, Muse Wonder, or others your account runs                                                            | Yes          |
| **Grok Build**     | A supported Grok Build subscription                 | Your Grok plan                                                                                                                                       | Grok models your plan includes                                                                                      | Yes          |
| **xAI API**        | An xAI API key                                      | Your xAI account                                                                                                                                     | Grok 4.7, Grok 4.3, or others your account runs                                                                     | Yes          |
| **OpenRouter**     | An OpenRouter account, or an OpenRouter API key     | Your OpenRouter credits                                                                                                                              | Sonnet 5.5, Opus 5.5, GPT-6.1 Terra, Gemini 4 Argon, Grok 4.7, DeepSeek V4.1 Flash, and Kimi K3, or others you pick | No           |
| **Local LLM**      | A model server you run, such as Ollama or LM Studio | Nobody                                                                                                                                               | The ones your server serves                                                                                         | No           |

An API key is a long code that lets an app use your account with an AI company. You create one on that company’s site and paste it into WordPress Studio.

WordPress Studio keeps your WordPress.com login and every provider’s keys and tokens in your system’s keychain, under “WordPress Studio”: Keychain on macOS, Credential Manager on Windows, or the Secret Service on Linux, such as GNOME Keyring or KWallet. The desktop app and the CLI read the same entries. Where there’s no keychain to use, such as on a Linux server you reach over SSH, they stay in WordPress Studio’s [settings file](https://wordpress.studio/docs/frequently-asked-questions/#where-does-wordpress-studio-keep-its-settings).

Click **Connect** beside a provider. If it supports multiple sign-in methods, choose one in the dialog. A browser sign-in takes you to the provider to approve access. For an API key or a local server, enter the details in the dialog and click **Connect**.

Connected providers list their models below the account. For providers with a model catalog, use the switches to choose which models appear in the composer. **Show more** reveals additional models. To restore the recommended selection, open the provider’s actions menu and choose **Reset to recommended**.

Click the pin beside a model to put it at the top of the composer’s model menu. In **Pinned**, drag the handles or focus a handle and use the Up and Down arrow keys to reorder models. For models that support **Effort**, choose the level new chats should use.

### WordPress.com

1.  Click **Log in or create account** next to **WordPress.com**.
2.  Log in with your WordPress.com account in your browser, or create one. If you come back to WordPress Studio before you finish, click **Log in or create account** again to start over.

You don’t need an API key. A new account gets a one-time free allowance, which works with the Fast model. When it runs out you can use the AI you already have, or buy AI credits from WordPress.com. Once you’re signed in, select **View usage** to see your balance. A new account must verify its email address before it can use WordPress.com AI. See [Why does WordPress Studio ask me to verify my email?](https://wordpress.studio/docs/providers/#why-does-wordpress-studio-ask-me-to-verify-my-email)

WordPress.com offers three models named Fast, Balanced, and Strong. Fast reads text only, so it can’t look at images you attach in chat. Balanced and Strong can, after your first AI credit purchase. See [Choosing an AI model tier in WordPress Studio Code](https://wordpress.studio/docs/studio-code/choosing-an-ai-model-tier-in-studio-code/).

### OpenAI

To sign in with ChatGPT:

1.  In **Settings → Models**, click **Sign in with ChatGPT** on the **ChatGPT** row.
2.  Sign in and approve the connection in the browser window that opens.
3.  Return to WordPress Studio. Click **Retry** if you need to reopen the sign-in page.

Your use counts against your [ChatGPT plan](https://help.openai.com/en/articles/20001542-using-your-chatgpt-plan-in-other-apps-and-sites).

To use an API key:

1.  Create a key in the [OpenAI Platform](https://platform.openai.com/api-keys).
2.  Click **Connect** on the **OpenAI API** row.
3.  Paste the key in **OpenAI API key** and click **Connect**.

OpenAI bills your account for what you use. Use the API key connection to [make images](https://wordpress.studio/docs/studio-code/image-generation/). Connecting ChatGPT or OpenAI API replaces any existing connection for the other method.

### Anthropic

To use a Claude subscription, such as Pro or Max:

1.  Install [Claude Code](https://code.claude.com/docs/en/setup) if you don’t have it yet.
2.  Run `claude setup-token` in a terminal and sign in with your Claude account. It prints a token that starts with `sk-ant-oat01-`.
3.  In WordPress Studio, click **Connect** next to **Anthropic** and choose **Use a Claude subscription**.
4.  Paste the token in **Claude subscription token** and click **Connect**. If the token wrapped onto two lines in your terminal, paste it as it is: WordPress Studio removes the spaces and line breaks.

Your use counts against your Claude plan. The token is valid for one year.

To use an API key:

1.  Create a key in the [Claude Console](https://platform.claude.com/settings/keys).
2.  Click **Connect** next to **Anthropic** and choose **Use an API key**.
3.  Paste the key in **Anthropic API key** and click **Connect**.

Anthropic bills your account for what you use.

### Google Gemini

1.  Create a key in [Google AI Studio](https://aistudio.google.com/apikey).
2.  Click **Connect** next to **Google Gemini**.
3.  Paste the key in **Gemini API key** and click **Connect**.

Google bills your Google AI Studio project for what you use.

### GitHub Copilot

1.  Click **Connect** next to **GitHub Copilot**. The **Connect to GitHub** dialog shows a sign-in code.
2.  Click **Continue on GitHub** and approve that code on GitHub in your browser. Use a GitHub account that has a [Copilot plan](https://github.com/features/copilot/plans).

Your use counts against your Copilot plan. You only see the models your plan includes.

### Meta

1.  Create a key in the API keys tab of the [Meta Model API dashboard](https://dev.meta.ai).
2.  Click **Connect** next to **Meta**.
3.  Paste the key in **Meta API key** and click **Connect**.

Meta bills your Meta Model API account for what you use.

### xAI

To sign in with a Grok plan, such as SuperGrok or X Premium:

1.  Click **Sign in with Grok Build** on the **Grok Build** row.
2.  Click **Continue to Grok Build**. In the browser, compare the code with the one shown in WordPress Studio and approve the connection.

Your use counts against your Grok plan. If your plan can’t be used, WordPress Studio says “Your Grok or X plan can’t be used in WordPress Studio.”

To use an API key:

1.  Create a key in the [xAI Console](https://console.x.ai).
2.  Click **Connect** on the **xAI API** row.
3.  Paste the key in **xAI API key** and click **Connect**.

xAI bills your account for what you use. Both connections can [make images](https://wordpress.studio/docs/studio-code/image-generation/). Connecting Grok Build or xAI API replaces any existing connection for the other method.

### OpenRouter

OpenRouter offers models from many AI companies, paid with your OpenRouter credits.

To sign in:

1.  Click **Connect** next to **OpenRouter** and choose **Sign in with OpenRouter**.
2.  In the **Connect to OpenRouter** dialog, click **Continue to OpenRouter**.
3.  Sign in to OpenRouter in the browser window that opens, and approve. You can set a credit limit for WordPress Studio there.

To use an API key:

1.  Create a key in your [OpenRouter settings](https://openrouter.ai/settings/keys).
2.  Click **Connect** next to **OpenRouter** and choose **Use an API key**.
3.  Paste the key in **OpenRouter API key** and click **Connect**.

Without credits, you can still use OpenRouter’s free models. Under **OpenRouter**, click **Show more** to see additional models and turn on the ones you want to use.

### Local LLM

Local LLM uses the models a server you run serves, such as [Ollama](https://ollama.com), [LM Studio](https://lmstudio.ai), llama.cpp’s `llama-server`, or [vLLM](https://docs.vllm.ai). The server must offer an OpenAI-compatible API.

1.  Start the server with at least one chat model.
2.  Click **Connect** next to **Local LLM**.
3.  In **Server address**, enter the address the server listens on, such as `http://localhost:11434`. Fill in **API key** only if your server asks for one.
4.  Click **Connect**.

![The Connect to Local LLM dialog with fields for the server address and an optional API key.](../../../screenshots/images/settings-provider-local-llm.webp)

The model menu offers your server’s chat models, those that can use tools first. To offer fewer models, pick them in **Local LLM models** under **Local LLM** on this page. Chats with a local model don’t need a WordPress.com account and keep working offline. If the model runs with too small a context, the chat says so: raise the context length in your server’s settings. WordPress Studio connects to one server at a time. To switch, connect again with the other address.

Local LLM is only offered in the desktop app, and in WordPress Studio UI when you open it on the same computer.

### Change or remove an AI provider

Open the actions menu (⋮) next to a connected provider. You can replace a key or token, update a local server address, switch sign-in methods where supported, or choose **Disconnect**. For WordPress.com, choose **Log out** from the account menu, or click **Log out** under **Account** in **Settings → General**, then confirm in the **Log out of WordPress.com?** dialog. You’ll need to log in again to use WordPress.com features, such as publishing to WordPress.com. The actions menu (**⋮**) next to **Log out** in **Settings → General** has **Manage account** and **Manage sites**, which open WordPress.com.

### Choose the AI for a chat

**Chat provider**, at the top of the page, sets which provider a new chat uses.

Open the model menu in the composer to choose a model for this chat. Pinned models appear first, followed by the active model if it’s unpinned. A checkmark shows which model this chat uses. **Other models** lets you search the remaining models by name or provider. Hover over a model or use the arrow keys to focus its pin. On the active row, the pin appears where the checkmark was. Click the outline pin to save the model or the filled pin to unpin it. When a provider offers account links, you can open them from the menu.

For models that support it, **Effort** controls how long the model thinks before answering. Choose **Off**, **Low**, **Medium**, or **High**. WordPress Studio defaults to **Medium** for hosted models and uses the server’s setting for local models. The composer shows the effort beside the model name when a saved pin or a choice in this chat overrides that default.

![The composer model menu showing the selected model, the other pinned models, and Other models.](../../../screenshots/images/model-menu.webp)

When you choose a different model from another provider in a chat that already has messages, WordPress Studio asks whether to start a new chat. Your earlier chat stays in the sidebar.

The agent can make images for your site with WordPress.com, OpenAI with an API key, Google Gemini, Meta, or xAI. **Image generation provider**, in **Models**, chooses which. On **Auto**, the default, the agent uses the chat’s provider when that one can make images, and the first of the others when it can’t. See [Image generation in WordPress Studio Code](https://wordpress.studio/docs/studio-code/image-generation/).

## Hosting providers

A hosting provider is where **Publish** sends your site.

| Provider          | What you can do                                                                                                                                                                                                                                                                                     | What you need                                                  |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| **WordPress.com** | Publish to a new site, or update one you already have on WordPress.com or Pressable. You can also pull a site into WordPress Studio, [work on it directly](https://wordpress.studio/docs/sync/#work-on-a-hosted-site-directly), and share a [preview](https://wordpress.studio/docs/preview-sites/) | A WordPress.com account                                        |
| **Spacefast**     | Publish a static copy of WordPress. Forms, comments, and other features that need WordPress running won’t work in the copy                                                                                                                                                                          | A Spacefast account                                            |
| **SSH** _(Beta)_  | Push to and pull from a WordPress site on any server you reach over SSH with a key and PHP, including WordPress.com and Pressable SSH hosts, or work on that site directly                                                                                                                          | An OpenSSH client, key-based SSH access, and PHP on the server |

### WordPress.com and Pressable

Click **Log in** next to **WordPress.com** and log in. If you’re already logged in, there is nothing more to do: the row’s actions menu (**⋮**) has **Manage sites** and **Find a domain**, which open WordPress.com.

WordPress Studio publishes to a WordPress.com site over SSH with a key of its own, so you don’t set up SSH yourself. A site whose plan includes hosting features that aren’t turned on yet can have them [activated from WordPress Studio](https://wordpress.studio/docs/sync/#activate-hosting-features).

Pressable doesn’t have its own entry. Your Pressable sites show up next to your WordPress.com sites when Jetpack on the Pressable site uses the same WordPress.com account as WordPress Studio. See [Compatible sites](https://wordpress.studio/docs/sync/#compatible-sites) for which sites you can publish to.

### Spacefast

1.  Click **Connect** next to **Spacefast**. The **Connect to Spacefast** dialog shows a sign-in code.
2.  Click **Open Spacefast**, check that the code in your browser matches, and approve.

When your Spacefast account belongs to more than one team, the **Publish** panel lets you pick which **Team** a new Space goes in. To remove Spacefast, click **Disconnect**. See [Publish a static copy to Spacefast](https://wordpress.studio/docs/sync/#publish-a-static-copy-to-spacefast) for what the copy includes.

### SSH (Beta)

SSH doesn’t connect a single account in **Hosting**, where its row has a **Learn more** button. Instead, you connect each site from **Publish** or **Add site → Existing site → Use SSH…**, using a host from your SSH config or by clicking **Add SSH host…**. From **Add site**, you can make a local copy or [work on the site directly](https://wordpress.studio/docs/sync/#work-on-a-hosted-site-directly). WordPress Studio uses your local OpenSSH client and never stores a password.

SSH is available in the desktop app, in `studio ui` on the same computer, and in the CLI. See [Publish and pull over SSH](https://wordpress.studio/docs/sync/#publish-and-pull-over-ssh) for requirements and steps.

### Choose where Publish goes

**Default hosting provider**, at the top of the page, sets which provider **Destination** starts on in the **Publish** panel, for a site you haven’t published or shared yet. To pick a different host while you’re publishing, choose it under **Destination**.

The full steps are in [Publish and pull your site](https://wordpress.studio/docs/sync/).

## Providers in the terminal

In `studio code`, you manage providers with commands.

| Command             | What it does                                                                                                                                                                                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/connect`          | Sets up a provider. Choose one from the list, or name it, as in `/connect anthropic`. The names are `wpcom`, `anthropic`, `openai`, `gemini`, `github-copilot`, `meta`, `xai`, `openrouter`, `local-llm`, and `spacefast`. Run it again for a provider you already have to change its key |
| `/disconnect`       | Removes a provider. Removing WordPress.com logs you out                                                                                                                                                                                                                                   |
| `/provider`         | Switches the AI provider. This also changes **Chat provider**                                                                                                                                                                                                                             |
| `/model`            | Switches the model                                                                                                                                                                                                                                                                        |
| `/thinking`         | Sets how long the model thinks in this chat: `default`, `off`, `low`, `medium`, or `high`                                                                                                                                                                                                 |
| `/login`, `/logout` | Signs you in to or out of WordPress.com                                                                                                                                                                                                                                                   |

A provider you set up in the terminal is also set up in the desktop app, and the other way around.

## What needs a WordPress.com account

You can build with the agent without a WordPress.com account, as long as you have set up another AI provider. You still need to sign in with WordPress.com to do any of these.

- Use the free allowance, or the Fast, Balanced, and Strong models
- Share a [preview](https://wordpress.studio/docs/preview-sites/)
- Publish to a WordPress.com or Pressable site, or pull one into WordPress Studio
- Work on one of your WordPress.com or Pressable sites directly, or chat with a WordPress.com site’s own agent
- Find, buy, or set up a [domain](https://wordpress.studio/docs/sync/#get-a-domain-for-your-site) on WordPress.com
- [Send feedback from a chat](https://wordpress.studio/docs/studio-code/#send-feedback-from-a-chat)

## Agent plugins are separate

A provider brings an AI into WordPress Studio. An agent plugin does the opposite. It brings WordPress Studio Code into an agent you already use, such as Claude Code, ChatGPT (Codex), Cursor, Grok Build, or Google Antigravity, and that agent keeps using its own account.

You install agent plugins on the **Agents** page of Settings, or from the terminal for Google Antigravity. See [MCP on WordPress Studio](https://wordpress.studio/docs/mcp-on-studio/).

## Troubleshooting

### Why can’t I choose Fast, Balanced, or Strong?

These models come from WordPress.com. Click **Log in or create account** next to **WordPress.com** in **Settings → Models**. Balanced and Strong also need your first AI credit purchase. Until then, the model menu marks them **Needs credits**, and choosing one opens **Settings → Usage**. See [Choosing an AI model tier in WordPress Studio Code](https://wordpress.studio/docs/studio-code/choosing-an-ai-model-tier-in-studio-code/).

### Why can’t I attach images in chat?

The selected model can’t read images. Fast is text only. The composer names Balanced and Strong, or another model that can read images. Until your first AI credit purchase unlocks Balanced and Strong, it offers **Add credits**. After that, it offers **Models**. If no offered model can read images, it offers **Learn more**. See [Choosing an AI model tier in WordPress Studio Code](https://wordpress.studio/docs/studio-code/choosing-an-ai-model-tier-in-studio-code/).

### Why does WordPress Studio ask me to verify my email?

WordPress.com gives no AI credits to an account whose email address isn’t verified, so the composer shows “Verify your WordPress.com email.” Open the verification email from WordPress.com and follow its link, then come back to WordPress Studio. If the notice is still there, click **Retry**.

### Why doesn’t the agent make images?

No connected provider makes images. Anthropic, GitHub Copilot, OpenRouter, Local LLM, and OpenAI with a ChatGPT plan don’t. Connect WordPress.com, OpenAI with an API key, Google Gemini, Meta, or xAI. **Image generation provider** then picks which one makes images. See [Image generation in WordPress Studio Code](https://wordpress.studio/docs/studio-code/image-generation/).

### Why did switching models start a new chat?

You picked a model from another provider, and the new model can’t read the old one’s conversation. In the confirmation naming the selected model, click **Start new chat** to switch, or **Cancel** to keep the current model. Your earlier chat stays in the sidebar. See [Choose the AI for a chat](https://wordpress.studio/docs/providers/#choose-the-ai-for-a-chat).

### Why does WordPress Studio say my Grok or X plan can’t be used?

WordPress Studio shows “Your Grok or X plan can’t be used in WordPress Studio.” when xAI refuses your plan. Connect xAI with an [API key](https://wordpress.studio/docs/providers/#xai) instead, or use another provider.

### Why can’t WordPress Studio reach my local server?

WordPress Studio shows “No local server answered at” followed by the address when nothing answers there. Check that the server is running and that **Server address** matches the address it prints when it starts. If the server has no chat model yet, WordPress Studio says “The local server has no chat model yet. Add one to your server, then connect again.”

### Why does a local model say its context is too small?

The server runs the model with a context too small for the agent. The chat shows a message that starts “The context” followed by the model’s name. Raise the context length in your server’s settings, then send your message again.

### Why doesn’t my Pressable site show up?

Jetpack on the Pressable site must be connected with the same WordPress.com account you use in WordPress Studio. See [Compatible sites](https://wordpress.studio/docs/sync/#compatible-sites).

## Related

- [WordPress Studio Code](https://wordpress.studio/docs/studio-code/)
- [Choosing an AI model tier in WordPress Studio Code](https://wordpress.studio/docs/studio-code/choosing-an-ai-model-tier-in-studio-code/)
- [Image generation in WordPress Studio Code](https://wordpress.studio/docs/studio-code/image-generation/)
- [Publish and pull your site](https://wordpress.studio/docs/sync/)
- [MCP on WordPress Studio](https://wordpress.studio/docs/mcp-on-studio/)
