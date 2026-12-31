# WordPress Studio sites

A WordPress Studio site is a WordPress site that runs on your computer. Each site is listed in the WordPress Studio sidebar, and you can create as many as you like. Hosted sites you choose to [work on directly](https://wordpress.studio/docs/sync/#bring-an-existing-website-into-wordpress-studio) appear in the same list, marked with a cloud icon.

This page covers how to add, start, view, and manage local sites: the site preview, the site menu, site settings, and the sidebar. To build a site with the AI agent, see [WordPress Studio Code](https://wordpress.studio/docs/studio-code/). To put a site online, see [Publish and pull your site](https://wordpress.studio/docs/sync/).

**Applies to:** the WordPress Studio app on macOS, Windows, and Linux. You don’t need a WordPress.com account to create or run local sites. To manage sites from the terminal, see [WordPress Studio CLI](https://wordpress.studio/docs/cli/).

## Add a new site

To add a blank site:

1.  Click **Add site** (**+**) next to **Sites** at the top of the sidebar, or press ⌘N (Ctrl+N on Windows and Linux). The **Add site** dialog opens on **New**.
2.  Under **Create a new WordPress**, click **Blank site**. The **Set up your WordPress** form opens.
3.  Enter a **Site name**. WordPress Studio fills in the **Site folder** from the name, inside your default directory.
4.  (Optional) To use another folder, type a folder name, or click **Change…** and choose one. The folder must be empty, or contain an existing WordPress site.
5.  (Optional) Under **Start from**, click **Choose…** to start the site from an existing WordPress folder, a Blueprint, a backup, or a WordPress export.
6.  (Optional) Under **Instructions**, describe what you’d like to build or change. WordPress Studio starts a [WordPress Studio Code](https://wordpress.studio/docs/studio-code/) chat with your instructions once the site is created. To add reference images or files, click **Attach files**, or drop them on **Instructions**. The field shows once you’ve logged in to WordPress.com or connected another AI provider.
7.  (Optional) Click **Advanced** to change the settings listed below.
8.  Click **Create site**. WordPress Studio creates the site, starts it, and opens it in the site preview.

![The New tab in WordPress Studio shows Blank site beside the Blueprint cards, with categories in the sidebar.](../../../screenshots/images/add-site.webp)

Choose **New** to start with **Blank site** or a [Blueprint](https://wordpress.studio/docs/blueprints/). Browse the Blueprint categories in the sidebar. Use **Existing site** to [create a local copy or work directly on a hosted site](https://wordpress.studio/docs/sync/#bring-an-existing-website-into-wordpress-studio). Choose **Import** to [start from a file, a folder of static HTML, or a website’s URL](https://wordpress.studio/docs/import-export/).

**Advanced** has these settings:

-   **WordPress version**: keep **Auto-update** to let WordPress update itself, or pick a specific version.
-   **PHP version**: see [PHP runtimes](https://wordpress.studio/docs/php-runtimes/).
-   **File access**: see [File access](https://wordpress.studio/docs/php-runtimes/#file-access).
-   **Database**: keep **SQLite**, or choose **MySQL server** to use [your own MySQL server](https://wordpress.studio/docs/frequently-asked-questions/#how-can-i-use-wordpress-studio-with-the-mysql-server-of-my-choice).
-   **WordPress credentials**: click **Change** to set the admin **Username**, **Password**, and **Email**.
-   **Domain name** and **HTTPS**: see [Use a custom domain and HTTPS](https://wordpress.studio/docs/sites/#use-a-custom-domain-and-https).

![The Set up your WordPress form in WordPress Studio with Advanced expanded, showing Site name, Site folder, Start from, WordPress version, PHP version, File access set to All files, WordPress credentials, and Domain name set to localhost with the HTTPS switch.](../../../screenshots/images/create-site-advanced.webp)

If the site can’t be created, the error stays on screen until you dismiss it. To go back to an earlier screen of the **Add site** dialog, for example to choose another source, click **Back** at its top left. WordPress Studio keeps what you entered.

New sites are created in the **Default site folder** set in **Settings → General**.

### Use a custom domain and HTTPS

<span id="using-a-custom-domain-and-ssl"></span>New WordPress Studio sites use `localhost` by default. To use a custom domain instead:

1.  On the **Set up your WordPress** form, click **Advanced**.
2.  Under **Domain name**, enter a domain that ends in `.local`, such as `my-site.local`.
3.  (Optional) Turn on **HTTPS** next to the domain name.
4.  Click **Create site**.
5.  When your computer asks, enter your password. WordPress Studio adds the domain to your system’s hosts file, and the domain then points to your site.

To add a domain to an existing site, use **Local address** in its [site settings](https://wordpress.studio/docs/sites/#site-settings). For how HTTPS works and how to trust the certificate, see [SSL in WordPress Studio](https://wordpress.studio/docs/ssl-in-studio/).

### Add an existing WordPress folder

<span id="add-a-new-site-using-an-existing-wordpress-directory"></span>To add a WordPress site that’s already on your computer:

1.  Move the site’s `wp-config.php` file out of its folder, and keep it as a backup. WordPress Studio then sets up the site’s database for you. To keep using the database settings in your own `wp-config.php` instead, see [How can I use WordPress Studio with the MySQL server of my choice?](https://wordpress.studio/docs/frequently-asked-questions/#how-can-i-use-wordpress-studio-with-the-mysql-server-of-my-choice)
2.  Click **Add site** (**+**) and choose **Blank site**.
3.  Under **Start from**, click **Choose…** and select the site’s folder. You can also click **Change…** next to **Site folder** and select it there, or choose **Import** in the **Add site** dialog, click **Choose file or folder**, and select the folder. WordPress Studio shows “WordPress Studio will use this WordPress site in place. No files will be moved.”
4.  Enter a **Site name**.
5.  Click **Add site**.

WordPress Studio keeps the folder’s WordPress core files and its WordPress version, and doesn’t turn on automatic WordPress updates for the site. To update WordPress later, set **WordPress version** to **Latest (automatic)** in the site’s [settings](https://wordpress.studio/docs/sites/#site-settings).

In the desktop app, you can also choose **File → Open Folder…** (⌘O, or Ctrl+O on Windows and Linux) and select the folder. Adding an existing WordPress folder isn’t available in the `studio ui` browser app.

## Start and stop a site

<span id="starting-and-stopping-sites"></span>A site needs to be running to show in the site preview. Click **Stop site** beside **Publish** in the site header to stop a running site. Stopping a site hides the panel if it’s showing that site’s preview, and the chat stays open. To start a stopped site, click **Start site** in the site header or next to its name in the sidebar.

![The WordPress Studio site header with Publish and the Stop site tooltip over the Stop site button.](../../../screenshots/images/site-status-button.webp)

If you open the panel for a stopped site, WordPress Studio shows a saved image of the site’s home page, when it has one, with a start button over it. Click it to start the site. The send button in the composer also becomes **Start site**.

![A stopped site in WordPress Studio, with a saved image of the site and a start button over it, a Start site button next to the site in the sidebar, and Start site in place of the send button in the composer.](../../../screenshots/images/site-stopped.webp)

Other ways to start and stop sites:

-   Choose **Start** or **Stop** from the [site menu](https://wordpress.studio/docs/sites/#site-menu). When several sites are running, **Stop** is a submenu with **Stop site**, **Stop other sites**, and **Stop all sites**. **Stop other sites** leaves the site you’re viewing and its preview open.
-   Press ⌥⌘S (Ctrl+Alt+S on Windows and Linux) to start or stop the active site.
-   To restart a running site, search for **Restart site** in the command palette. The panel stays open while the site restarts.
-   If you open a stopped site in your browser from the site menu’s **Open in** submenu, or open one of its **Tools**, WordPress Studio starts it first.

When you quit WordPress Studio while sites are running, WordPress Studio asks what to do with them. To choose a default, open **Settings → General** and set **When WordPress Studio quits** to **Keep sites running**, **Stop, restart on next launch**, or **Stop sites**.

To have WordPress Studio start a stopped site when you send it a WordPress Studio Code message, turn on **Start the site when you send a message** in **Settings → General**. Searching for **Auto-start** in the command palette opens the setting. To choose whether the chat shows beside the panel when you start a site, turn **Show chat when a site starts** on or off in the same place.

## View a site in the preview

<span id="view-sites"></span>The selected site is shown in the panel on the right of the WordPress Studio window. The panel works like a small browser: it has tabs, and each tab has **Back**, **Forward**, and **Reload** buttons, an address bar (with **Site settings** and **Open this page in your browser**), **Annotate** and **Browser options** (**⋮**) at the end of the toolbar, and **Publish**, **Start/Stop site**, **Expand panel**, and **Hide panel** above the tabs. The toolbar keeps the WordPress Studio appearance on every site.

To open something in a new tab, click **New tab** (**+**) next to the tabs and choose:

-   **Browser**: the site’s front end
-   **Admin**: WP Admin, logged in
-   **Design System**: the site’s design system, when it has one (see [Designing a site](https://wordpress.studio/docs/studio-code/#designing-a-site))
-   **Database**: phpMyAdmin (see [Debugging in WordPress Studio](https://wordpress.studio/docs/debugging/))
-   **Email log**: the emails the site has sent (see [Site email](https://wordpress.studio/docs/sites/#site-email))

Each one has a single-letter shortcut, shown in the menu (B, A, S, D, and E), which works when a new tab is open. While the site is stopped, **Browser** reads **Start site**. The same list (except **Admin**, which is a top-level **Open Admin** item) is in the site menu, under **Tools**.

![The New tab menu in WordPress Studio's site preview, open next to the preview tab, with Browser, Admin, Design System, Database, and Email log and their B, A, S, D, and E shortcuts.](../../../screenshots/images/preview-destinations.webp)

Hover over an inactive tab to preview it, and drag tabs to reorder them. Right-click a tab for **New tab**, **Close tab**, **Close other tab(s)**, and **Close all tabs**, or to open its page in your default browser or file manager. Closing the last tab hides the panel and leaves the local site running, so it stays available in your browser.

In the address bar, type a path or an address on the site and press Enter. Click the address bar to go back to a page under **Recent pages**, or click **Site settings** (the sliders icon) to jump straight to this site’s settings.

You do not need a username or password to view your site’s dashboard in the preview, as you will be automatically logged in.

To view a running site in your browser:

-   **Open this page**: Click **Open this page in your browser** in the address bar to open the page shown in the preview in your browser.
-   **Open site**: Open the site menu and choose **Open in → Browser** to open your local site’s homepage. The front end opens in your external browser without logging you into WP Admin.

Links in the site preview that open a new window, such as **View post** and the editor’s **Preview**, open in background preview tabs. Links to other websites open in your system browser.

To give the preview more room, click **Expand panel** in the header (or choose **Hide chat** from the [site menu](https://wordpress.studio/docs/sites/#site-menu)). Click **Show chat**, or choose **Show chat** from the site menu, to bring it back. To hide the panel instead, click **Hide panel** or press ⇧⌘B (Ctrl+Shift+B on Windows and Linux). In the desktop app, the **View** menu also switches between **Chat** (⌘1), **Split view** (⌘2), and **Panel** (⌘3). You can also drag the divider beside the sidebar, the chat, or the panel past its narrowest width to close it. When you open it again, it comes back at the width it had before. Each site remembers its layout and how wide the chat and panel are. To restore the defaults, click **Reset interface** in **Settings → General**.

### Browser options

The **Browser options** (**⋮**) menu at the end of the preview toolbar has:

-   **Annotate** or **Stop annotating**: see [Annotate the site preview](https://wordpress.studio/docs/studio-code/#annotate)
-   **Show admin bar** or **Hide admin bar**: shows or hides the WordPress admin bar on the site’s front end, for this site. To hide it on all your local sites by default, turn on **Hide WordPress admin bar by default** in **Settings → General → Interface**.
-   **Show device toolbar** or **Hide device toolbar**: see [Device toolbar](https://wordpress.studio/docs/sites/#device-toolbar)
-   **Take screenshot**: see [Add files and images](https://wordpress.studio/docs/studio-code/#add-files-and-images)

In the desktop app, the menu also has **Developer tools**, **Site color scheme**, and **Clear browsing data**.

**Site color scheme** previews the site’s light or dark mode, for sites that have one. **Light** and **Dark** show the site as a visitor with that setting sees it, and **Match WordPress Studio** follows the app’s own theme. It changes only the preview, not the site or the app. Some themes, such as Twenty Twenty-One, check the color scheme only when a page loads: choose **Reload** to see the change.

#### Customize the preview toolbar

You can keep the actions you use most as buttons in the preview toolbar, next to **Browser options**. Only **Annotate** is pinned at first. You can pin **Annotate**, **Admin bar**, **Device toolbar**, **Screenshot**, and, in the desktop app, **Developer tools**.

-   **Pin or unpin an action:** open **Browser options** and click the pin at the end of the action’s row. You can also right-click the buttons or **Browser options** and check or uncheck an action.
-   **Reorder the buttons:** drag a button along the toolbar. In the right-click menu, hold Alt (Option on macOS) and press the up or down arrow key to move a checked action.

Your pins apply to every site. An unpinned action stays in **Browser options**, and the buttons move into that menu when the panel is too narrow to show them. **Reset interface** in **Settings → General** pins only **Annotate** again.

### Device toolbar

The device toolbar shows the site preview at the size of another screen, such as a phone, a tablet, or a large desktop, so you can check how your site looks there.

To turn it on, open **Browser options** (**⋮**) and choose **Show device toolbar**. A toolbar appears above the preview, and the page is shown at the chosen size:

-   The device menu, at the start of the toolbar: choose **Responsive** to set any size, or pick a device such as **iPhone 17**, **Pixel 10**, **iPad mini**, or **Desktop**. Each device shows its width and height.
-   **Width** and **Height**: type a size in pixels and press Enter. Sizes can be from 100 to 3840 pixels. Press Escape to cancel.
-   **Rotate to landscape** or **Rotate to portrait**: swaps the width and height.
-   The zoom menu: **Fit** scales the page to fit the preview. You can also choose 50%, 75%, 100%, 125%, 150%, or 200%.

![A site in WordPress Studio's device toolbar at the iPhone 17 size, with the toolbar above the preview showing the device menu, the 402 by 874 size, the rotate button, and Fit zoom, and drag handles on the edges of the page.](../../../screenshots/images/responsive-mode.webp)

To resize the page by hand, drag any of its edges. You can also click an edge and use the arrow keys; hold Shift to move 10 pixels at a time. When you change the size by hand, the device menu switches to **Responsive**.

![The device menu of WordPress Studio's device toolbar open, listing Responsive and device sizes such as iPhone 17, Pixel 10, iPad mini, and Desktop, each with its width and height.](../../../screenshots/images/responsive-mode-presets.webp)

Each site keeps its device toolbar settings until you stop the site or quit WordPress Studio. The device toolbar isn’t available while the preview shows the **Database**, the **Email log**, or the **Design System**. To go back to the full-size preview, click **Hide device toolbar** (**×**) at the end of the toolbar, or choose **Hide device toolbar** from **Browser options**.
## Site menu

Each site has a menu with quick access to everything you can do with it. To open it, click the **Site menu** button, which shows the site’s name, at the top left of the site’s header, or right-click the site in the sidebar.

![The site menu in WordPress Studio, open from the button with the site's name in the site's header, with Stop, Tools, Open in, and Open Admin, then Pin, Move to, Rename, Duplicate, and Settings, then Checkpoints, Share, Publish, and Export, and Delete.](../../../screenshots/images/site-menu.webp)

The site menu groups its items:

-   **New chat**: starts a new [WordPress Studio Code](https://wordpress.studio/docs/studio-code/) chat for the site, once you’ve logged in or connected an AI provider
-   **Show chat** or **Hide chat**: shows or hides the chat beside the preview, while the panel is open
-   **Start** or **Stop**. When several sites are running, **Stop** is a submenu with **Stop site**, **Stop other sites**, and **Stop all sites**.
-   **Tools**: opens the site’s **Browser**, **Design System** (when it has one), **Database**, or **Email log** in the site preview (see [View sites](https://wordpress.studio/docs/sites/#view-a-site-in-the-preview))
-   **Open in**: opens the site in other apps (see below), with **Change defaults…** at the bottom
-   **Open Admin**: opens WP Admin, logged in, in your browser
-   **Pin** or **Unpin**: keeps the site in the **Pinned** section at the top of the sidebar
-   **Move to**: moves the site into one of your [sidebar sections](https://wordpress.studio/docs/sites/#organize-the-sidebar), or into a **New section**
-   **Rename**
-   **Duplicate**: a notice shows the progress while WordPress Studio copies the site
-   **Settings**: opens the site’s [settings](https://wordpress.studio/docs/sites/#site-settings)
-   **Checkpoints**: **Save checkpoint…** creates a [checkpoint](https://wordpress.studio/docs/sites/#checkpoints) with an optional name. **View checkpoints** opens the site’s checkpoint history.
-   **Share**: **Create preview**, and **Copy links** and **Visit previews** once the site has previews. See [Preview sites](https://wordpress.studio/docs/preview-sites/)
-   **Publish**: see [WordPress Studio Sync](https://wordpress.studio/docs/sync/)
-   **Export** (**Export site** or **Export database**): see [Import & export](https://wordpress.studio/docs/import-export/)
-   **Delete**

Site actions are also available in the command palette: press ⌘K (Ctrl+K on Windows and Linux) and start typing. A few actions are only there, such as **Restart site**, **Import backup…**, and **Copy site URL**. The palette lists actions for the current site first, then the current chat, then the app.

On macOS, you can also open a site from Spotlight: search for the site’s name and choose **Open** followed by the name. WordPress Studio starts the site if it’s stopped and shows it in the preview. **New WordPress Studio Site** opens the **Add site** dialog.

### Site email

WordPress Studio saves the emails your site sends, such as password resets and notifications, instead of sending them. To read them, open the site menu and choose **Tools → Email log**, or click **New tab** (**+**) above the preview and choose **Email log**.

The **Email log** lists the site’s emails. Select one to read it: you’ll see who it’s **From** and **To**, its **Date**, and any attachments, and you can switch between its **HTML**, **Text**, and **Source**. To open the folder where the emails are saved, click the **Open in** button at the top of the list, which names your file manager, such as **Open in Finder**.

Each email is saved as an `.eml` file, which opens in your mail app. The folder is in `~/.studio/email/`, not in the site’s files, so emails aren’t exported, published, or shared with the site. WordPress Studio keeps the 100 most recent emails for each site, and deletes the folder when you delete the site. In the terminal, `studio status` shows the folder as **Email**.

### Open a site in other apps

<span id="open-in-menu"></span>The **Open in** submenu in the site menu lists the apps on your computer that can open the site:

-   **Browser**, or the name of your default browser: the site’s front end, in that browser
-   **Finder** (macOS), **File Explorer** (Windows), or your **File manager** (Linux)
-   Your code editor
-   Your terminal
-   **phpMyAdmin**

Choose **Change defaults…** at the bottom of **Open in** to pick a preferred editor, browser, or terminal under **Default apps** in **Settings → General**. If the site is stopped, **Browser**, **Open Admin**, and **phpMyAdmin** start it first. For a site that uses an external MySQL server instead of SQLite, **phpMyAdmin** is unavailable, because WordPress Studio’s phpMyAdmin supports SQLite only. Use a separate database client for that site.

![The site menu in WordPress Studio with its Open in submenu open, showing a browser, Finder, a code editor, Terminal, phpMyAdmin, and Change defaults….](../../../screenshots/images/site-menu-open-in.webp)

WordPress Studio can open sites in the following code editors:

-   Antigravity IDE
-   Cursor
-   PhpStorm
-   Sublime Text
-   Visual Studio Code
-   WebStorm
-   Windsurf
-   Zed

You can also open your sites with several terminal applications:

-   Terminal (opens Terminal on macOS, Command Prompt on Windows, and your system terminal on Linux)
-   iTerm (macOS)
-   Warp
-   Ghostty (macOS and Linux)
-   cmux (macOS)
-   Herdr (macOS)
-   Rex (macOS)

To choose which apps WordPress Studio uses to open your sites, open **Settings** from the account menu at the bottom of the sidebar, or press ⌘, (Ctrl+, on Windows and Linux). Under **General → Default apps**, choose a **Code editor**, **Browser**, or **Terminal**.

-   **Code editor** uses the first supported editor WordPress Studio detects when you choose **Auto-detect**.
-   **Browser** follows your computer’s default browser when you choose **System default**. Choose a browser by name to keep using it even if your computer’s default changes.
-   **Terminal** offers **Terminal** on macOS, **Command Prompt** on Windows, and **System terminal** on Linux, alongside other supported terminal apps that WordPress Studio detects.

## Site settings

WordPress Studio keeps the settings for the app and for each site in one **Settings** dialog. Use the **App** and **Site** switch at the top left to move between them, or search for a setting by name.

To open a site’s settings, choose **Settings** from the [site menu](https://wordpress.studio/docs/sites/#site-menu), or search for **Site settings** in the command palette.

![Site settings in WordPress Studio, showing the site details and local address controls.](../../../screenshots/images/site-settings.webp)

A site’s settings are grouped into these pages:

**General:**

-   **Site name**: Your local site’s name, as shown in WordPress Studio.
-   **Site folder**: Choose **Open folder** to see the site’s files.
-   **WordPress version**: The WordPress release for this site. Choose **Latest (automatic)** to keep WordPress updated, or select a specific release.
-   **Local address**: Choose an available **Port** from 1024 to 65535. For localhost addresses, choose a port that browsers allow. When the localhost address changes, WordPress Studio updates links to the previous address in the site's database. This group also includes **Use custom domain**, **Domain**, and **Enable HTTPS**. See [Using a custom domain and SSL](https://wordpress.studio/docs/sites/#using-a-custom-domain-and-ssl).
-   **WordPress credentials**: The **Username**, **Password**, and **Email** for the admin account, each with a copy button. You can use them to log into WP Admin on your local site and on your preview sites.

**Development:** Under **Runtime**, choose the WordPress environment, PHP version, and file access. Under **Debugging**, configure Xdebug, the debug log, script debugging, and browser error display. See [PHP runtimes](https://wordpress.studio/docs/php-runtimes/) and [Debugging in WordPress Studio](https://wordpress.studio/docs/debugging/). The number of PHP workers is set with the CLI: see [PHP workers](https://wordpress.studio/docs/php-runtimes/#php-workers).

**Skills** and **Instructions:** the agent skills and instruction files installed on this site. See [Agent Skills in WordPress Studio](https://wordpress.studio/docs/agent-skills-wordpress-studio/).

**Checkpoints:** the site’s checkpoints. See [Checkpoints](https://wordpress.studio/docs/sites/#checkpoints).

### Edit a site

To change a site’s settings:

1.  Open the site’s settings.
2.  Change any setting. **Save** and **Discard** buttons appear at the top of the dialog.
3.  Click **Save**. If the site is running and the change needs it, such as a new PHP version, WordPress version, port, or domain, the site restarts.

You can change the site’s name, PHP and WordPress versions, admin credentials, and domain. You can also change the WordPress version of a site that has never been started. Saving doesn’t overwrite the WordPress admin email, and changing only the admin username renames the admin user.

Before you change the PHP or WordPress version, check that your plugins and themes support it.

You can’t start, stop, or edit a site while a publish, pull, import, export, or checkpoint restore is running on it.

## Checkpoints

A checkpoint saves a site’s files and database together, so you can return the site to how it was. WordPress Studio saves one automatically:

-   At the start of each message you send in a [WordPress Studio Code](https://wordpress.studio/docs/studio-code/) chat on the site, before the agent changes anything. This includes chats in the terminal.
-   Before every pull or import into the site, including the one that fills a site you add from a backup or a remote site. See [Publish and pull your site](https://wordpress.studio/docs/sync/) and [Import and export sites](https://wordpress.studio/docs/import-export/).
-   Before every restore, so you can undo the restore.

To save one yourself, choose **Checkpoints → Save checkpoint…** from the [site menu](https://wordpress.studio/docs/sites/#site-menu), or click **Save checkpoint…** on the **Checkpoints** page of the site’s settings. You can give it a name, such as “Before redesign”.

Checkpoints aren’t available for a site that uses [your own MySQL server](https://wordpress.studio/docs/frequently-asked-questions/#how-can-i-use-wordpress-studio-with-the-mysql-server-of-my-choice).

If the site hasn’t changed since its latest checkpoint, WordPress Studio doesn’t save a new one automatically: the latest checkpoint already holds the site as it is, and it stands in for the new one. For example, when you answer a question the agent asked, your answer’s **Restore to before this** returns the site to that same checkpoint. A checkpoint you save yourself is always added.

If WordPress Studio can’t save the checkpoint for a chat message, the agent still answers it, and the message shows **No checkpoint was saved for this message.** If it can’t save the checkpoint before a pull or an import, the pull or import doesn’t start.

### Restore a checkpoint

-   In a chat, hover over a message you sent and click **Restore to before this**. This returns the site to how it was when you sent the message, undoing what the agent did in answer to it. It isn’t available while the agent is working.
-   Choose **Checkpoints → View checkpoints** from the site menu, then click **Restore** next to a checkpoint.

WordPress Studio asks you to confirm. A restore undoes every change made to the site since the checkpoint, including changes you made in the Site Editor or WP Admin. Before it restores, WordPress Studio saves the site as it is as a **Before restore** checkpoint, or keeps the latest checkpoint if the site hasn’t changed since: restore that one to undo the restore. A running site stops during the restore and starts again after it. Chats keep all their messages.

### Manage checkpoints

The **Checkpoints** page of a site’s settings lists its checkpoints, newest first. The title shows the name you gave it, the chat message, or a label such as **Before import**, with the date and time underneath. If you save a checkpoint without naming it, the date and time are its title. A site’s checkpoints share whatever didn’t change between them, so a checkpoint of a small change takes little space. Click **Delete checkpoint** (the trash icon) to delete one. If the site has two or more checkpoints, **Storage** shows how much space they use and offers **Delete all**.

Checkpoints are kept in WordPress Studio’s settings folder (`~/.studio/checkpoints/`), not in the site’s files, so they aren’t exported, published, or shared with the site. Archiving or deleting a chat keeps its checkpoints. Deleting the site deletes them.

### Checkpoint settings

Use **Save checkpoints automatically** in **App Settings → General** or in a site’s **Checkpoints** panel. The switch is on by default, and changing it in either place applies to all sites. Turn it off if your sites have very large uploads, where every checkpoint takes time and space. Sites keep their checkpoints, and you can still save and restore them.

Automatic checkpoints are deleted 30 days after they were saved, or after the last time they stood in for a new one. When a site’s checkpoints use more than 5 GB, WordPress Studio deletes its oldest automatic checkpoints until they fit, but never the site’s latest checkpoint. Checkpoints you saved yourself are kept until you delete them.

Checkpoints aren’t available for sites that use an external MySQL server.

To save, list, restore, and delete checkpoints in the terminal, see [Save and restore checkpoints](https://wordpress.studio/docs/cli/#save-and-restore-checkpoints).

## Organize the sidebar

Each site in the sidebar can be expanded to show its WordPress Studio Code chats. Local sites and the hosted sites you [work on directly](https://wordpress.studio/docs/sync/#bring-an-existing-website-into-wordpress-studio) share the **Sites** list: a globe marks a local site, and a cloud marks a live site. Pins, sections, sorting, and search work the same for both. To keep the sidebar tidy:

-   **Pin** the sites and chats you use most, from their menus or with ⌥⌘P (Ctrl+Alt+P on Windows and Linux). They appear in the **Pinned** section at the top of the sidebar.
-   Hover over a site in the sidebar to see a preview thumbnail, or click its actions (**⋯**) button for site and chat actions. For a hosted site, the preview shows its address, environment, and provider instead of a thumbnail.
-   Drag sites and chats to reorder them, or open the **Options for Sites** menu next to **Sites** and use **Sort sites by** (**Name**, **Type**, **Domain**, **Newest created**, **Status**, or **Manual order**) and **Sort chats by** (**Last updated** or **Manual order**). As you drag, WordPress Studio shows where the item will land. For the **Pinned** section, open **Options for Pinned** and use **Sort pinned by** (**Type** or **Manual order**).
-   Once the sidebar has hosted sites, **Filter by** in the same menu shows only **Local** or only **Live** sites. While a filter is on, a filter button next to **Sites** names it. To see every site again, choose **Reset filter** in either menu, or click **Clear site filter** below the list.
-   Click **Search sites** next to **Sites** to find a site by name in the command palette.
-   Group related sites into sections of your own, for example by client or project. See [Group sites into sections](https://wordpress.studio/docs/sites/#group-sites-into-sections).
-   Click **New chat in** followed by the site’s name (the pencil icon) next to **Recent** to start a chat for the site you’re viewing.
-   ⌘-click (Ctrl-click on Windows and Linux) or Shift-click to select several sites or chats and act on them together, for example to pin, mark as read, archive, or delete them.
-   When you archive a chat, WordPress Studio asks you to confirm. An archived chat leaves the sidebar, and you can still find it in the command palette. Click **Undo** in the notification to bring it back. To skip the confirmation, select **Don’t ask again**. To turn it back on, use **Confirm before archiving chats** in **Settings → General → Chat**.
-   In **Settings → General → Sidebar**, turn on **Keep one site expanded at a time** to collapse the other sites when you expand one. Turn off **Show recent chats** to hide the **Recent** section. You can also change these from the command palette.
-   When the sidebar is hidden, move your pointer to the window edge to peek at it temporarily, and WordPress Studio restores your preferred sidebar width after window resizes.
-   Click **Collapse all** next to **Sites** to close every site’s list of chats.

### Group sites into sections

Sections are headings of your own in the sidebar, below **Sites**, that hold the sites you put in them. A site is in one section at a time, and sites you haven’t placed stay under **Sites**.

-   **Create a section:** open the **Options for Sites** menu next to **Sites** and choose **New section**, or right-click a site and choose **Move to → New section** to create one with that site in it. **New section** in the **Options for Pinned** menu creates one directly below **Pinned**. Enter a **Section name** and click **Create section**. Two sections can’t have the same name.
-   **Move a site:** right-click the site or open its [site menu](https://wordpress.studio/docs/sites/#site-menu), choose **Move to**, and pick a section. Pick the checked section again to move the site back to **Sites**. You can also drag a site from one section to another, or select several sites and move them together. Moving a pinned site into a section unpins it.
-   **Add a new site to a section:** click **Add site to** followed by the section’s name (**+**) beside its heading.
-   **Rename or delete a section:** hover over the heading, open its options (**⋮**) menu, and choose **Rename** or **Delete section**. Deleting a section keeps its sites and moves them back to **Sites**. The same menu sorts and filters the sites in that section.

Click a section’s heading to collapse or expand it. Drag a heading to move that section up or down the sidebar. **Pinned**, **Sites**, and **Recent** move the same way. **Reset interface** in **Settings → General** puts the sections back in their default order, clears the sidebar’s filters, and restores the default sorting. It keeps your manual order.

## Delete a site

Deleting a site removes it from WordPress Studio, along with its WordPress Studio Code chats, its checkpoints, and any previews you shared. To keep a copy of the site, [export it](https://wordpress.studio/docs/import-export/) first.

1.  Choose **Delete** from the [site menu](https://wordpress.studio/docs/sites/#site-menu). WordPress Studio asks you to confirm.
2.  (Optional) To also delete the site’s files from your computer, select **Also move files and database to Trash**.
3.  Click **Remove site**.

If WordPress Studio can’t move the files to the Trash, it removes the site anyway and shows **Site files left on disk** with the folders to delete yourself.

To delete several sites at once, select them in the sidebar, right-click the selection, and choose **Delete *N* sites**. To keep one of them, click **Exclude** (**×**) next to its name in the confirmation, then click **Remove sites**.

For a WordPress.com preview, choose **Delete**, then **Delete site**. This permanently deletes the preview and its content. You can still read your chats.

For a live WordPress.com site, choose **Hide from sidebar**. For a site added over SSH, choose **Remove from sidebar**. The site stays on its server. To pick up your chats, open **Add site** and choose **Existing site**.

![The confirmation WordPress Studio shows before removing a site, saying that removing the site deletes its chats and shared previews, with an Also move files and database to Trash checkbox and Cancel and Remove site buttons.](../../../screenshots/images/delete-site-dialog.webp)

## Troubleshooting

### Why can’t I add a site to this folder?

The folder must be empty, or contain an existing WordPress site. If it has other files, choose another folder, or [add the existing WordPress folder](https://wordpress.studio/docs/sites/#add-an-existing-wordpress-folder).

### Why can’t my site connect to its database?

The site’s folder has its own `wp-config.php`, so WordPress connects to the database server that file names instead of the SQLite database WordPress Studio sets up. When that server isn’t running, or its settings are wrong, the site can’t start, and WordPress Studio shows “WordPress could not connect to the database that the wp-config.php file in this folder points to.” Start the database server and check the settings in `wp-config.php`, then start the site again. You can also [import a backup of the site](https://wordpress.studio/docs/import-export/) into a new site, which uses SQLite.

### What do I do when another app is using a port my site needs?

A site can’t start while another app holds its port. Choose **Change port…** in the notification, accept the suggested port or enter your own, and choose **Save**. WordPress Studio tries to start the site again while the other app keeps running.

Sites with a custom domain also need ports 80 and 443. If another app holds one of these ports, WordPress Studio can name it in the notification, for example **Herd is using port 80**. Click **Close and retry** to have WordPress Studio close that app and start the site again. If the app runs as an administrator, your computer asks for your password first. Save your work in that app before you click. WordPress Studio asks it to quit, then force closes it after two seconds. On Windows, it force closes the app right away.

If WordPress Studio can’t close the app, or the app takes the port again, quit it yourself and start the site again. If WordPress Studio can’t identify the app holding the site’s port, it still offers **Change port…**. For a blocked custom-domain proxy port, the notification shows the port number and offers **Close and retry** when it can identify the app. For ports 80 and 443, you can also turn off the site’s custom domain to use `localhost`.

### Why are site actions turned off?

A publish, pull, import, export, or checkpoint restore is running on the site. Wait for it to finish.

### Why does my site say “This site answers only on localhost or its own domain.”?

A local site answers only requests addressed to `localhost`, `127.0.0.1`, or the site’s own custom domain, so a web page on another address can’t read it. You see this message, with a 403 error, when you open the site by another name, such as your computer’s network address or a tunnel’s address. Open the site at its `localhost` address or its custom domain. For a tunnel, see [How can I use a tunneling tool (ngrok) with WordPress Studio?](https://wordpress.studio/docs/frequently-asked-questions/#how-can-i-use-a-tunneling-tool-ngrok-with-wordpress-studio)

### Why is phpMyAdmin unavailable for my site?

The site uses an external MySQL server. WordPress Studio’s phpMyAdmin works only with SQLite. Use a separate database client for that site.

### What do I do when my site shows errors after I change its PHP or WordPress version?

A plugin or theme may not support the new version. Change the version back in the site’s settings, or turn on the [debug log](https://wordpress.studio/docs/debugging/#turn-on-the-debug-log) to find the plugin or theme that fails.

## Related

- [Publish and pull your site](https://wordpress.studio/docs/sync/)
- [Import and export sites](https://wordpress.studio/docs/import-export/)
- [Blueprints in WordPress Studio](https://wordpress.studio/docs/blueprints/)
- [SSL in WordPress Studio](https://wordpress.studio/docs/ssl-in-studio/)
- [Debugging in WordPress Studio](https://wordpress.studio/docs/debugging/)
- [WordPress Studio CLI](https://wordpress.studio/docs/cli/)
