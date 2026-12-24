# WordPress Studio

WordPress Studio is the agentic local development tool for WordPress. It runs WordPress sites on your computer and builds them with an AI agent.

Spin up [local sites](https://wordpress.studio/docs/sites/) in seconds and generate anything from plugins, themes, images and content to full site builds using [WordPress Studio Code](https://wordpress.studio/docs/studio-code/), our custom WordPress AI agent.

Your sites and their WordPress Studio Code chats share one sidebar, with the live site preview right beside the chat. The preview opens the front end, WP Admin, the site database, and the site’s email log in tabs, without leaving the app. With [Annotate](https://wordpress.studio/docs/studio-code/#annotate), you mark changes on the preview and send them to WordPress Studio Code together.

WordPress Studio sites support [SSL](https://wordpress.studio/docs/ssl-in-studio/) and custom local domains to match your production environment. Use [Blueprints](https://wordpress.studio/docs/blueprints/) to define exactly which plugins, themes, and content each site starts with, so you can reproduce the same setup every time.

Manage your site from the terminal with [WordPress Studio CLI](https://wordpress.studio/docs/cli/) or use the [built-in debugging tools](https://wordpress.studio/docs/debugging/), including a debug log, phpMyAdmin, and [Xdebug](https://wordpress.studio/docs/xdebug/), to help you diagnose issues.

[Publish to WordPress.com and Pressable](https://wordpress.studio/docs/sync/) and pull changes back: bring an existing online site down to work on it locally, or publish any local site to production or staging when it’s ready. You can also [import from a backup](https://wordpress.studio/docs/import-export/) or export your local work as a ready-to-deploy archive. Use **Publish** to send anyone a temporary [preview site](https://wordpress.studio/docs/preview-sites/) with a public URL.

**Applies to:** WordPress Studio on macOS, Windows, and Linux. You can create and run local sites without an account. Building with WordPress Studio Code on WordPress.com AI credits, sharing previews, and publishing to WordPress.com or Pressable need a free [WordPress.com account](https://wordpress.studio/docs/#connect-to-wordpresscom). Publishing a static copy to Spacefast needs a Spacefast account.

## Install WordPress Studio

<span id="quick-start"></span>Download the installer for your operating system from the [WordPress Studio download page](https://wordpress.studio/download/). On Windows, you can also install WordPress Studio from the [Microsoft Store](https://apps.microsoft.com/detail/9pntbl35pzvs).

### Requirements

WordPress Studio runs on:

-   **macOS:** macOS 13 (Ventura) or later
-   **Windows:** 64-bit Windows
-   **Linux:** 64-bit Debian-based distributions

### Install WordPress Studio for macOS

To install WordPress Studio on macOS:

1.  [Download the installer](https://wordpress.studio/download/) for your Mac’s chip: [Apple silicon or Intel](https://support.apple.com/en-us/116943).
2.  Open the downloaded file.
3.  Drag WordPress Studio to your Applications folder.
4.  Double-click WordPress Studio in your Applications folder. WordPress Studio opens.
5.  Follow the [first-run steps](https://wordpress.studio/docs/#first-run) to add your first site.

### Install WordPress Studio for Windows

To install WordPress Studio from the Microsoft Store:

1.  Open [WordPress Studio on the Microsoft Store](https://apps.microsoft.com/detail/9pntbl35pzvs) on your Windows computer.
2.  Click **Install**.
3.  Open WordPress Studio from your Start menu.
4.  Follow the [first-run steps](https://wordpress.studio/docs/#first-run) to add your first site.

To install WordPress Studio with the Windows installer:

1.  [Download the Windows installer](https://wordpress.studio/download/).
2.  Open the setup `.exe` file. WordPress Studio installs and opens when it’s done.
3.  Follow the [first-run steps](https://wordpress.studio/docs/#first-run) to add your first site.

### Install WordPress Studio for Linux

To install WordPress Studio on a 64-bit Debian-based Linux system:

1.  Download the Debian package for your computer: [x64](https://appscdn.wordpress.com/downloads/wordpress-com-studio/linux-x64/latest/update) or [ARM64](https://appscdn.wordpress.com/downloads/wordpress-com-studio/linux-arm64/latest/update).
2.  Open your terminal and install the package with APT, replacing the path with the full path to the file you downloaded:

    ```bash
    sudo apt install /full/path/to/downloaded-package.deb
    ```

3.  Launch WordPress Studio from your application menu.
4.  Follow the [first-run steps](https://wordpress.studio/docs/#first-run) to add your first site.

## First run

The first time you open WordPress Studio, it walks you through a short setup:

1.  In the **Welcome to WordPress Studio** dialog, choose whether to **Share usage statistics**. When you're logged in to WordPress.com, stats are linked to your account.
2.  Click **Continue with WordPress.com** to log in or create a free account, or click **Not now** to skip it. The dialog lists what a WordPress.com account adds: building with the agent, sharing previews, and publishing. The **Add site** dialog opens next.
3.  Add your first site. You can create a new site, start from a Blueprint, bring in an existing WordPress.com, Pressable, or SSH site to work on locally or directly, or import a backup, a static site, or a Blueprint of your own. See [WordPress Studio sites](https://wordpress.studio/docs/sites/) for each option.
4.  When the site is ready, the interactive tour shows you where to chat, annotate the preview, and publish. On the annotation step, choose **Try it** to keep the annotation tools open, or **Continue tour** to move on to publishing. Press **Escape** to pause, then choose **Continue** to pick up where you left off. The last tip shows where to add your next site: click **Done, thanks!** to finish.

If you already have sites, choose **Take a tour** from the command palette or the desktop **Help** menu to try the tour with an existing site.

![The Welcome to WordPress Studio dialog with the Terms of Service line above the Log in or create account and Not now buttons, and the Share usage statistics checkbox](../../../screenshots/images/welcome.webp)

## Find your way around

The WordPress Studio window has three areas:

-   **Sidebar** (left): your sites, each with its WordPress Studio Code chats. A globe marks a local site, and a cloud marks a hosted site you [work on directly](https://wordpress.studio/docs/sync/#bring-an-existing-website-into-wordpress-studio). Pinned sites and chats appear in a **Pinned** section at the top, your latest chats appear under **Recent**, and you can group related sites into [sections of your own](https://wordpress.studio/docs/sites/#organize-the-sidebar). Click the **+** next to **Sites** to add a site. Once you’ve moved between sites and chats, **Back** and **Forward** buttons at the top of the sidebar take you to the ones you visited before. At the bottom of the sidebar are the account menu, with **Manage models**, **Support**, **Changelog**, **Settings**, and **Log in or create account** (or your name, **Usage**, **Invite a friend**, and **Log out** once you’re logged in), and a **Settings** button.
-   **Chat** (middle): WordPress Studio Code for the selected site.
-   **Panel** (right): the selected site’s preview, in tabs.

When WordPress Studio Code asks a question, a triangle with an exclamation mark appears beside the chat in the sidebar. The chat stays where it is. If the site is collapsed, the badge appears beside the site name. Open the chat and answer the question to continue. The badge clears when the question is resolved.

![The WordPress Studio window with the Sites sidebar on the left, the WordPress Studio Code chat in the middle under the Site menu button, and the panel on the right with a preview tab, New tab, Publish, Expand panel and Hide panel, and below them Back, Forward, Reload, the address bar, Annotate, and Browser options](../../../screenshots/images/main-window-signed-in.webp)

The header above the chat has the **Site menu** button, which shows the site’s name and opens the site’s actions menu. Above the panel are the preview’s tabs and **New tab** (**+**), followed by **Publish**, **Start/Stop site**, **Expand panel**, and **Hide panel**. Each tab has its own **Back**, **Forward**, and **Reload** buttons and address bar, with **Site settings** and **Open this page in your browser** inside the address bar, and **Annotate** and **Browser options** (**⋮**) at the end. You can [pin more actions](https://wordpress.studio/docs/sites/#browser-options) next to **Annotate**.

Press ⌘K (Ctrl+K on Windows and Linux) to open the command palette, where you can jump to any site, local or live, by name or domain, find chats by title or message content (including archived chats), run a site action, or change a setting. Results are grouped under **Quick actions**, **Commands** (actions for the current site, then the current chat, then the app), and **Go to** (settings and other places). Press ⌘, (Ctrl+, on Windows and Linux), or click **Settings** at the bottom of the sidebar, to open **Settings**, and ⌘B (Ctrl+B) to show or hide the sidebar (or move your pointer to the window edge to peek at a hidden sidebar). The full list of shortcuts is in **Settings → Keyboard**.

![The WordPress Studio command palette with a Search commands field, Quick actions such as New site, New chat, and Stop site, and Commands such as Rename site, Restart site, Reload, and Annotate](../../../screenshots/images/command-palette.webp)

The shortcuts, as listed in **Settings → Keyboard**:

| Action | macOS | Windows and Linux |
| --- | --- | --- |
| Open command palette | ⌘K | Ctrl+K |
| Open settings | ⌘, | Ctrl+, |
| Open keyboard shortcuts | ⌘/ | Ctrl+/ |
| Add site | ⌘N | Ctrl+N |
| Toggle sidebar | ⌘B | Ctrl+B |
| Close dialog or menu | Esc | Esc |
| Back in settings or preview | ⌘[ | Ctrl+[ |
| Forward in settings or preview | ⌘] | Ctrl+] |
| Start or stop active site | ⌥⌘S | Alt+Ctrl+S |
| Rename site | ⌥⌘R | Alt+Ctrl+R |
| Pin or unpin site | ⌥⌘P | Alt+Ctrl+P |
| Rename chat | ⌥⌘R | Alt+Ctrl+R |
| Pin or unpin chat | ⌥⌘P | Alt+Ctrl+P |
| Archive chat | ⇧⌘A | Shift+Ctrl+A |
| Rename the focused site or chat | F2 | F2 |
| Answer with an option | 1–9 | 1–9 |
| Send message | ↩ | Enter |
| Insert a new line | ⇧↩ | Shift+Enter |
| Stop response | Esc | Esc |
| Toggle panel | ⇧⌘B | Shift+Ctrl+B |
| Reload | ⌘R | Ctrl+R |
| Go back in preview | ⌘← | Alt+← |
| Go forward in preview | ⌘→ | Alt+→ |

The menu bar of the desktop app has a few more:

| Menu item | macOS | Windows and Linux |
| --- | --- | --- |
| File → New chat | ⇧⌘N | Shift+Ctrl+N |
| File → Open Folder… (opens a site’s folder, or adds a WordPress folder or a Blueprint) | ⌘O | Ctrl+O |
| View → Chat (only the chat) | ⌘1 | Ctrl+1 |
| View → Split view (the chat beside the panel) | ⌘2 | Ctrl+2 |
| View → Panel (only the panel) | ⌘3 | Ctrl+3 |

## Update WordPress Studio

WordPress Studio checks for new versions and downloads them for you. While it does, an update button appears at the bottom of the sidebar, next to the account menu. To update:

1.  Wait while the button shows **Downloading update…**.
2.  When the download finishes, a **Restart to finish updating** notification appears, and the button shows **Update**. Hover over the button to see the new version.
3.  Click **Restart** in the notification, or **Update** in the sidebar. WordPress Studio restarts on the new version.

Once an update is downloaded, the account menu also shows **Restart to update**, and in the desktop app, **Check for Updates** in the **WordPress Studio** menu becomes **Restart to Apply Updates**.

On a connection that your computer is set to save data on (Low Data Mode on macOS, or a metered connection on Windows), WordPress Studio doesn’t download updates by itself. The button shows **Download** instead. Click it, then click **Download update** to start the download, or **Not now** to leave it for later. **Check for Updates** always downloads an update right away.

After an update with new features, a **What’s New** dialog shows a few of them the next time you open WordPress Studio. Click **Next** to move through them, and **Done** to close it. To see it again in the desktop app, choose **Help → What’s New**.

If you installed WordPress Studio from the Microsoft Store, the Store updates it instead.

## Change the app’s appearance

<span id="app-appearance"></span>To change how the WordPress Studio window looks, open **Settings → Appearance**.

-   **Interface theme** switches the app between **Light**, **Dark**, and **System**.
-   **Accent color** sets the accent color. **Tint intensity** adjusts the strength of the tint, and **Contrast** adjusts how clearly app surfaces stand apart.
-   **Reset** under **Reset appearance** restores the default theme, accent, intensity, and contrast.

To change the color scheme of the site in the browser preview, open **Browser options → Appearance** in the preview toolbar. See [Browser options](https://wordpress.studio/docs/sites/#browser-options).

## Connect to WordPress.com

A WordPress.com account lets you share previews, publish to WordPress.com and Pressable, and use WordPress Studio Code with WordPress.com AI credits. If you don’t have an account, you can [create one for free](https://wordpress.com/start/).

To connect WordPress Studio to WordPress.com:

1.  Click the account button at the bottom of the sidebar and choose **Log in or create account**.
2.  Click **Log in**, or **Create account** if you don’t have one yet. A browser window opens.
3.  Log in to WordPress.com.
4.  On the authorization screen, click **Approve**.
5.  When the browser asks to open WordPress Studio, click **Open Studio**.

Once you’re logged in, the account button at the bottom of the sidebar shows your profile picture, WordPress Studio Code can use your WordPress.com AI credits, and the **Publish** button above the site preview lets you publish your site and share preview links.

You can also log in from other places in WordPress Studio:

-   The welcome dialog the first time you open WordPress Studio
-   **Connect** under **Do more with WordPress** in **Settings → General**
-   **Connect to publish** or **Connect to share previews** in the **Publish** panel

To share WordPress Studio, choose **Invite a friend** from the account menu and copy your invite link, or click **Share on X**. You earn AI credits for each friend who joins with your link and makes a first purchase on WordPress.com. The dialog shows the amount, and how many friends have joined once they have. The credits arrive after the purchase’s refund period.

![The account menu open at the bottom of the WordPress Studio sidebar, showing the account name and email with Usage and the free credits left, Manage models, Invite a friend, Support, Changelog, Settings, and Log out](../../../screenshots/images/account-menu.webp)

## Troubleshooting

### Why does WordPress Studio still ask me to log in after I approved it?

The app may not have picked up the login. Quit WordPress Studio and open it again.

### What do I do when WordPress Studio can’t update?

If the download fails, the update button changes to **Download update**. Click it, or **Try again** in the notification, to try again. If the update can’t be installed, WordPress Studio shows `Couldn’t update WordPress Studio` with the reason. If you installed WordPress Studio from the Microsoft Store, update it from the Store.

## Next steps and feedback

To learn more about each part of WordPress Studio:

-   [WordPress Studio sites](https://wordpress.studio/docs/sites/)
-   [Share a preview of your site](https://wordpress.studio/docs/preview-sites/)
-   [Publish and pull your site](https://wordpress.studio/docs/sync/)
-   [Import and export sites](https://wordpress.studio/docs/import-export/)
-   [WordPress Studio Code](https://wordpress.studio/docs/studio-code/)
-   [Providers in WordPress Studio](https://wordpress.studio/docs/providers/)
-   [SSL in WordPress Studio](https://wordpress.studio/docs/ssl-in-studio/)
-   [WordPress Studio CLI](https://wordpress.studio/docs/cli/)
-   [Frequently asked questions](https://wordpress.studio/docs/frequently-asked-questions/)

WordPress Studio is an [open source project](https://github.com/Automattic/studio) that welcomes contributions. To get help or report a problem:

-   [Contact our Happiness Engineers](https://developer.wordpress.com/contact/) with questions about using WordPress Studio.
-   [Send feedback from inside WordPress Studio](https://wordpress.studio/docs/feedback/), or [open an issue in the repository](https://github.com/Automattic/studio/issues), to report bugs, suggest ideas, or request features.
