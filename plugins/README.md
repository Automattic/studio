# WordPress Studio plugins

Plugins that bring [WordPress Studio](https://wordpress.studio/) to agent apps.

- [wp-studio](wp-studio): build, design, and manage WordPress sites from Codex in the ChatGPT app,
  from Claude Code, from Cursor, from Grok Build, and from Google Antigravity.

In WordPress Studio, open **Settings** → **Agents**. If your app shows **Installed**, skip the installation steps below.
For ChatGPT or Cursor, click **View plugin** and finish installing in
[ChatGPT’s plugin directory](https://chatgpt.com/plugins/plugins_6ad3ad9e33f48191b7ee5f08bf3b6e7e?open_in_app)
or [Cursor’s marketplace](https://cursor.com/marketplace/wordpress/wp-studio).
For other apps, click the button next to the app’s name.

## Install in Codex

To install from the terminal, sign in to Codex with your ChatGPT account and run this command.

```bash
codex plugin add wp-studio@openai-curated-remote
```

Restart the ChatGPT app afterwards. The app ships its own Codex at
`/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex`.

## Install in Claude Code

```bash
claude plugin marketplace add Automattic/studio-plugins
claude plugin install wp-studio@studio
```

Claude Code runs the plugin with the Node.js on your `PATH`, version 22 or later. Start a new session
afterwards, or run `/reload-plugins`. To update, run `claude plugin update wp-studio@studio`.

## Install in Cursor

In a chat with Cursor's agent, type `/add-plugin wp-studio`, or add it from
[Cursor's marketplace](https://cursor.com/marketplace/wordpress/wp-studio). To install it by hand
instead:

```bash
git clone --depth 1 https://github.com/Automattic/studio-plugins
mkdir -p ~/.cursor/plugins/local
cp -R studio-plugins/wp-studio ~/.cursor/plugins/local/WordPress-Studio
```

Then restart Cursor, or run **Developer: Reload Window**. Cursor names a local plugin after its
folder, so the folder name is what shows as WordPress Studio. Cursor runs the plugin with the
Node.js on your `PATH`, version 22 or later. To update, replace that folder with the one of a newer
clone. On a Teams or Enterprise plan, an admin can instead import Automattic/studio-plugins as a
team marketplace. Grok Bot doesn't list the plugin: it runs in the cloud, and Studio works with
sites on your computer.

## Install in Grok Build

```bash
grok plugin install Automattic/studio-plugins@claude-directory --trust
```

Grok Build gives up on cloning a marketplace after 15 seconds, sooner than this repository, which
carries the Studio CLI, takes. So it installs the plugin of the `claude-directory` branch, which
downloads the CLI the first time it starts. Grok Build runs the plugin with the Node.js on your
`PATH`, version 22 or later. Start a new session afterwards. To update, run
`grok plugin update wp-studio`.

## Install in Antigravity

```bash
agy plugin install https://github.com/Automattic/studio-plugins/tree/trunk/wp-studio
```

Antigravity keeps an installed plugin in a read-only folder, so the plugin unpacks the Studio CLI
in the data folder Antigravity gives it instead, and replaces it there when the plugin updates.
Start a new conversation afterwards. To update, install it again.

## Development

The plugins are developed in [Automattic/studio](https://github.com/Automattic/studio/tree/trunk/plugins)
and published to [Automattic/studio-plugins](https://github.com/Automattic/studio-plugins) with each
Studio release, versioned as that release and with the Studio CLI inside (`cli.tar.br`). Each release
replaces that repository's single commit, so cloning it never fetches older copies of the CLI. The
`claude-directory` branch holds the plugin for Anthropic's directory and Grok Build, which downloads
the CLI from the Studio release instead of carrying it. The `antigravity` branch holds the same
plugin with Antigravity's manifest alone, for Antigravity's marketplace, which takes plugins up to
64 MiB: unlike the other branches, it keeps a commit per release. Its README is
`wp-studio/.antigravity-plugin/README.md`, which the marketplace shows before install. Cursor's
marketplace lists a plugin from a repository's default branch, so the same plugin with Cursor's
manifest alone goes to [Automattic/cursor-studio-plugin](https://github.com/Automattic/cursor-studio-plugin),
which keeps a commit per release, as a listing stays on the commit Cursor last indexed. Open issues
and pull requests in Automattic/studio.

To try your changes, add the marketplace from your checkout (`codex plugin marketplace add ./plugins`,
`claude --plugin-dir ./plugins/wp-studio` for one Claude Code session, a copy of `plugins/wp-studio`
in `~/.cursor/plugins/local/WordPress-Studio`, as Cursor skips symlinks to folders outside it,
`grok plugin install ./plugins/wp-studio --trust`, or `agy plugin install ./plugins/wp-studio`, after
`agy plugin validate ./plugins/wp-studio`, whose one warning is about Codex's `.mcp.json`) and point the plugin at a Studio CLI build with
`STUDIO_CLI_BIN`. `npm run cli:bundle:plugin` builds the plugin with the CLI inside, the plugins for
Anthropic's directory, for Antigravity's marketplace and for Cursor's marketplace, and the CLI download to attach to the release.
