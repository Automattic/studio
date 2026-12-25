# Publish and pull your site

Publish your local site to WordPress.com, Pressable, or your own server over SSH, pull a website back into WordPress Studio, or work on the website directly.

To publish, connect your local site to the website, then click **Update…** in the **Publish** panel. To pull, click **Pull from live site…**. Pulling copies the website into your local site and leaves the website unchanged.

**Applies to:** the WordPress Studio app and WordPress Studio CLI. Publishing to WordPress.com or Pressable needs a WordPress.com account, a WordPress.com site on a paid plan with hosting features activated or a Pressable site with Jetpack enabled, and administrator access. Publishing a static copy needs a Spacefast account. Publishing or pulling over SSH (Beta) needs key-based SSH access and PHP on the server, and works in the desktop app, `studio ui` on the same computer, and the CLI.

In the app, publishing, pulling and [previews](https://wordpress.studio/docs/preview-sites/) all live under the **Publish** button above the site preview. To move a site to another host, [export it](https://wordpress.studio/docs/import-export/).

## Before you start

- A WordPress.com account, logged in to WordPress Studio. See [Connect to WordPress.com](https://wordpress.studio/docs/#connect-to-wordpresscom).
- A website on a paid WordPress.com plan with [its hosting features activated](https://wordpress.com/support/activate-your-plan/), or a Pressable site with Jetpack Security activated and connected. You can [activate hosting features from WordPress Studio](https://wordpress.studio/docs/sync/#activate-hosting-features). Sites on the Free or Pro (legacy) plans need an [upgrade](https://wordpress.com/support/manage-purchases/upgrade-your-plan/) first.
- [Administrator](https://developer.wordpress.com/docs/platform-features/user-management/#roles) access to the website.

### Compatible sites

<span id="wordpress-studio-sync-and-jetpack-backups"></span><span id="wordpresscom-sites"></span><span id="pressable-sites"></span>WordPress Studio publishes to a WordPress.com site over SSH, which comes with the hosting features of the site’s plan. There’s nothing to set up: WordPress Studio adds a key of its own to the site, which WordPress.com removes two hours after it was last used, and turns SSH on for a site that’s set to SFTP only. Your own SSH keys aren’t used or changed.

Pulling relies on [Jetpack Backups](https://jetpack.com/support/backup/). So does publishing to a Pressable site, or to a WordPress.com site on a plan without SSH, such as a Commerce trial. A WordPress.com site with hosting features has them already. A Pressable site must have one of these plugins activated and connected to WordPress.com:

- VaultPress Backup
- Jetpack Security
- Jetpack Complete

| Website                  | What you need to do                                                                                                                                                                                                                                                                                        |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WordPress.com, paid plan | [Activate hosting features](https://wordpress.studio/docs/sync/#activate-hosting-features), if you haven’t. Commerce plan sites are activated automatically.                                                                                                                                               |
| Pressable                | Activate and connect the Jetpack Security plugin, which Pressable includes. Use the same WordPress.com account in Jetpack and in WordPress Studio, or the site won’t appear in the list of sites to connect. See the [Pressable documentation](https://pressable.com/knowledgebase/studio-for-pressable/). |

### Hosting providers

To publish from WordPress Studio, connect an account in **Settings → Hosting**. [Providers in WordPress Studio](https://wordpress.studio/docs/providers/) covers that page in full.

- **WordPress.com** publishes to a new or existing WordPress.com site, or updates a site you host on Pressable. Click **Log in** to log in with your WordPress.com account. Once you’re logged in, its actions menu (**⋮**) has **Manage sites** and **Find a domain**.
- **[Spacefast](https://spacefast.com)** hosts a static copy of your site. See [Publish a static copy to Spacefast](https://wordpress.studio/docs/sync/#publish-a-static-copy-to-spacefast).
- **SSH** _(Beta)_ pushes to and pulls from a WordPress site on any server you reach over SSH with a key and PHP, and lets you work on that site directly. See [Publish and pull over SSH](https://wordpress.studio/docs/sync/#publish-and-pull-over-ssh).

**Default hosting provider** sets which provider **Destination** starts on when you publish a site you haven’t published or shared yet. You can choose another one there.

![The Destination menu open in the WordPress Studio Publish panel, with WordPress.com (The full WordPress, with a domain.), Spacefast (A static copy of your pages.), SSH Beta (A WordPress site on your own server.), and Connect to an existing site (Publish to a site you already have.).](../../../screenshots/images/publish-destination.webp)

## Bring an existing website into WordPress Studio

<span id="bring-an-existing-wordpresscom-site-into-wordpress-studio"></span>Choose where you want to work. A local copy lets you test changes before publishing. Opening a hosted site directly applies edits to that site immediately.

1.  Click **Add site** (**+**) next to **Sites** in the sidebar and choose **Existing site**.
2.  [Log in to WordPress.com](https://wordpress.studio/docs/#connect-to-wordpresscom) to see your WordPress.com and Pressable sites. You can also [use SSH](https://wordpress.studio/docs/sync/#publish-and-pull-over-ssh) without logging in.
3.  Choose a site by name and domain. Use **Search sites** to filter the list.
4.  Choose **Work locally**. If the local site already exists, it opens immediately. Otherwise, review the site name and empty destination folder and click **Create local site**.

WordPress Studio saves the connection and opens the new local site. The **Pulling changes…** notification shows the progress of the background transfer.

The picker lists sites you can connect. Pressable sites have a **Pressable** badge, and staging and development sites show their environment. Click **Refresh** to load the list again.

![Existing site in WordPress Studio, with Search sites, Use SSH and Refresh above the site list.](../../../screenshots/images/add-site-connect-signed-in.webp)

To add a WordPress site that’s already on your computer instead, see [Add a new site using an existing WordPress directory](https://wordpress.studio/docs/sites/#add-a-new-site-using-an-existing-wordpress-directory).

### Work on a hosted site directly

To work directly on the server, choose **Work on live site**, **Work on staging site**, or **Work on development site** when available. Check the site address before choosing where to work. Signing in makes your sites available under **Existing site**. A hosted site appears in the sidebar only when you choose to work on it directly. If you also choose **Work locally**, the two entries have separate chats.

A hosted site has a cloud icon in the sidebar’s **Sites** list, and its chats change the site on its own server, with no local copy. A new chat says so above the composer, for example “Edits here go live immediately.” On a site you reach over SSH, and on a WordPress.com site with hosting features, WordPress Studio Code runs WP-CLI with the site’s plugins and theme loaded, and reads and edits the site’s files on the server. It can’t write WordPress’s own files, such as `wp-admin`, `wp-includes`, and `wp-config.php`. On a Pressable site, or a WordPress.com site on a plan without SSH, the agent works through WordPress.com instead, so plugin and theme files are out of its reach. Before a big change your visitors would see at once, such as a new theme or edits to many posts, the agent [asks you first](https://wordpress.studio/docs/studio-code/#approve-actions-before-they-run). After it changes a WordPress.com site, WordPress Studio clears the site’s edge cache, so visitors see the change.

A hosted site has no local folder, so there’s no **Publish** panel and nothing to start or stop. In its place, the **Live** button above the site preview (**Staging** or **Development** for those sites) opens the site’s address with a **Site actions** (**⋯**) menu, and **Who can view** and **Plan** when the host offers them. The site menu has **Open in Browser**, **Manage on WordPress.com** for a WordPress.com site, and **Copy link**.

To hide a live WordPress.com site, choose **Hide from sidebar** from its site menu, then click **Hide**. For a site added over SSH, choose **Remove from sidebar**, then click **Remove**. The site stays on its server, your publishing connections keep working, and you can add the site back later and pick up its chats.

When a WordPress.com site’s plan includes hosting features that aren’t turned on yet, its chat shows “This site needs hosting features.” above the composer. Click **Activate** to [activate them](https://wordpress.studio/docs/sync/#activate-hosting-features).

### Chat with a site’s own agent

Some hosted sites come with agents of their own, which run on the site’s server. When a site has one, a new chat on that site shows an **Agent** picker in the composer, with **Studio** and each of the site’s agents. The chat starts with the site’s first agent. The model menu follows the agent: it lists WordPress Studio’s models for **Studio**, the agent’s own models when it offers a choice, and is hidden otherwise.

When the site has more than one agent, use **Agent** during a chat to choose which of them answers your next message. They share the chat on the site, so each one sees what the others said. The chat keeps your choice when you reopen it, and each reply shows which agent wrote it. Switching agents during a chat requires Agents API 0.33 or later on the site.

- **WordPress.com:** a site with a site agent lists it by its name, or as **Site agent**.
- **SSH:** a site that runs the Agents API plugin lists its agents. WordPress Studio signs in as the **WordPress user** you entered when you connected the site, or as the site’s only administrator when you left it blank, with an application password that’s limited to agent chat and kept in your system’s keychain.

## Connect a local site to an existing website

<span id="connect-wordpress-studio-to-an-existing-wordpresscom-site"></span>Use this when the site is already in WordPress Studio and the website already exists on WordPress.com or Pressable.

1.  In the sidebar, select the local site.
2.  Click **Publish** at the top right of the site preview.
3.  If you aren’t logged in, [log in to WordPress.com](https://wordpress.studio/docs/#connect-to-wordpresscom).
4.  Choose **Connect to an existing site**. On a site you haven’t published or shared yet, it’s an option of **Destination**. Otherwise, it’s at the bottom of the panel.
5.  In the **Choose an existing site** list, click the website.

![The Choose an existing site step of the WordPress Studio Publish panel, with a Search sites field and a Refresh button, WordPress.com sites with their address and Production or Staging environment, and a site listed under Unavailable with the reason.](../../../screenshots/images/publish-choose-site.webp)

The list shows each site’s name, address, and whether it’s a **Production**, **Staging**, or **Development** site. Use **Search sites** to filter it, and **Refresh** to load it again. If you’re connected to both WordPress.com and Spacefast, the list shows one at a time: switch between them above the search. Sites you can’t publish to, such as sites that need a plan upgrade, are listed under **Unavailable**, with the reason. A site that only needs its hosting features turned on can be [activated from the list](https://wordpress.studio/docs/sync/#activate-hosting-features). To go back without connecting, click **Back**.

You can connect a local site to several websites, such as a staging site and a production site. Connecting one keeps the others.

When the local site is connected, the **Publish** panel shows the website’s details: its address with a **Site actions** (**⋯**) menu, **Who can view**, and the **Pull from live site…** and **Update…** buttons, with when you last published. Click the address to open the website.

![The Publish panel in WordPress Studio for a connected WordPress.com site, with its address and Site actions menu, Who can view set to Everyone, the Pull from live site… and Update… buttons, and the date of the last update.](../../../screenshots/images/publish-site-details.webp)

**Who can view** changes who can visit the website, right away: **Only you**, which shows visitors a Coming Soon page, or **Everyone**. For a site on a paid WordPress.com plan, **Plan** shows the plan’s name and opens that plan on WordPress.com. For a WordPress.com site, **Site actions** also has **Copy link**, **Manage on WordPress.com**, **Manage domains**, and **View backups**.

Teammates can connect their own local sites to the same website with the same steps.

### Activate hosting features

A WordPress.com site whose plan includes hosting features, such as SSH and SFTP, can’t be published to until they’re turned on. In **Choose an existing site**, such a site is listed under **Unavailable** with “Publishing needs hosting features.” You can turn them on without leaving WordPress Studio:

1.  Click **Activate hosting features** under the site.
2.  Read the **Activate hosting features for** dialog, which names the site. It lists anything WordPress.com warns about, such as a **New site address**. The site stays on WordPress.com.
3.  Click **Activate hosting features**.

WordPress Studio shows **Activating hosting features…**, then **Finishing setup on WordPress.com…**. This can take a few minutes, and you can close the panel meanwhile: WordPress Studio picks the activation up again when you come back. When the site is ready, choose it in the list.

A site on a plan without hosting features, such as Free, shows **View plans** instead. WordPress Studio can’t publish a local site to it until you upgrade.

### Choose a connected website

A local site can be connected to more than one website, for example when you pulled from a production site and its staging site. When a site has more than one website or preview, the **Publish** panel opens on **Choose a site**, which lists each website, marked **Live**, and then the site’s previews.

![The Choose a site list of the WordPress Studio Publish panel, with two connected WordPress.com sites marked Live, then Publish somewhere else and Connect to an existing site.](../../../screenshots/images/publish-sites.webp)

1.  Click a website to open its details.
2.  To go back to the list, click **Back**.

### Manage connections

To see every website a local site is connected to, open the site’s settings and choose **Connections**. Each website shows when you last published to it and pulled from it. From there you can:

- Click **Publish…** or **Pull…** to start from that website.
- Click **Add connection** to connect another website.
- Open the website’s actions menu (**⋮**) and choose **Test connection** to check that WordPress Studio can still reach it. If it can’t, WordPress Studio shows what’s wrong.
- For a website connected over SSH, choose **Edit connection** in the same menu to change its host, WordPress folder, or PHP command.

### Disconnect a website

1.  Open the website’s **Site actions** (**⋯**) menu.
2.  Choose **Disconnect site…**.
3.  In the **Disconnect** dialog, which names the website, click **Disconnect site**.

Disconnecting leaves both your local site and the website unchanged, and you can connect the website again later.

## Publish to a new WordPress.com site

<span id="connect-wordpress-studio-to-a-new-wordpresscom-site"></span>To publish your local site to a site that doesn’t exist yet, buy a WordPress.com hosting plan from WordPress Studio. WordPress Studio connects the new site for you.

1.  In the sidebar, select the local site.
2.  Click **Publish** at the top right of the site preview.
3.  If the site already has a website or a preview, click **Publish somewhere else**.
4.  Under **Destination**, choose **WordPress.com**.
5.  Click **Launch on WordPress.com**. You can also set **Who can view** to **Everyone** and click **Continue on WordPress.com**. WordPress.com opens in your browser.
6.  Choose a domain and a plan for the new site, and complete the checkout.

![The Publish panel in WordPress Studio for a site with nothing published yet: Destination set to WordPress.com, Who can view set to Anyone with the link, and the Launch on WordPress.com and Create preview buttons.](../../../screenshots/images/publish-setup.webp)

WordPress Studio connects the new site and shows it in the **Publish** panel. If the new site isn’t available yet, WordPress Studio tells you, and you can try again.

A new site starts out unlaunched, in Coming Soon mode. The first time you publish to it, WordPress Studio also launches it, so it’s public when the publish finishes.

To make a [preview](https://wordpress.studio/docs/preview-sites/) your live site instead, see [Make a preview your live site](https://wordpress.studio/docs/preview-sites/#make-a-preview-your-live-site).

## Publish a WordPress Studio site to a WordPress.com site

Publishing replaces the parts of the website you choose with the same parts of your local site. This works for WordPress.com sites, Pressable sites, and their [staging sites](https://wordpress.com/support/how-to-create-a-staging-site/).

> **Warning:** Publishing the **Database** replaces the website’s posts, pages, and settings. On a WooCommerce site, that includes orders, product changes, and customer data. Before it replaces them on a WordPress.com site, WordPress Studio saves a copy of the database tables, plugins, and themes it replaces in the site’s home folder on the server, and keeps the copies of the last three publishes. On a Pressable site, WordPress Studio starts a full site backup first. To find a WordPress.com site’s own backups, open **Site actions** in the **Publish** panel and choose **View backups**.

1.  In the sidebar, select the local site.
2.  Click **Publish** at the top right of the site preview.
3.  If the local site is connected to more than one website, [choose one](https://wordpress.studio/docs/sync/#choose-a-connected-website).
4.  Click **Update…**.
5.  In the **Publish to** dialog, which names the website’s address, click **What to publish** and check what to send: **Everything**, or any of **Database**, **Plugins**, **Themes**, and **Uploads**.
6.  Click **Publish changes**.

![The Publish to moirejournal.wpcomstaging.com? dialog in WordPress Studio, with a note that users aren’t published, and What to publish open, listing Everything, Database (Posts, pages, and settings), Plugins, Themes, and Uploads, all checked, and Choose specific files, above the Cancel and Publish changes buttons.](../../../screenshots/images/publish-changes.webp)

To pick single folders and files, click **Choose specific files** under **What to publish**. In **Choose files**, expand folders such as `plugins`, `themes`, and `uploads` to pick individual items, then click **Save**. **Database** is listed with the files, so uncheck it there to leave the website’s database as it is. When your selection includes the database and only some of the files, **What to publish** reads **Database and selected files**.

![The Choose files dialog in WordPress Studio, listing mu-plugins, plugins, themes, upgrade, uploads, and index.php with checkboxes, themes unchecked, and Cancel and Save buttons.](../../../screenshots/images/publish-choose-files.webp)

A **Publishing changes…** notification shows the progress, and you can cancel from it until the website starts to change. On a Pressable site, if another update to the live site is already running, WordPress Studio waits for it to finish and then continues. It also rides out brief network drops while checking progress. When the publish is done, the notification says **Changes published**, with a **View site** button that opens the website. On a WordPress.com site, WordPress Studio also clears the site’s edge cache, so visitors see the changes. The **Publish** panel then shows when you last published, such as **Last updated 5 hours ago**: hover over it, or focus it with the keyboard, to see the exact date and time. Publishing doesn’t send the `wp_users` and `wp_usermeta` tables, so Jetpack features on the website keep working. Posts by authors who aren’t users of the website are credited to an administrator of the website, and the dialog says so when **Database** is checked. Publishing also leaves the website’s `wp-config.php` as it is. See [Why don’t my local users appear on the WordPress.com site after publishing?](https://wordpress.studio/docs/frequently-asked-questions/#why-dont-my-local-users-appear-on-the-wordpresscom-site-after-publishing)

WordPress Studio warns you before you publish when:

- You [previewed changes to this website](https://wordpress.studio/docs/preview-sites/#preview-changes-to-a-live-site) and the local site has changed since that preview was last updated. Publishing sends your current local site, including changes the preview didn’t show. You can still publish.
- Your local site is a multisite network. WordPress.com doesn’t support multisite.

### Exclude files with .deployignore

When you publish to WordPress.com or Pressable, WordPress Studio leaves out any files listed in a `.deployignore` file at the root of your site directory or in a folder of `wp-content`, for example build artifacts, vendor dependencies, or large media folders. It’s the same file previews use. See [Exclude files from a preview with .deployignore](https://wordpress.studio/docs/deployignore/) for the syntax and examples.

Even without a `.deployignore` file, publishing leaves out `.git`, `node_modules`, `.DS_Store`, `Thumbs.db`, and the `.deployignore` files themselves. It also leaves out these WordPress Studio files, which shouldn’t be uploaded to the website:

```gitignore
/wp-content/database
/wp-content/db.php
debug.log
studio-error.log
sqlite-database-integration
/wp-content/cache
/wp-content/jetpack-waf
```

`wp-content/jetpack-waf` holds the files Jetpack’s firewall writes for one server, so it isn’t pulled either.

Excluded files are hidden from the file tree when you choose files to publish, and left out of the archive uploaded to the website.

## Pull a WordPress.com site into WordPress Studio

Pulling replaces the parts of your local site you choose with the same parts of the website. The website stays unchanged.

1.  In the sidebar, select the local site.
2.  Click **Publish** at the top right of the site preview.
3.  If the local site is connected to more than one website, [choose one](https://wordpress.studio/docs/sync/#choose-a-connected-website).
4.  Click **Pull from live site…**.
5.  In the **Replace content on** dialog, which names your local site, choose **Entire site**, **Files only**, **Content and settings only**, or **Choose files…**.
6.  Click **Replace selected content**.

![The Replace content on Moire? dialog in WordPress Studio with What to replace set to Choose files…, a file tree with themes and Content and settings checked, and Cancel and Replace selected content buttons.](../../../screenshots/images/pull-choose-files.webp)

Before the pull changes your local site, WordPress Studio saves a **Before pull** checkpoint of it, so you can restore the site as it was. See [Checkpoints](https://wordpress.studio/docs/sites/#checkpoints).

A **Pulling changes…** notification shows the pull’s progress. It has a **Cancel** button until the pull starts changing your local site, so you can cancel from anywhere in the app. When you pull again into a site you pulled before, WordPress Studio keeps files you added locally. Once the pull is done, any missing thumbnail or image sizes are generated on request as pages load. The notification says **Changes pulled into** your site, with a **View site** button that opens it. If the changes were pulled but WordPress Studio couldn’t restart the site, the notification says **Site couldn’t restart**: click **Start site**.

## Get a domain for your site

WordPress Studio Code can find, buy, and set up a domain on WordPress.com. You need to be logged in to WordPress.com.

1.  In a chat, ask for a domain, for example “Find a domain for this site.” The agent suggests available names with their first-year price and the price after it, and says when the site’s plan pays for the first year.
2.  Pick a name. The agent adds it to your cart and gives you a WordPress.com checkout link.
3.  Complete the purchase in your browser. WordPress Studio never pays for you.

The agent can also check a domain you already own, and transfer it to WordPress.com or connect it to a site WordPress.com hosts. For a site WordPress.com doesn’t host, such as a Pressable site, you buy the domain on its own. The agent then points it at the host with the DNS records or nameservers the host gives you, and asks you first unless you gave the exact values. It can also make a domain the main address of a WordPress.com site. When the agent publishes to a WordPress.com site that only has its free address, it suggests getting a domain, once.

To manage a site’s domains on WordPress.com, choose **Manage domains** from **Site actions** in the **Publish** panel. **Find a domain** is also in the **WordPress.com** actions menu in **Settings → Hosting**. From the terminal, use [`studio domain`](https://wordpress.studio/docs/cli/#get-a-domain).

## Publish a static copy to Spacefast

[Spacefast](https://spacefast.com) hosts static sites. WordPress Studio can turn your local site into static HTML files and publish them to a _Space_, a static site in your Spacefast account. Forms, comments, and other features that need WordPress running don’t work in the published copy.

To connect your Spacefast account:

1.  Open **Settings**.
2.  Select **Hosting**.
3.  Click **Connect** next to **Spacefast**.
4.  Click **Continue on Spacefast**.
5.  Approve the connection in your browser and return to WordPress Studio.

Spacefast appears under **Connected**. To disconnect, click **Disconnect** next to **Spacefast**.

To publish a site to Spacefast:

1.  In the sidebar, select the local site.
2.  Click **Publish** at the top right of the site preview.
3.  If the site already has a website or a preview, click **Publish somewhere else**.
4.  Under **Destination**, choose **Spacefast**.
5.  If you haven’t connected Spacefast yet, click **Connect to Spacefast**, and approve the connection in the browser window that opens.
6.  If your Spacefast account belongs to more than one team, choose a **Team**.
7.  Under **Who can view**, choose **Restricted** (your team and people you give access to) or **Everyone**. (Some teams allow restricted sites only.)
8.  Click **Publish**. WordPress Studio creates a Space named after your local site and publishes to it.

To publish to a Space you already have, choose **Connect to an existing site** instead, and pick the Space. To publish again later, click **Update** in the **Publish** panel.

Each publish replaces the Space with your site as it is now. You can’t choose what to publish, and you can’t pull from Spacefast. If the site isn’t running, WordPress Studio starts it to generate the pages, then stops it. If your local site already has the Simply Static plugin installed, WordPress Studio exports using its own bundled copy without changing your site’s settings. Files named `_redirects`, `_headers`, `robots.txt`, or `llms.txt` at the root of your site folder are published as they are. The Space’s **Site actions** menu has **Copy link**, **Manage on Spacefast**, and **View versions**.

## Publish and pull over SSH

The **SSH** _(Beta)_ hosting provider lets you push to and pull from a WordPress site on any server you reach over SSH—including self-managed servers as well as WordPress.com and Pressable SSH hosts—using your local SSH setup. WordPress Studio never stores a password.

You need:

- An OpenSSH client (`ssh`) on your computer. On Windows, add it in **Settings → System → Optional features** if it isn’t installed.
- Key-based SSH access to the server so `ssh <host>` connects in a terminal without prompting for a password (load passphrase-protected keys in `ssh-agent`).
- PHP and a POSIX shell on the server.

You can connect a multisite network to work on its main site directly and chat with its agents, if available. You can’t push to or pull from the network.

To connect an existing site over SSH:

1.  Open **Add site → Existing site → Use SSH…**. To connect a local site you already have, click **Publish** at the top right of its preview, choose **Connect to an existing site**, and click **Use SSH…**. You can also choose **SSH** directly under **Destination** when it appears.
2.  Under **Host**, pick a host from your `~/.ssh/config`, or choose **Add SSH host…** to enter a **Name**, **Server** (`user@example.com`), optional **Port**, and optional **SSH key** path (saved to `~/.ssh/studio_config` and included in `~/.ssh/config`).
3.  Enter the **WordPress folder** on the server (the directory containing `wp-config.php`, such as `/var/www/html`).
4.  (Optional) Enter a **PHP command** if `php` on the server uses another name or path.
5.  (Optional) Enter a **WordPress user**, as a login or an email address, to [chat with the site’s own agents](https://wordpress.studio/docs/sync/#chat-with-a-sites-own-agent) as that user. Leave it blank to use the site’s only administrator.
6.  In **Add site**, click **Find site**, then choose **Work locally** or **Work on live site**. In **Publish**, click **Connect**.

Once a local site is connected, **Publish** shows the **Server** and **Folder**, **Pull from live site…**, and **Update…**:

- **Pushing:** Click **Update…** to send **Everything**, **Database**, **Plugins**, **Themes**, **Uploads**, or **Choose specific files**. WordPress Studio leaves `wp-config.php` and server cache drop-ins unchanged, keeps the server’s site URLs and Jetpack options, replaces your local site’s address with the server’s in the database and in the theme and plugin files it sends, credits posts by authors who aren’t users of the server to its first administrator, skips host-managed symlinked plugin or theme folders, and saves a rollback backup on the server before swapping database tables. It keeps the backups of the last three pushes in the login user’s home folder on the server, or in the site’s `_wpeprivate` folder on WP Engine. Only the upload step can be cancelled.
- **Pulling:** Click **Pull from live site…** to replace **Entire site**, **Files only**, or **Content and settings only** (**Choose files…** isn’t available over SSH). The pull leaves Jetpack’s `wp-content/jetpack-waf` and `wp-content/jetpack-temp` folders on the server.

## Publish and pull from the terminal

| Command                                           | What it does                                                                                                                                                                     |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `studio push`                                     | Publishes the local site to its connected website.                                                                                                                               |
| `studio pull`                                     | Pulls the connected website into the local site.                                                                                                                                 |
| `studio push --remote-site spacefast`             | Publishes the site to Spacefast. Add `:<space>` with a Space’s ID, URL, or slug to choose a Space. Without one, it publishes to the site’s connected Space when it has only one. |
| `studio push --remote-site ssh:<user@host:/path>` | Pushes the local site to a WordPress site over SSH (or use an SSH config host alias).                                                                                            |
| `studio pull --remote-site ssh:<address>`         | Pulls a WordPress site into the local site over SSH.                                                                                                                             |
| `studio push --dry-run`, `studio pull --dry-run`  | Shows which website would be replaced, and with what, without pushing or pulling.                                                                                                |
| `studio export-static <output-dir>`               | Writes the static files to a folder instead. Run it from the site’s folder, or add `--path` with the site’s folder.                                                              |

See [Publish and pull](https://wordpress.studio/docs/cli/#publish-and-pull) in the CLI reference for all options.

## Limits

- You can publish up to 5 GB at a time to WordPress.com. If your selection is larger, WordPress Studio tells you it exceeds the 5 GB publishing limit and won’t publish until you choose fewer files, for example with **Choose specific files**. You can pull a larger site, but WordPress Studio warns you that publishing it back may fail.
- If the website doesn’t have a backup yet, such as a site on a free plan, you can pull **Entire site**, **Files only**, or **Content and settings only**. **Choose files…** is unavailable until the website has a backup.
- While a pull or publish is running, other actions on that site, such as starting and stopping it, are unavailable.
- If you quit WordPress Studio during a pull or publish, WordPress Studio warns you first. If the operation can still be cancelled, quitting cancels it. If it can no longer be stopped safely, it keeps running and shows its progress again when you relaunch WordPress Studio.

## Troubleshooting

### Why are Pull from live site… and Update… turned off?

<span id="when-you-cant-publish-or-pull"></span><span id="why-are-pull-changes-and-publish-changes-turned-off"></span>WordPress Studio turns off the buttons, and tells you why, when:

- You don’t have administrator access to the website.
- The website needs a hosting plan that supports publishing from WordPress Studio.
- The website’s hosting features aren’t turned on. The panel says “Publishing needs hosting features.” or “Pulling needs hosting features.” See [Activate hosting features](https://wordpress.studio/docs/sync/#activate-hosting-features).
- The website has been deleted. Choose another website.
- The website isn’t a supported WordPress.com or Pressable site.
- You’re offline. Connect to the internet to publish or pull changes.
- Another operation is in progress on the site.

When you can pull but not publish, **Pull from live site…** stays available and the panel shows why publishing isn’t.

### Why doesn’t my Pressable site appear in the list?

Jetpack on the Pressable site must be activated, connected, and using the same WordPress.com account you use in WordPress Studio. See [Compatible sites](https://wordpress.studio/docs/sync/#compatible-sites).

### Why can’t I create a local site from Existing site?

<span id="why-cant-i-create-a-site-from-the-connect-tab"></span>The destination folder must be empty, because WordPress Studio pulls the website into it. If the folder contains files, including an existing WordPress site, WordPress Studio shows an error. Choose an empty folder.

### What if my connected website was deleted?

If a connected website was deleted, or you no longer have access to it, WordPress Studio tells you, and you can choose another website.

### Why wasn’t my new WordPress.com site launched?

If WordPress.com can’t launch the site yet, for example because your email address isn’t verified, the publish reports an error. WordPress Studio tries the launch again the next time you publish.

### What do I do when a publish or pull fails?

A **Publishing didn’t finish** notification says what went wrong. When the website itself refused a publish, the message includes the website’s own reason. When a pull fails, the notification says **Couldn’t pull changes into** your site, or **Pull failed for** your site when the pull stopped after it started changing the site. Click **Open Publish** to go back to the pull and try again. If the pull had started changing the site, the **Before pull** [checkpoint](https://wordpress.studio/docs/sites/#checkpoints) has the site as it was. To see more detail, click **Open logs**, or [open the logs](https://wordpress.studio/docs/frequently-asked-questions/#how-can-i-access-wordpress-studio-logs) yourself. To try again, click **Update…** or **Pull from live site…** again.

### Why does WordPress Studio say my site needs Jetpack Backup?

Publishing to a Pressable site goes through Jetpack Backup, and so does publishing to a WordPress.com site on a plan without SSH. When the website has no plan that includes it, WordPress Studio stops before it uploads anything and says the website “needs Jetpack Backup to receive a push.” This is common on Pressable, where a site comes with the Jetpack plugin but not a backup plan, and a cloned site doesn’t inherit one. Add VaultPress Backup, Jetpack Security, or Jetpack Complete to the website, then publish again. See [Compatible sites](https://wordpress.studio/docs/sync/#compatible-sites).

## Related

- [Share a preview of your site](https://wordpress.studio/docs/preview-sites/)
- [Exclude files from a preview with .deployignore](https://wordpress.studio/docs/deployignore/)
- [Providers in WordPress Studio](https://wordpress.studio/docs/providers/)
- [Import & export](https://wordpress.studio/docs/import-export/)
- [WordPress Studio CLI](https://wordpress.studio/docs/cli/)
