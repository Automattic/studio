# MCP on WordPress Studio

Connect Claude Code, Codex, Cursor, Grok Build, Google Antigravity, or another AI agent to WordPress Studio, so it can create, run, and work on your local sites.

WordPress Studio has a Model Context Protocol (MCP) server, which is a standard way for AI agents to use outside tools. Agent instruction files in a site tell an agent how to work with it, but only the MCP server gives the agent direct access to your sites. The quickest way to connect is the WordPress Studio plugin. Any other agent that supports MCP can connect with a manual configuration.

**Applies to:** the WordPress Studio app and WordPress Studio CLI, with an agent app that supports MCP. You don’t need a WordPress.com account to work on local sites. To work on WordPress.com sites or get a domain, log in to WordPress.com yourself, in WordPress Studio or with `studio auth login` in your terminal. To generate images through WordPress Studio, log in to WordPress.com or connect another AI provider that makes images.

## Choose your agent

Each agent has its own setup page, with install steps, a check that it’s connected, and prompts to try.

| Agent | How it connects | Setup page |
| --- | --- | --- |
| Claude Code | WordPress Studio plugin, or the MCP server alone | [Connect Claude Code](https://wordpress.studio/docs/mcp-on-studio/claude-code/) |
| Codex, in the ChatGPT app or the Codex CLI | WordPress Studio plugin, or the MCP server alone | [Connect Codex](https://wordpress.studio/docs/mcp-on-studio/codex/) |
| Cursor | WordPress Studio plugin, or the MCP server alone | [Connect Cursor](https://wordpress.studio/docs/mcp-on-studio/cursor/) |
| Grok Build | WordPress Studio plugin | [Connect Grok Build](https://wordpress.studio/docs/mcp-on-studio/grok-build/) |
| Google Antigravity | WordPress Studio plugin, from the terminal | [Connect Google Antigravity](https://wordpress.studio/docs/mcp-on-studio/antigravity/) |
| Claude Desktop, Visual Studio Code, Windsurf, and other agents | MCP server, with a manual configuration | [Connect other AI agents](https://wordpress.studio/docs/mcp-on-studio/other-agents/) |

## Before you start

- An agent app, such as Claude Code, Codex in the ChatGPT app, Cursor, Grok Build, or Google Antigravity, installed on the same computer as WordPress Studio.
- Node.js 22.15 or later on your `PATH` for Cursor’s marketplace and for terminal installations of the Claude Code, Cursor, Grok Build, or Google Antigravity plugin.

## Install the WordPress Studio plugin

The WordPress Studio plugin connects Claude Code, Codex, Cursor, Grok Build, or Google Antigravity to WordPress Studio. It includes the WordPress Studio CLI, so there’s nothing else to install.

### From WordPress Studio

To install the plugin from the app:

1.  Open **Settings** from the account menu at the bottom of the sidebar, or press ⌘, (Ctrl+, on Windows and Linux).
2.  Select **AI apps**.
3.  Under **AI apps**, find your app. If the row shows **Installed**, you already have the plugin.
4.  For **ChatGPT** (Codex) or **Cursor**, click **View plugin** and finish installing in that app. For **Claude Code** or **Grok Build**, click **Add to Claude Code** or **Add to Grok Build**.
5.  Start a new session or chat in that app. For ChatGPT, restart the app.

You can open the ChatGPT and Cursor listings even if WordPress Studio can’t find those apps on your computer. Other apps that WordPress Studio can’t find show **Not installed**.

ChatGPT and Cursor manage plugins installed from their directories. For Cursor, **View plugin** stays available after installation so you can manage the plugin in Cursor.

WordPress Studio keeps the copies it installed up to date, including earlier ChatGPT and Cursor installations. When an update is available, the button shows **Update**. If an installation or update fails, the button shows **Retry**, with the error below the app’s name.

The **AI apps** page doesn’t list Google Antigravity. Install its plugin from the terminal as described below.

![The AI apps tab in WordPress Studio Settings shows the available agent apps and their installation status.](../../../screenshots/images/settings-mcp.webp)

<span id="claude-code"></span><span id="codex"></span>To install the plugin from the terminal instead, follow your agent’s setup page: [Claude Code](https://wordpress.studio/docs/mcp-on-studio/claude-code/#install-the-plugin-from-the-terminal), [Codex](https://wordpress.studio/docs/mcp-on-studio/codex/#install-the-plugin-from-the-terminal), [Cursor](https://wordpress.studio/docs/mcp-on-studio/cursor/#install-the-plugin-from-the-terminal), or [Grok Build](https://wordpress.studio/docs/mcp-on-studio/grok-build/#install-the-plugin-from-the-terminal).

### Google Antigravity

To install the plugin in Google Antigravity, run this command in your terminal:

```bash
agy plugin install https://github.com/Automattic/studio-plugins/tree/trunk/wp-studio
```

Then start a new conversation in Antigravity. See [Connect Google Antigravity to WordPress Studio](https://wordpress.studio/docs/mcp-on-studio/antigravity/).

## Connect with manual MCP configuration

Use a manual configuration for an agent the plugin doesn’t cover, such as Claude Desktop, Windsurf, or Visual Studio Code. The agent runs `studio mcp`, from the WordPress Studio CLI, as a local stdio server named `wordpress-studio`:

```json
{
  "mcpServers": {
    "wordpress-studio": {
      "command": "studio",
      "args": ["mcp"]
    }
  }
}
```

On the **AI apps** page, **Manual MCP setup** has **Copy install command** for the CLI and **Copy MCP configuration** for this entry. For each agent’s steps, see [Connect other AI agents to WordPress Studio](https://wordpress.studio/docs/mcp-on-studio/other-agents/).

## What the agent gets

Once connected, the agent can use WordPress Studio tools, such as creating sites, changing their settings, running WP-CLI commands, and taking screenshots of a page or of a local site by its name or folder. It can also read the instruction files and skills already in the site’s folder. The agent also gets:

- **WordPress Studio’s instructions and skills, on demand.** Clients that support the MCP Skills extension receive your enabled global skills (`~/.studio/skills`)—and, when running `studio mcp` directly, WordPress Studio’s own skills—over the Skills extension automatically. Other clients call `studio_instructions` to load them on demand without filling every conversation’s context.
- **Local and WordPress.com sites.** The agent can work on your local WordPress Studio sites and on your WordPress.com sites, and can copy content between them.
- **Sites the way you ask for them.** The agent can create a site on the WordPress and PHP versions you name, or from a Blueprint: a link, a file, folder, or zip on your computer, or a Blueprint Library slug. It can also set the site’s folder, a custom domain with HTTPS, file access, and the admin username and email.
- **Site settings.** The agent can change a site’s name, PHP and WordPress versions, domain and HTTPS, port, debug settings, Xdebug, environment type, file access, PHP workers, and admin username and email, the same settings as [`studio config set`](https://wordpress.studio/docs/cli/#change-site-settings). A running site restarts when a change needs it. The agent can’t set the admin password. WordPress Studio generates one when it creates a site.
- **A copy of a site as a Blueprint.** The agent can export a site as a backup, or as a Blueprint `.zip` that opens in WordPress Studio as a new copy of it. The Blueprint holds everything a full backup does, users and their email addresses included.
- **Domains on WordPress.com.** When you’re logged in to WordPress.com, the agent can search for domains, check prices, add a domain to your cart, make a domain a site’s primary address, and change DNS records and nameservers. It never pays: it gives you a WordPress.com checkout link, and you complete the purchase. See [Get a domain](https://wordpress.studio/docs/cli/#get-a-domain).
- **A picker for your site’s look and layout.** When you start a site, the agent can show rendered design options to choose from. In agents that render MCP Apps, such as Codex, you click an option. In other agents, the agent shows the previews in the chat and you reply with your choice. The agent can show options the same way when you ask to compare something visual on a site you already have, such as fonts, colors, or a header. See [Designing a site](https://wordpress.studio/docs/studio-code/#designing-a-site).
- **A WordPress tab.** In agent apps that render MCP Apps and support sidebar entries, a **WordPress** tab lists your local WordPress Studio sites and your WordPress.com sites.
- **Site images.** When you’re logged in to WordPress.com, or have connected OpenAI with an API key, Google Gemini, Meta, or xAI in WordPress Studio, the agent can generate site images through WordPress Studio. Codex uses its own image tool instead. See [Image generation in WordPress Studio Code](https://wordpress.studio/docs/studio-code/image-generation/).
- **Fewer approval prompts.** WordPress Studio tells the agent which tools only read, or only change this computer, so agents like Codex don’t ask for approval before each of those calls.
- **A question before a delete, push, or pull.** Before the agent deletes a site, pushes a site, or pulls one, WordPress Studio asks you in the agent app, for example “Delete the site "My Blog" and its chats, and move its files to the trash?” or “Push "My Blog" to Live Blog (https://example.com)? This replaces what is on the remote site.” Nothing changes unless you accept. Agent apps that can’t show such a question run the tool after their own approval prompt, as before.
- **Readable tool names, progress, and stop.** Agent apps that show them list WordPress Studio’s tools by a title, such as **Create a site** or **Measure page performance**, in your WordPress Studio language, and show what a long tool is doing, such as “Starting WordPress server…”. When you stop the agent, a site start, a WP-CLI command, a push, or a pull in progress stops too. A push or pull stops only at a point where that is safe.

## Troubleshooting

### Why does the AI apps page say Not installed?

WordPress Studio didn’t find that app on your computer. Install the app, then open the **AI apps** page again. Each agent’s setup page lists where WordPress Studio looks for it. To connect an app WordPress Studio doesn’t list, see [Connect other AI agents to WordPress Studio](https://wordpress.studio/docs/mcp-on-studio/other-agents/).

### Why doesn’t my agent see WordPress Studio after I install the plugin?

The agent loads plugins when a session starts. Start a new session or chat. In Claude Code, you can run `/reload-plugins` instead. For Codex in the ChatGPT app, restart the app. In Cursor, run **Developer: Reload Window**. In Google Antigravity, start a new conversation.

### Why does the AI apps page say an app couldn’t install the WordPress Studio plugin?

WordPress Studio installs the plugin with the agent app’s own command, and that command failed. The error reads “Claude Code couldn’t install the WordPress Studio plugin:” or the same for another app, followed by the last line of the command’s output. Click **Retry**. If it fails again, install the plugin from the terminal, using your agent’s setup page, to see the full output.

### Why does my agent ask me to log in to WordPress.com myself?

WordPress Studio doesn’t let an agent log in for you or handle your login token. When a tool needs WordPress.com, the agent asks you to log in: in WordPress Studio, in the **WordPress** tab where the agent app has one, or by running `studio auth login` in your own terminal. Tell the agent when you’re logged in, and it tries again. Local sites work without a login.

### Why does my agent app ask twice before deleting, pushing, or pulling?

The first prompt is the agent app’s own approval for the tool. The second is WordPress Studio’s question, which says what is deleted or replaced. Accept both to continue. If you decline WordPress Studio’s question, nothing changes.

### Why can’t my agent generate images through WordPress Studio?

WordPress Studio needs a provider that makes images. Log in to WordPress.com, or connect OpenAI with an API key, Google Gemini, Meta, or xAI in **Settings → Models**. See [Providers in WordPress Studio](https://wordpress.studio/docs/providers/).

## Related

- [Connect Claude Code to WordPress Studio](https://wordpress.studio/docs/mcp-on-studio/claude-code/)
- [Connect Codex to WordPress Studio](https://wordpress.studio/docs/mcp-on-studio/codex/)
- [Connect Cursor to WordPress Studio](https://wordpress.studio/docs/mcp-on-studio/cursor/)
- [Connect Grok Build to WordPress Studio](https://wordpress.studio/docs/mcp-on-studio/grok-build/)
- [Connect Google Antigravity to WordPress Studio](https://wordpress.studio/docs/mcp-on-studio/antigravity/)
- [Connect other AI agents to WordPress Studio](https://wordpress.studio/docs/mcp-on-studio/other-agents/)
- [Agent Skills in WordPress Studio](https://wordpress.studio/docs/agent-skills-wordpress-studio/)
- [WordPress Studio Code](https://wordpress.studio/docs/studio-code/)
- [Providers in WordPress Studio](https://wordpress.studio/docs/providers/)
- [WordPress Studio CLI](https://wordpress.studio/docs/cli/)
