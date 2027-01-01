# WordPress Studio CLI

WordPress Studio CLI is the `studio` command. Use it to create and run local sites, share previews, publish and pull sites, get a domain, and run WP-CLI from your terminal.

It works whether the [WordPress Studio](https://wordpress.studio/docs/) app is open or not. It comes with the app, and you can also install it on its own.

**Applies to:** macOS, Windows, and Linux. The CLI comes with the WordPress Studio app, except the Microsoft Store version. You can also install it with the standalone installer or from npm as [wp-studio](https://www.npmjs.com/package/wp-studio). Commands for previews, domains, and publishing to or pulling from WordPress.com and Pressable need a WordPress.com account.

Use the CLI to:

- Manage local WordPress Studio sites.
- Create and update previews on WordPress.com.
- Publish and pull sites.
- Find, buy, and point domains on WordPress.com.
- Run WP-CLI commands, on a local site or a live one.
- Work with AI coding agents. Every site comes with an `AGENTS.md` file.
- Add WordPress Studio to scripts and build steps.

## Installation

Choose one way to install the CLI. If you already have the WordPress Studio app, turn on the CLI in its settings.

### Turn on the CLI in the WordPress Studio app

1.  <span id="wordpress-studio-app"></span>Open WordPress Studio.
2.  Press ⌘, (Ctrl+, on Windows and Linux) to open **Settings**.
3.  On the **General** page, turn on **Enable the CLI in your terminal**.

No password is needed. WordPress Studio turns this option on the first time you open the app, unless you turned it off before. You can also open **Settings** with the **Settings** button at the bottom of the sidebar.

![The General page of WordPress Studio Settings, showing the Enable the CLI in your terminal switch.](../../../screenshots/images/settings-studio-cli.webp)

The option isn’t available in the Microsoft Store version of WordPress Studio, because that version can’t add `studio` to your `PATH`. Use the standalone installer or npm instead. If you installed the CLI with the standalone installer, the option is turned on and can’t be changed in the app.

### Install with the standalone installer

<span id="standalone-installer"></span><span id="macos--linux"></span>On macOS or Linux:

```bash
curl -fsSL https://wordpress.studio/install.sh | bash
```

<span id="windows-powershell"></span>On Windows, in PowerShell:

```powershell
irm https://wordpress.studio/install.ps1 | iex
```

Open a new terminal so `studio` is on your `PATH`, then check that it works:

```bash
studio --help
```

### Install with npm

<span id="npm"></span>Install the `wp-studio` package globally:

```bash
npm install -g wp-studio
```

If you also have the WordPress Studio app, the npm copy usually comes first on your `PATH` and doesn’t update with the app. When the app has a newer `studio` command, the npm CLI tells you so and suggests `npm uninstall -g wp-studio`, so you use the app’s.

### Update the CLI

The standalone CLI asks once in your terminal whether to enable automatic updates. If you agree, updates download in the background and take effect the next time you launch the CLI. A new version may restart running sites when it connects to the process manager.

Run `studio update` to update manually. You can change your preference at any time.

```bash
studio update --auto-updates
studio update --no-auto-updates
```

Set `STUDIO_CLI_DISABLE_AUTO_UPDATES=1` to disable background updates for an environment. Manual updates still work.

When you use `studio mcp`, the CLI tells the connected agent when a newer version is available. After updating, reconnect the MCP server to use the new version.

The CLI bundled with WordPress Studio updates through the app. For npm installations, run `npm update -g wp-studio`.

### Uninstall the CLI

<span id="uninstall"></span>To remove a CLI installed with the standalone installer:

```bash
studio uninstall
```

This stops your running sites and removes the CLI and its `PATH` entry. Your sites and your WordPress Studio configuration, which lives in `~/.studio/config.json`, stay. Add `--purge` to also delete `~/.studio`.

| Installed with       | How to remove it      |
| -------------------- | --------------------- |
| Standalone installer | `studio uninstall`    |
| npm                  | `npm rm -g wp-studio` |
| WordPress Studio app | Uninstall the app     |

## Usage

<span id="getting-help"></span>Commands that manage local sites, such as `studio create` or `studio start`, are top-level commands. Other commands are grouped by area:

```bash
studio <area> <command> [options]
```

Most commands run on the WordPress Studio site in the current directory. To target another site, add `--path`:

```bash
studio <area> <command> --path /path/to/site
```

To see every command, run `studio --help`:

```text
WordPress Studio CLI

Commands:
  studio auth                        Manage authentication
  studio code                        AI agent for building and managing WordPress sites
  studio create                      Create a new site
  studio list                        List sites
  studio start                       Start site
  studio stop                        Stop site(s)
  studio delete [sites..]            Delete a site and its chats
  studio status                      Get status of site
  studio checkpoint                  Save and restore checkpoints of a site’s files and
                                     database
  studio email                       Read the email a site sent, which WordPress Studio
                                     saves instead of delivering
  studio push                        Push your local site to a WordPress.com site, or
                                     publish it to Spacefast
  studio pull                        Pull a WordPress.com or Pressable site to your local
                                     site
  studio import <import-file>        Import a backup file to site
  studio export [export-file]        Export site to a backup file
  studio export-static [output-dir]  Export site as static HTML files
  studio ui                          Start the local Studio web UI and open it in your
                                     browser
  studio uninstall                   Uninstall the standalone Studio CLI
  studio telemetry [action]          Check or change whether usage data is shared
  studio preview                     Manage preview sites
  studio domain                      Find, buy and manage domains on WordPress.com
  studio config                      Manage site configuration
  studio wp                          WP-CLI
  studio blueprint                   Browse and use blueprints
  studio mcp                         MCP server for AI agents

Options:
  -p, --path     Path to the WordPress files         [string] [default: Current directory]
  -v, --version  Show version number                                             [boolean]
  -h, --help     Show help                                                       [boolean]
```

Every command and subcommand supports `--help`, for example `studio preview create --help` or `studio config set --help`.

## Log in to WordPress.com

<span id="authentication-commands"></span>Previews, domains, and publishing to or pulling from WordPress.com and Pressable need a WordPress.com login.

```bash
studio auth login      # Log in to WordPress.com
studio auth status     # Check which account is logged in
studio auth logout     # Log out and clear stored credentials
```

`studio auth login` opens WordPress.com in your browser and prints the same address, so you can open it on another device. Approve the connection, then paste the token it gives you at the **Authentication token:** prompt. The command needs a terminal you type in. Run by a script or an agent while you’re logged out, it stops with “Login requires an interactive terminal. Run `studio auth login` in your own terminal.”

If you run a command that needs a login while logged out, the CLI asks “You’re not logged in to WordPress.com. Log in now?” Answer yes to log in and continue. If you answer no, or the command runs without a terminal, for example from a script, it stops and asks you to run `studio auth login` in your own terminal.

The first time you log in, the CLI shows a one-time notice that new usage data is linked to your WordPress.com account. See [Check or change usage data sharing](#check-or-change-usage-data-sharing).

## Manage local sites

| Command             | What it does                             |
| ------------------- | ---------------------------------------- |
| `studio create`     | Creates a new local site                 |
| `studio list`       | Lists your local sites                   |
| `studio status`     | Shows the status and details of a site   |
| `studio email list` | Lists the emails a site sent             |
| `studio email show` | Shows one email a site sent              |
| `studio start`      | Starts a site                            |
| `studio stop`       | Stops a site, or every site with `--all` |
| `studio delete`     | Deletes sites and their chats            |
| `studio config get` | Shows a site’s settings                  |
| `studio config set` | Changes a site’s settings                |

<span id="local-site-management-commands"></span>Earlier versions grouped these commands under `studio site`, for example `studio site create` and `studio site set`. Those forms still work but are deprecated. Use `studio create` and `studio config set` instead.

### Create a site

<span id="creating-a-local-site"></span>Run `studio create` from an empty directory, or from a directory with a WordPress site that isn’t in WordPress Studio yet.

```bash
# Create a site in the current directory, with the default options
studio create

# Create a site with a custom domain and HTTPS
studio create --https --domain hello.wp.local

# Create a site in another directory
studio create --path /path/to/site

# Create a site that keeps WordPress up to date automatically
studio create --wp auto-update
```

The CLI creates the site, starts it, and opens its front page in your browser. If the site comes from a Blueprint that sets a `landingPage`, it opens that page instead. Add `--skip-browser` to leave the browser closed. Add `--no-start` to create the site without starting it. WordPress is still installed, so commands such as `studio wp` and `studio export` work on the site right away. Run `studio create --help` for every option.

### Create a site from existing content

<span id="creating-a-site-from-existing-content"></span>Use `--from` to build a site from static content. This can be compiled build output, a directory, a zip archive, or a URL. With a URL, WordPress Studio recreates the site from the live website and names it after the site’s title.

```bash
# Create a site from a directory of static files
studio create --from ./build

# Create a site from a live website
studio create --from https://example.com
```

### Create a site from a Blueprint

<span id="creating-a-local-site-using-blueprints-gallery"></span>The [Blueprints library](https://wordpress.studio/docs/blueprints/) is available in the CLI too.

```bash
# List the Blueprints in the library
studio blueprint list

# Create a site from a Blueprint in the library
studio blueprint use <blueprint-slug> --name "<site-name>"
```

`studio create --blueprint` takes a library slug, a Blueprint URL, a JSON file, a folder, or a zip bundle, so you can combine it with the other `create` options:

```bash
studio create --blueprint <blueprint-slug> --name "<site-name>" --path /path/to/site
```

A URL is always fetched. A file at the given path wins over a library slug with the same name.

### List and inspect sites

```bash
# List every local site in WordPress Studio
studio list

# Show the status of the site in the current directory
studio status

# Show the status of a site by path
studio status --path /path/to/site
```

<span id="listing-and-inspecting-sites"></span>`studio status` shows:

- Whether the site is running.
- The local URL, for example `http://localhost:PORT`.
- **Email**, the folder where the site saves the emails it sends, as `.eml` files.
- Key settings: PHP version, WordPress version, file access, Xdebug, and the admin credentials.

### Read the email a site sends

<span id="reading-site-email"></span>A local site does not deliver email. WordPress Studio saves each message the site sends, for example from a contact form or a password reset, so you can check it. Use `studio email` to read the messages from the terminal:

```bash
# List the emails the site in the current directory sent, newest first
studio email list

# Show the newest email: its headers and its text, or its HTML if it has no text
studio email show

# Show one email by the ID that the list gives
studio email show 20261217-101500-000002-bbbbbb.eml

# Get the list, or one email with its HTML, as JSON
studio email list --format json
studio email show --format json
```

### Start and stop sites

```bash
# Start or stop the site in the current directory
studio start
studio stop

# Start or stop a site by path
studio start --path /path/to/site
studio stop --path /path/to/site

# Stop every running site
studio stop --all
```

<span id="starting-and-stopping-sites"></span>Starting a site launches the local services it needs to open in a browser. Stopping it shuts them down.

If another app already uses the port a site needs, `studio start` stops and names that app and the port, for example “nginx is using port 8881, which this site needs. Quit it and try again”. For ports 80 and 443, which custom domains use, you can also turn off the site’s custom domain to use `localhost`.

### Delete a site

<span id="deleting-a-local-site"></span>`studio delete` removes a site from WordPress Studio, together with its WordPress Studio Code chats.

```bash
# Remove the site from WordPress Studio and move its directory to the trash
studio delete

# Remove the site from WordPress Studio but keep its files
studio delete --no-files

# Delete several sites at once, by path or ID
studio delete /path/to/site-one /path/to/site-two

# Show what would be deleted, without deleting anything
studio delete /path/to/site-one --dry-run
```

If the CLI can’t move a site’s files to the trash, it still removes the site and warns “The site was removed from WordPress Studio. To finish, delete”, followed by the folders to delete.

### Change site settings

```bash
studio config set [options]
studio config get [<key>]
```

<span id="configuring-site-settings"></span>With `studio config set`, you can:

- Change the PHP version or WordPress version. Use `--wp auto-update` to let WordPress update itself.
- Change the site name, custom domain, or HTTPS.
- Change the local port with `studio config set --port 9010`. Choose an available port from 1024 to 65535 that browsers allow. A running site restarts, and when the localhost address changes, WordPress Studio updates links to the previous address in the site's database.
- Switch file access.
- Set the number of PHP workers with `--php-workers`, from 1 to 64 (default 4). Workers cap how many requests the site serves at once. See [PHP workers](https://wordpress.studio/docs/php-runtimes/#php-workers).
- Turn debugging features on or off. See [Debug a site from the terminal](https://wordpress.studio/docs/cli/#debug-a-site-from-the-terminal).

`studio config set --wp <version>` also works on a site that has never been started. If changing the admin credentials fails, WordPress Studio restores the previous credentials and tells you. Run `studio config set --help` for every option.

### Debug a site from the terminal

```bash
# Turn on Xdebug, or turn it off
studio config set --xdebug
studio config set --no-xdebug

# Write PHP errors to wp-content/debug.log
studio config set --debug-log

# Show PHP errors in the page
studio config set --debug-display

# Load unminified WordPress JavaScript and CSS
studio config set --script-debug

# Set the value wp_get_environment_type() returns
studio config set --environment-type staging

# Show the current value of a setting
studio config get xdebug
```

`studio config set` accepts these debug options. Each one matches a setting on the **Development** page of the site’s settings in the app.

| Option                      | What it sets                                                                                                                                      |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--xdebug`                  | Turns Xdebug on for the site. Only one site can have Xdebug on at a time. See [Xdebug in WordPress Studio](https://wordpress.studio/docs/xdebug/) |
| `--debug-log`               | Sets `WP_DEBUG` and `WP_DEBUG_LOG`, so PHP errors go to `wp-content/debug.log`                                                                    |
| `--debug-display`           | Sets `WP_DEBUG` and `WP_DEBUG_DISPLAY`, so PHP errors show in the page                                                                            |
| `--script-debug`            | Sets `SCRIPT_DEBUG`, so WordPress loads unminified JavaScript and CSS                                                                             |
| `--environment-type <type>` | Sets `WP_ENVIRONMENT_TYPE` to `local`, `development`, `staging`, or `production`                                                                  |

To turn off an on/off option, add `no-` to its name, such as `--no-debug-log`. You can combine options in one command. If the site is running, WordPress Studio restarts it to apply the change. `studio config get` reads each setting back by the same name without the dashes, such as `studio config get debug-log`. `studio create` doesn’t take these options, so set them after you create the site.

If another site already has Xdebug on, `studio config set --xdebug` stops with this error:

```text
Only one site can have Xdebug enabled at a time. Disable Xdebug on "<site name>" first.
```

For what each setting does, see [Debugging in WordPress Studio](https://wordpress.studio/docs/debugging/).

## Share previews

<span id="preview-site-commands"></span><span id="listing-preview-sites"></span>A [preview](https://wordpress.studio/docs/preview-sites/) is a temporary copy of your site on WordPress.com that anyone with its preview link can open. Preview commands need a WordPress.com login.

| Command                        | What it does                                                                                                                                                                               |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `studio preview create`        | Creates a preview of the site and prints its preview link. Add `--name` to name it, and `--live-site` with a connected site’s ID, or `none`, to choose which live site it shows changes to |
| `studio preview list`          | Lists the site’s previews. Add `--all` for the previews of every local site                                                                                                                |
| `studio preview update <host>` | Updates a preview with your local changes. Add `--overwrite` to update it from another site folder than the one it was made from                                                           |
| `studio preview status <host>` | Shows whether the preview or its local site changed since the last update                                                                                                                  |
| `studio preview launch <host>` | Opens the WordPress.com checkout that makes the preview your live site                                                                                                                     |
| `studio preview set <host>`    | Changes a preview’s settings, such as its name                                                                                                                                             |
| `studio preview delete <host>` | Deletes a preview, or every preview with `--all`                                                                                                                                           |

### Create a preview

```bash
cd /path/to/your/studio-site
studio preview create
```

<span id="creating-a-preview-site"></span>Or name the site directory:

```bash
studio preview create --path /path/to/your/studio-site
```

The CLI validates the site, archives and uploads it, and prints the preview link:

```text
✔ Archive created
✔ Archive uploaded
✔ Preview site available at: https://wrenandbarley.wpcomstaging.com/?share=…
✔ Preview site saved to Studio
```

When WordPress.com offers a plan for the preview, the CLI also prints a **Make it your live site** link. See [Make a preview your live site](https://wordpress.studio/docs/preview-sites/#make-a-preview-your-live-site).

### Update or delete a preview

<span id="updating-and-deleting-preview-sites"></span>Each preview is identified by its host, for example `example-preview.wpcomstaging.com`. Run `studio preview list` to find it.

```bash
# Update a preview with your local changes
studio preview update <host>

# Delete a preview
studio preview delete <host>

# Delete all of your previews
studio preview delete --all
```

## Publish and pull

<span id="syncing-with-wordpresscom-and-pressable"></span>Use `studio push` to publish a local site to its connected WordPress.com, Pressable, Spacefast, or SSH site, and `studio pull` to bring a WordPress.com, Pressable, or SSH site into the local site. WordPress.com and Pressable sites need a WordPress.com login; Spacefast and SSH work with their own connections. See [Publish and pull your site](https://wordpress.studio/docs/sync/).

```bash
# Publish the local site to its connected website
studio push

# Pull the connected website into the local site
studio pull

# Choose the website by URL or ID, and publish only some parts of the site
studio push --remote-site example.com --options plugins,themes

# See which website a push would replace, and with what, without pushing
studio push --remote-site example.com --dry-run

# Publish a static copy to Spacefast
studio push --remote-site spacefast

# Push to or pull from a WordPress site over SSH (Beta)
studio push --remote-site ssh:user@example.com:/var/www/html
studio pull --remote-site ssh:acme-production:/var/www/html
```

`--options` takes a comma-separated list of `all`, `sqls` (the database), `uploads`, `plugins`, `themes`, and `contents`. With `studio push`, `--include-only` limits the push to the paths you list, from what `--options` selected. Give them relative to `wp-content`, such as `--options=themes --include-only=themes/my-theme`; a path that isn't there stops the push. For Spacefast, `--remote-site spacefast:<space>` takes a Space’s ID, URL, or slug. See [Publish a static copy to Spacefast](https://wordpress.studio/docs/sync/#publish-a-static-copy-to-spacefast) and [Publish and pull over SSH](https://wordpress.studio/docs/sync/#publish-and-pull-over-ssh).

Without `--remote-site`, both commands use the local site’s connected website when it has only one. When it has several, they ask which one in a terminal and stop with the list of `--remote-site` values otherwise.

Before replacing anything, both commands name the website, its environment, and what they replace. In a terminal they ask you to confirm, and the default answer is No, unless you just picked the website from a list. Without a terminal, for example in a script, they print the summary and continue. `--dry-run` shows the same summary and stops without pushing or pulling.

When a push to WordPress.com, Pressable, or an SSH site includes the database, `studio push` warns that users aren’t published and that posts by authors who aren’t users of the live site are credited to an administrator of the live site. The push leaves the website’s `wp-config.php` as it is.

A push to a WordPress.com site goes over SSH, with nothing to set up: WordPress Studio turns SSH on for a site set to SFTP only, uses a key of its own for that push and removes it afterwards, and clears the site’s edge cache. Your own SSH keys aren’t used. Pressable sites, and WordPress.com sites on a plan without SSH, are still published through Jetpack Backup.

## Get a domain

Domain commands find, buy and manage domains on WordPress.com, and need a WordPress.com login. They act on the WordPress.com site the local site is connected to, or the one `--remote-site` names by its ID or address. `studio domain search` and `studio domain check` work without a site; with one, they show which domains its plan pays the first year of.

| Command                                                   | What it does                                                                                                                                     |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `studio domain search <query..>`                          | Suggests available domains with their prices. Add `--tlds com,io` to choose the endings and `--count` for how many                               |
| `studio domain check <domains..>`                         | Shows whether each domain can be registered, transferred from another registrar, or connected, and its price                                     |
| `studio domain add <domain>`                              | Adds the domain to the cart and opens WordPress.com checkout. For a domain you already own, add `--transfer` (with `--auth-code`) or `--connect` |
| `studio domain list`                                      | Lists the site’s domains, or every domain of your account with `--all`                                                                           |
| `studio domain primary <domain>`                          | Makes one of the site’s domains the address it shows under                                                                                       |
| `studio domain dns list <domain>`                         | Shows a domain’s DNS records                                                                                                                     |
| `studio domain dns add <domain> <type> <name> <value>`    | Adds a DNS record. The name is `@` for the domain itself, or a subdomain such as `www`                                                           |
| `studio domain dns remove <domain> <type> <name> [value]` | Removes the record with that value, or every record of that type and name                                                                        |
| `studio domain nameservers <domain> [nameservers..]`      | Shows a domain’s nameservers, or sets them. `--wpcom` uses WordPress.com’s again                                                                 |

```bash
# Find a domain for the site, then buy it
studio domain search family farm
studio domain add familyfarm.blog

# Point a domain you own at the site, keeping it at its registrar
studio domain add example.com --connect
```

`studio domain add` never pays: you complete the purchase at WordPress.com checkout. Add `--no-open` to print the checkout link instead of opening it. These are WordPress.com domains; a local site’s own address, such as `mysite.local`, is set with `studio config set --domain`.

### A domain for a site hosted elsewhere

For a site WordPress.com doesn’t host, such as one on Pressable, and outside any site, `studio domain add` buys the domain on its own. Once it is yours, point it at the site’s host with the DNS records the host gives, or with the host’s nameservers:

```bash
studio domain add example.com --remote-site mysite.example.net

# The records the host asks for, here an address and a verification record
studio domain dns remove example.com A @
studio domain dns add example.com A @ 192.0.2.10
studio domain dns add example.com CNAME www example.com
studio domain dns add example.com TXT @ "host-verification=abc123"

# Or let the host serve the domain's DNS
studio domain nameservers example.com ns1.host.example ns2.host.example
```

`studio domain dns remove example.com A @` also removes the address records WordPress.com sets. DNS records on WordPress.com take effect only while the domain uses WordPress.com’s nameservers.

## Import and export

<span id="importing-and-exporting"></span>Use `studio import` and `studio export` to import and export [backup files](https://wordpress.studio/docs/import-export/).

```bash
# Import a backup file into the local site
studio import /path/to/backup.zip

# Export the full site
studio export /path/to/backup.zip

# Export only the database
studio export /path/to/database.sql --mode db
```

Exports can be `.zip` or `.tar.gz`. Database-only exports can also be `.sql`. Use `--mode content` to export only the site content. Use `--mode blueprint` to export the full site as a `.zip` Blueprint, which opens in WordPress Studio as a new copy of the site. It holds everything a full export does, users and their email addresses included, so share it only with people who may see all of that. Whoever opens it signs in with the admin account WordPress Studio gives the new site.

Before `studio import` or `studio pull` changes the site, it saves a **Before import** or **Before pull** [checkpoint](#save-and-restore-checkpoints) of it, unless automatic checkpoints are turned off or the site hasn’t changed since its latest checkpoint. If the checkpoint can’t be saved, the command stops without changing the site.

### Export static HTML

`studio export-static` exports the site as static HTML files you can host anywhere. If the site is stopped, WordPress Studio starts it for the export, then stops it.

```bash
# Export to a folder named after the site's folder, followed by -static
studio export-static

# Export to a folder, for the address where you'll host it
studio export-static /path/to/folder --base-url https://example.com
```

Links in pages are root-relative, so the export works at any address. Feeds, the sitemap and social tags need full URLs: set the address for them with `--base-url`. If the folder isn’t empty, add `--overwrite` to replace its contents.

## Save and restore checkpoints

Use `studio checkpoint` to save a site’s files and database as a checkpoint, and to return the site to one. These are the checkpoints the app lists in the site’s settings. See [Checkpoints](https://wordpress.studio/docs/sites/#checkpoints).

```bash
# Save a checkpoint of the site in the current directory, with an optional name
studio checkpoint create --name "Before redesign"

# List the site's checkpoints, newest first, as a table or as JSON
studio checkpoint list
studio checkpoint list --format json

# Restore the site to a checkpoint, or delete one, by its ID from the list
studio checkpoint restore <id>
studio checkpoint delete <id>

# Delete all of the site's checkpoints
studio checkpoint delete --all
```

`studio checkpoint list` shows each checkpoint’s ID, date, and origin. `studio checkpoint restore` first saves the site as it is as a **Before restore** checkpoint, then rewrites the site’s files and database; when the site hasn’t changed since its latest checkpoint, it keeps that one to undo the restore. A running site stops during the restore and starts again after it. In a terminal, `restore` and `delete` ask you to confirm; run from a script, they don’t.

## Run WP-CLI commands

<span id="using-wp-cli-through-wordpress-studio"></span><span id="2-automated-debugging-and-wp-cli-operations"></span>`studio wp` runs [WP-CLI](https://developer.wordpress.org/cli/commands/) on a WordPress Studio site. You don’t need to install WP-CLI. WordPress Studio comes with WP-CLI 3.0.1 and sets the environment, paths, and credentials for the site, so commands work on the right database and files. It keeps the PHP code that WP-CLI and WordPress compile in a cache under `~/.studio/opcache`, so after the first `studio wp` call on a site, the next ones start faster. A file you change is compiled again. WP-CLI runs without a PHP memory limit, so large imports and other long commands aren’t stopped by the 512 MB limit that applies to the site’s pages.

```bash
studio wp [<wp-cli-command>] [<wp-cli-arguments>...]
```

Run these from the site’s root directory, or add `--path`:

```bash
# Check the WordPress version
studio wp core version

# List installed plugins
studio wp plugin list

# Run database upgrades
studio wp core update-db

# List plugins of a site by path
studio wp plugin list --path /path/to/site
```

Run `studio wp help` or `studio wp help <command>` for every WP-CLI command.

### Run WP-CLI on a live site

Add `--remote-site` to run the command on a live site’s server instead, over SSH, with the site’s plugins and theme loaded:

```bash
# A WordPress.com site with hosting features, by its URL or ID
studio wp --remote-site example.com plugin list

# A site you connected over SSH, by its address or URL
studio wp --remote-site ssh:deploy@example.com:/var/www/html option get home
```

The site is one of your WordPress.com sites, or a site you connected in WordPress Studio, for live work or to push to it. On WordPress.com, WordPress Studio gives the site an SSH key of its own, turns SSH on if the site is set to SFTP only, and clears the site’s edge cache after the command. The command reads its input from a pipe, as in `studio wp --remote-site example.com eval-file - < script.php`, and can’t ask questions: add `--yes` to commands that confirm.

## Start WordPress Studio Code

<span id="wordpress-studio-code"></span>`studio code` starts [WordPress Studio Code](https://wordpress.studio/docs/studio-code/), the agent, as a chat in your terminal. `studio ai`, the command’s older name, still works and points you to `studio code`.

```bash
studio code                            # Start a new chat
studio code "Create a portfolio site"  # Start with a first message
studio code sessions list              # List saved chats
studio code sessions resume latest     # Resume the most recent chat
studio code sessions delete <id>       # Delete a saved chat
```

`sessions resume` and `sessions delete` take a session ID, an ID prefix, or `latest`, and show a picker when you leave it out. See [Terminal-specific guidance](https://wordpress.studio/docs/studio-code/#terminal-specific-guidance) for every option.

`studio code --json "<message>"` runs one turn without the chat and prints its events as JSON, for scripts. No one can answer the agent in such a run, so it makes choices such as a site’s design itself, and it declines a delete or a push you didn’t ask for instead of waiting for your approval. The run finishes, and the reply says what wasn’t run. To have the agent do it, name the action in your message.

## Open WordPress Studio in your browser

<span id="wordpress-studio-in-your-browser"></span>`studio ui` starts the WordPress Studio interface as a local web app and opens it in your browser. It shows the same sites, chats, and site preview as the desktop app, including attachments and generated images in WordPress Studio Code.

```bash
# Start it and open your browser
studio ui

# Use a specific port, without opening the browser
studio ui --port 8080 --no-open
```

Press Ctrl+C in the terminal to stop it.

## Run the MCP server

<span id="mcp-server"></span>`studio mcp` runs WordPress Studio’s MCP (Model Context Protocol) server. It lets AI agents create, configure, and inspect your local sites and work with your WordPress.com sites, and it serves WordPress Studio’s instructions and skills to the agent on demand. You don’t usually run it yourself. Add it to your agent’s MCP configuration instead. See [MCP on WordPress Studio](https://wordpress.studio/docs/mcp-on-studio/).

## Check or change usage data sharing

`studio telemetry` shows whether WordPress Studio shares [usage data](https://wordpress.studio/docs/telemetry/), and turns sharing on or off. The app and the CLI use the same setting.

```bash
studio telemetry        # Show the current setting
studio telemetry off    # Stop sharing usage data
studio telemetry on     # Share usage data again
```

When you’re logged in to WordPress.com, new usage data is linked to your account. The CLI says so once in your terminal, when you run `studio auth login` or the next command after you log in. Scripts and agent apps that run the CLI without a terminal don’t show the notice.

## Use the CLI with AI coding agents

<span id="using-wordpress-studio-cli-with-ai-coding-agents"></span><span id="typical-workflows-with-ai-agents"></span><span id="best-practices-when-using-ai-agents-with-wordpress-studio-cli"></span>Agents that can run shell commands, such as Claude Code and Cursor, can run `studio` commands for you. They can tell that a project is a WordPress Studio site, manage sites, previews, and WP-CLI tasks with `studio` commands, and use the output to guide their next change.

<span id="1-spinning-up-and-managing-a-local-site"></span>For example, you might ask _“Set up a new local WordPress site using PHP version 8.2 using WordPress Studio in this folder, start it, and tell me the local URL.”_ The agent might run these commands:

```bash
studio create --php 8.2
studio start
studio status
```

<span id="3-creating-and-updating-preview-sites-for-review"></span>You might also ask _“Create a preview of this project and give me the preview link. Then, after each code change, update the same preview.”_ The agent might run these commands:

```bash
studio auth status             # you run studio auth login if needed
studio preview create          # the first time
studio preview update <host>   # after each change
```

When you work with an agent:

- **Work from the site’s root directory.** Many commands use the current directory. Ask the agent to `cd` into the site’s folder or to use `--path`.
- **Set limits in your request.** Mention “use the `studio` CLI” and any limits, such as “Don’t delete existing sites,” “Ask for confirmation before running database migrations,” or “Only run read-only `studio wp` commands.”
- **Review commands that delete.** `studio delete` removes a site and its chats, and `studio preview delete` removes previews. Ask the agent to show the commands it plans to run first.
- **Log in yourself.** Commands that need WordPress.com, such as `studio preview` and `studio domain`, need a login an agent can’t complete. Run `studio auth login` in your own terminal, and check the account with `studio auth status`.

## Troubleshooting

### Why does my terminal say studio isn’t found?

After you install with the standalone installer, open a new terminal so `studio` is on your `PATH`. If you use the CLI that comes with the app, check that **Enable the CLI in your terminal** is turned on in **Settings → General**. The “not found” message comes from your shell, not from WordPress Studio.

### Why can’t I turn off WordPress Studio CLI for terminal?

You installed the CLI with the standalone installer, so **Enable the CLI in your terminal** stays on. Run `studio uninstall` to remove that CLI.

### Why does a command ask me to log in?

Previews, domains, and publishing to or pulling from WordPress.com and Pressable need a WordPress.com login. Answer yes to log in and continue, or run `studio auth login` first. Scripts can’t answer the prompt, so log in before you run them.

### Why does studio push or pull say my site requires hosting features?

A WordPress.com site needs its hosting features activated before WordPress Studio can publish to it or pull from it. The message gives a link of the form `https://my.wordpress.com/sites/<site>?activate-hosting=true`. Open it to activate them, or, on a plan without hosting features, to choose a plan that includes them. Then run the command again.

### Why does studio site create still work?

The `studio site` commands are deprecated but still work. Use `studio create` and `studio config set` instead.

## Related

- [Share a preview of your site](https://wordpress.studio/docs/preview-sites/)
- [Publish and pull your site](https://wordpress.studio/docs/sync/)
- [WordPress Studio Code](https://wordpress.studio/docs/studio-code/)
- [MCP on WordPress Studio](https://wordpress.studio/docs/mcp-on-studio/)
- [PHP runtimes](https://wordpress.studio/docs/php-runtimes/)
- [Import and export sites](https://wordpress.studio/docs/import-export/)
- [Blueprints](https://wordpress.studio/docs/blueprints/)
