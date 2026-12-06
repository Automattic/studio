# MCP on WordPress Studio

Connect Claude Code, Codex, Cursor, Grok Build, Google Antigravity, or another AI agent to WordPress Studio, so it can create, run, and work on your local sites.

WordPress Studio has a Model Context Protocol (MCP) server, which is a standard way for AI agents to use outside tools. Agent instruction files in a site tell an agent how to work with it, but only the MCP server gives the agent direct access to your sites. The quickest way to connect is the WordPress Studio plugin. Any other agent that supports MCP can connect with a manual configuration.

**Applies to:** the WordPress Studio app and WordPress Studio CLI, with an agent app that supports MCP. You don’t need a WordPress.com account to work on local sites. To work on WordPress.com sites, log in to WordPress.com. To generate images through WordPress Studio, log in to WordPress.com or connect another AI provider that makes images.

## Choose your agent

Each agent has its own setup page, with install steps, a check that it’s connected, and prompts to try.

| Agent                                                          | How it connects                                  | Setup page                                                                             |
| -------------------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------- |
| Claude Code                                                    | WordPress Studio plugin, or the MCP server alone | [Connect Claude Code](https://wordpress.studio/docs/mcp-on-studio/claude-code/)        |
| Codex, in the ChatGPT app or the Codex CLI                     | WordPress Studio plugin, or the MCP server alone | [Connect Codex](https://wordpress.studio/docs/mcp-on-studio/codex/)                    |
| Cursor                                                         | WordPress Studio plugin, or the MCP server alone | [Connect Cursor](https://wordpress.studio/docs/mcp-on-studio/cursor/)                  |
| Grok Build                                                     | WordPress Studio plugin                          | [Connect Grok Build](https://wordpress.studio/docs/mcp-on-studio/grok-build/)          |
| Google Antigravity                                             | WordPress Studio plugin, from the terminal       | [Connect Google Antigravity](https://wordpress.studio/docs/mcp-on-studio/antigravity/) |
| Claude Desktop, Visual Studio Code, Windsurf, and other agents | MCP server, with a manual configuration          | [Connect other AI agents](https://wordpress.studio/docs/mcp-on-studio/other-agents/)   |

## Before you start

- An agent app, such as Claude Code, Codex in the ChatGPT app, Cursor, Grok Build, or Google Antigravity, installed on the same computer as WordPress Studio.
- To install the plugin from the terminal for Claude Code, Cursor, Grok Build, or Google Antigravity, Node.js 22 or later on your `PATH`.

## Install the WordPress Studio plugin

The WordPress Studio plugin connects Claude Code, Codex, Cursor, Grok Build, or Google Antigravity to WordPress Studio. It includes the WordPress Studio CLI, so there’s nothing else to install.

### From WordPress Studio

To install the plugin from the app:

1.  Open **Settings** from the account menu at the bottom of the sidebar, or press ⌘, (Ctrl+, on Windows and Linux).
2.  Select **Agents**.
3.  Next to **Claude Code**, **ChatGPT (Codex)**, **Cursor**, or **Grok Build**, click **Install**. The app is marked **Installed** when the plugin is in place.
4.  Start a new session or chat in that app. For ChatGPT, restart the app. For Cursor, restart it or run **Developer: Reload Window**.

Apps WordPress Studio doesn’t find on your computer show **Not installed**. A plugin installed from the app updates itself when WordPress Studio updates. When a newer plugin is waiting, the button shows **Update**. If an install or update fails, the button shows **Retry**, with the error below the app’s name. The **Agents** page doesn’t list Google Antigravity; install its plugin from the terminal, as below.

![The Agents page of WordPress Studio's Settings, with Use WordPress Studio with your agents at the top, Claude Code with an Install button, and ChatGPT (Codex), Cursor, and Grok Build marked Not installed.](../../../screenshots/images/settings-mcp.webp)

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
			"args": [ "mcp" ]
		}
	}
}
```

On the **Agents** page, **Manual MCP setup** has **Copy install command** for the CLI and **Copy MCP configuration** for this entry. For each agent’s steps, see [Connect other AI agents to WordPress Studio](https://wordpress.studio/docs/mcp-on-studio/other-agents/).

## What the agent gets

Once connected, the agent can use WordPress Studio tools, such as creating sites, running WP-CLI commands, and taking screenshots of a page or of a local site by its name or folder. It can also read the instruction files and skills already in the site’s folder. The agent also gets:

- **WordPress Studio’s instructions and skills, on demand.** Clients that support the MCP Skills extension receive your enabled global skills (`~/.studio/skills`)—and, when running `studio mcp` directly, WordPress Studio’s own skills—over the Skills extension automatically. Other clients call `studio_instructions` to load them on demand without filling every conversation’s context.
- **Local and WordPress.com sites.** The agent can work on your local WordPress Studio sites and on your WordPress.com sites, and can copy content between them.
- **A picker for your site’s look and layout.** When you start a site, the agent can show rendered design options to choose from. In agents that render MCP Apps, such as Codex, you click an option. In other agents, the agent shows the previews in the chat and you reply with your choice. See [Designing a site](https://wordpress.studio/docs/studio-code/#designing-a-site).
- **A WordPress tab.** In agent apps that render MCP Apps and support sidebar entries, a **WordPress** tab lists your local WordPress Studio sites and your WordPress.com sites.
- **Site images.** When you’re logged in to WordPress.com, or have connected OpenAI with an API key, Google Gemini, Meta, or xAI in WordPress Studio, the agent can generate site images through WordPress Studio. Codex uses its own image tool instead. See [Image generation in WordPress Studio Code](https://wordpress.studio/docs/studio-code/image-generation/).
- **Fewer approval prompts.** WordPress Studio tells the agent which tools only read, or only change this computer, so agents like Codex don’t ask for approval before each of those calls.

## Troubleshooting

### Why does the Agents page say Not installed?

WordPress Studio didn’t find that app on your computer. Install the app, then open the **Agents** page again. Each agent’s setup page lists where WordPress Studio looks for it. To connect an app WordPress Studio doesn’t list, see [Connect other AI agents to WordPress Studio](https://wordpress.studio/docs/mcp-on-studio/other-agents/).

### Why doesn’t my agent see WordPress Studio after I install the plugin?

The agent loads plugins when a session starts. Start a new session or chat. In Claude Code, you can run `/reload-plugins` instead. For Codex in the ChatGPT app, restart the app. In Cursor, run **Developer: Reload Window**. In Google Antigravity, start a new conversation.

### Why does the Agents page say an app couldn’t install the WordPress Studio plugin?

WordPress Studio installs the plugin with the agent app’s own command, and that command failed. The error reads “Claude Code couldn’t install the WordPress Studio plugin:” or the same for another app, followed by the last line of the command’s output. Click **Retry**. If it fails again, install the plugin from the terminal, using your agent’s setup page, to see the full output.

### Why can’t my agent generate images through WordPress Studio?

WordPress Studio needs a provider that makes images. Log in to WordPress.com, or connect OpenAI with an API key, Google Gemini, Meta, or xAI in **Settings → Model providers**. See [Providers in WordPress Studio](https://wordpress.studio/docs/providers/).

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
