# Sync WordPress Studio Sites

## About this doc

This design document describes the requirements, architecture, and data models for the **Studio Sync** feature.

## Context

WordPress Studio Sync enables developers to pull a live site down for local development (including themes, plugins, media, and the database) and then push changes back without manual exports or FTP. It supports both WordPress.com and Pressable sites with a Jetpack connection.

## Terminology

- **Sync**: Replicating files and database content between a local machine and a remote site in any direction. A partial sync is also possible, meaning that only certain files and folders or the database can be synced.
- **Push**: Copying changes from a local machine to a remote (staging or production) site.
- **Pull**: Copying changes from a remote site down to a local machine.
- **Staging site**: A staging site hosted on WordPress.com or a Pressable site with the environment type set to `staging`. WordPress.com staging sites can sync with production sites and vice versa. However, that is a different feature managed entirely in the WordPress.com Hosting Features web interface.
- **Production site**: A production site hosted on WordPress.com or a Pressable site with the environment type set to `production`.
- **Jetpack Backup**: A feature of WordPress.com that allows users to back up their sites and serves as the format used to share site data for the sync feature.
- **Sync connection**: A Sync connection is a relationship between a local machine and a remote site. That information lives on the local site's record in `config.json` (`connections`, each with the WordPress.com user it belongs to), and is read/written through `packages/common/lib/remote-sites.ts` so both Studio and the Studio CLI can update it. Deleting the local site removes its connections with it.

### Backup format

The backup format is a tar.gz file that contains the site data. It follows the format of the Jetpack Backup, which consists of:

- `wp-content/` folder
- `sql/` folder with a `.sql` file for each database table
- `wp-config.php` file (pull only: a push leaves the host's `wp-config.php` as it is)
- `meta.json` file

Folders in the archive are optional. If any are missing, they will simply be ignored, allowing for partial syncs. The Jetpack backup process is non-destructive: existing files will not be deleted.

## High level implementation

### Sync Connection

In order to sync, users must first connect a remote site to their local Studio site. When users click on "Connect site" in Studio, a modal will open to select the remote site. The list of sites is fetched from the WPcom API at `/me/sites` and will include all their simple, atomic, and Jetpack sites.

Compatible sites:

- WPcom sites with a Business or eCommerce plan.
- Pressable sites with a valid Jetpack connection.

Only WPcom sites with a Business or eCommerce plan can be connected. If a site with the Business plan does not have hosting features enabled, we will ask the user to do so before using Studio sync feature. Additionally, Pressable sites with a valid Jetpack connection can also be connected to Studio.

WordPress.com production and staging sites are grouped when users connect a production site, meaning they can easily sync with both sites from Studio.

Pressable production and staging sites are not grouped together on the Studio side. They are displayed as separate connected sites.

Users can connect multiple sites to Studio independently of their hosting provider.

### Pull

When the user clicks **Pull**, Studio opens a sync dialog that allows them to select which parts of the site to synchronize from the remote site to their local environment.

By default, all files and the database are pre-selected. Users can customize the sync options by opening a dropdown and selecting specific files and folders to pull. The file tree is then displayed with wp-content as the root, enabling selective syncing of specific parts of the site.

The available options are:

- **wp-content**: Select this to pull all of the content from your site. This operation will overwrite the local folders with the contents from the backup, including the themes, plugins, and uploads folders. Other existing files and folders will be ignored and not overwritten.
  - **plugins**: Pull all plugins from the remote site. This replaces any local plugins folder with the new ones found in the backup.
  - **themes**: Pull all themes from the remote site. This replaces any existing local themes folder with the new ones found in the backup.
  - **uploads**: Pull the media library (wp-content/uploads) from the remote site. This option will overwrite the local site’s uploads directory with the files from the backup.
  - **Other files and directories**: Pull all other files and folders inside wp-content that are not covered by the options above (for example, mu-plugins, fonts, etc.). This ensures custom or less-common directories can also be selectively synchronized.
- **database**: Pull the database from the remote site. This will overwrite the local database with the one from the backup. The database will be updated by running the WP-CLI sqlite import command.

When the user clicks **Pull** inside the dialog, Studio sends a request to the WPcom API to create a Jetpack Backup and generate a download link. Studio polls the API until the backup is ready, download the file to a temporary folder, and extract its contents.

The backup file includes only the options selected by the user. Once extracted, the corresponding changes are applied locally. If a full sync is selected, the local site is completely replaced, including the database. If only specific parts are selected, only those are updated.

### Push

When the user clicks **Push**, Studio opens a sync dialog allowing them to choose exactly which data to synchronize from their local site to the remote environment.

By default, all files and the database are pre-selected. Users can customize the sync options by opening a dropdown and selecting specific files and folders to push. The file tree is then displayed with wp-content as the root, enabling selective syncing of specific parts of the site.

See the Pull section for more details on the available options.

When the user initiates the **Push**, Studio creates a backup archive containing only the files and database the user has selected. Studio then applies it to the site over SSH, as it does for any SSH site (`ssh-sites.md`, WordPress.com sites), with a key WordPress.com gives the site for that push. The process is non-destructive: existing files and data not included in the backup are left unchanged. Pressable sites have no such key, and WordPress.com refuses one to a plan without SSH (the eCommerce and Personal trials), so for those Studio uploads the archive to the WPcom API, which restores the selected components through Jetpack Backup.

### Server checkpoints over SSH

When WordPress Studio pushes over SSH, to an SSH or WordPress.com site, it keeps the live tables and plugin and theme folders it replaced, along with any leftover SQLite drop-in it moved aside. `studio checkpoint list --remote-site <site>` lists the server checkpoints newest first, for a site named as `studio push` takes it. `studio checkpoint restore <id> --remote-site <site>` restores a whole checkpoint. It asks for confirmation in a terminal and requires `--yes` without one.

In the Desktop app and `studio ui`, open the connected live site’s actions menu in Publish and choose **Server checkpoints…**. The dialog lists what each checkpoint saved and lets you restore the whole checkpoint after confirming. The list refreshes after a restore so you can see the checkpoint that undoes it. The menu isn’t available in Studio Cloud or for Pressable sites. If the WordPress.com plan lacks SSH, the dialog explains why it can’t load the list.

A restore saves the current state of what it will replace before changing the live site and reports the new checkpoint's ID so you can undo the restore. It stages and swaps the saved tables without rewriting URLs or authors, leaves host-linked items alone, and flushes the server cache, and the edge cache on WordPress.com. Pressable sites and WordPress.com plans without SSH have none: Jetpack Backup keeps a restore point of theirs before each push. A checkpoint does not undo changes to uploads or other merged content, or remove plugins, themes, or tables that the push added.

Each new backup records the server-side site path, the save time, and whether a push or a restore made it. WordPress Studio keeps the latest three per site, plus the newest checkpoint from each of the previous seven UTC days. After a push or restore, it removes the extra daily checkpoints oldest first until the disk holding `.studio-sync` has at least 1 GB free and they take up at most 1 GB together, since the free space doesn’t show a quota on the account. If free space can’t be checked, it keeps no extra daily checkpoints. A restore always keeps its source and undo checkpoint.

Backups without a manifest are listed with their server path as having unknown origin. They cannot be restored because WordPress Studio cannot verify which site they belong to. Until this site has three checkpoints with manifests, these older backups have a separate shared limit of three. After that, only those more than seven days old are removed, since newer ones may belong to another site sharing the login.

### Live changes guard

Pushing the database replaces the live one, so whatever changed on the live site since the local copy was taken would be lost. Before a push that includes the database (`all` or `sqls`) to a WordPress.com, Pressable or SSH site, Studio asks the live site what changed since the connection's last pull or push that included the database (`lastDatabaseSyncTimestamp`; a file-only sync doesn't move it. For a pull it is the time the copy started, so a change made during a long pull counts; for a push, the time the pushed database went live):

- content: posts of any type and status, including pages and trashed posts, modified since then, and media uploaded since then,
- design: templates, template parts, navigation menus (block and classic), synced patterns and global styles modified since then,
- comments made since then,
- over SSH, WooCommerce orders placed or updated since then, whether WooCommerce keeps them in its own table or as posts.

The check goes the way the push does. Over SSH, for SSH sites and WordPress.com sites, Studio counts them in the database with its own WP-CLI, without loading the site's plugins, and corrects for a server clock that differs from the computer's.

Pressable sites and WordPress.com plans without SSH go through the WordPress.com REST API, which filters by these times on its side. Posts and menu items take the time in UTC; the comments and media endpoints compare it with the site's local dates, so Studio sends those the site's local time, using the offset the site's time zone had then rather than today's, and the earlier reading when the clocks went back. When something changed, the push stops before exporting anything:

- In a terminal, `studio push` says what changed and asks whether to overwrite it. Without a terminal it fails with the code `live_changed`; `--overwrite-live-changes` pushes anyway.
- The Publish panel's notice says what changed, and its update button becomes **Publish anyway** while the selection still includes the database. Confirming it pushes again with `overwriteLiveChanges`.
- The Studio Code agent's `site_push` tool fails with the same message and takes `overwriteLiveChanges` once the user chooses to publish anyway.

When the check finds nothing, the push checks again for what changed since, as an upload can take long: over SSH, before it changes any file and right before it swaps the tables in, and otherwise before the import starts. A change stops it with the same `live_changed` code, and leaves the live database, plugins and themes as they were.

Restoring a server checkpoint that holds the database brings back content older than the last sync, which these times would miss. So the connection remembers the restore (`databaseRestored`), and the next push of the database stops the same way, until a pull or push that includes the database. Another computer connected to the site doesn't know about the restore.

Pulling instead keeps the live changes, but it replaces the local database too, so the local changes would have to be made again.

The check lives in `checkLiveChanges` (`packages/common/lib/sync/live-changes.ts`), which the CLI's push runs; the Studio apps and the agent push through it. A check that fails, for example on a site without SSH that turned off its REST API, stops the push the same way, and the message says that Studio could not check. When only some of its API requests fail, a change the others found still stops the push.

This is interim protection, not merging. It does not see:

- orders on sites without SSH access from Studio, such as Pressable ones,
- settings, users or plugin tables, such as form entries,
- changes made in the last moment before the new database goes live, or, on sites without SSH access from Studio, while Jetpack Backup imports it,
- changes made while a push runs that was told to replace live changes, or to a site never synced with the database,
- items deleted permanently on the live site (emptied trash, a reset template, a deleted comment),
- changes on a connection that was never synced with the database, or was disconnected and connected again, since there is nothing to compare with,
- changes on those sites hidden by a clock that differs from WordPress.com's, since the sync time comes from the local clock.

The safe site publishing proposal (Automattic/studio#6024, `docs/design-docs/safe-site-publishing.md` on its branch) describes the intended model, which merges live and local changes instead.

## Limitations

Currently, Studio Sync does not support selective syncing of specific site elements, such as syncing only a single plugin, specific folder, or table. All sync operations involve the entire site, including the full database and wp-content files.

An archive pushed to WordPress.com, or published as a preview site, can be up to 5GB.

## Selective Sync Pull

When the modal is opened in pull mode, Studio fetches the latest rewind_id to display the remote files tree. The rewind_id is not sent back to the backend, and a new fresh backup is generated when the user starts the pull.

GET https://public-api.wordpress.com/wpcom/v2/sites/234098253/studio-app/sync/get-latest-rewind-id

Response

```json
{ "body": { "success": true, "rewind_id": "1753295179" }, "status": 200, "headers": [] }
```

Once Studio receives the rewind_id, it requests the files under wp-content. Additional requests are made after the user clicks the arrow to expand a specific folder.

POST https://public-api.wordpress.com/wpcom/v2/sites/${ remoteSiteId }/rewind/backup/ls

Payload

```json
{ "backup_id": "1753295179", "path": "/wp-content/" }
```

Response

```json
{
	"body": {
		"ok": true,
		"error": "",
		"contents": {
			"mu-plugins": {
				"type": "file",
				"has_children": true,
				"period": "1752575566",
				"id": "ZjY6L211LXBsdWdpbnMv",
				"total_items": 3
			},
			"index.php": {
				"type": "file",
				"has_children": false,
				"period": "1747227384",
				"id": "ZjY6L2luZGV4LnBocA==",
				"manifest_path": "f6:/index.php"
			},
			"fonts": {
				"type": "file",
				"has_children": true,
				"period": "1752229230",
				"id": "ZjY6L2ZvbnRzLw==",
				"total_items": 2
			},
			"wp-content.php": {
				"type": "file",
				"has_children": false,
				"period": "1752189576",
				"id": "ZjY6L3dwLWNvbnRlbnQucGhw",
				"manifest_path": "f6:/wp-content.php"
			},
			"extra-folder": {
				"type": "file",
				"has_children": true,
				"period": "1752189306",
				"id": "ZjY6L2V4dHJhLWZvbGRlci8=",
				"total_items": 1
			},
			"themes": {
				"type": "dir",
				"has_children": true,
				"id": "cjE6,ZjE6Lw==",
				"total_items": 234
			},
			"plugins": {
				"type": "dir",
				"has_children": true,
				"id": "cjI6,ZjI6Lw==",
				"total_items": 39
			},
			"uploads": {
				"type": "dir",
				"has_children": true,
				"id": "ZjM6Lw==",
				"total_items": 8
			}
		}
	},
	"status": 200,
	"headers": {
		"Allow": "POST"
	}
}
```

The sync options used by Studio are: `all, paths, sqls`.
Instead of sending the options (plugins, themes or uploads) to the backend to pull, Studio will send the options: `['paths']` and include_path_list: [ the path ids from /ls endpoint ].
For example, if the user selects the database and the fonts folder, the request will be:

```json
{
	"options": [ "paths", "sqls" ],
	"include_path_list": [ "ZjY6L2ZvbnRzLw==" ]
}
```

If all the files and folders and the database are checked, then Studio will only send the options `['all']`, without include_path_list.

### File Merge Behavior

When pulling from a Jetpack backup, Studio now uses a merge strategy for wp-content files:

- **Files are merged, not replaced**: The import process copies files from the backup into the local wp-content directory without removing existing files
- **Existing files are overwritten**: If a file exists in both the backup and local site, the backup version overwrites the local version
- **Local-only files are preserved**: Files that exist only in the local site (not in the backup) remain untouched
- **Dynamic folder support**: Any folder structure within wp-content is supported (not limited to plugins, themes, uploads)
- **Example**: If the backup contains `wp-content/extra-folder/index.php` and the local site has `wp-content/extra-folder/example-file.php`, after import both files will exist

This merge behavior ensures that custom files and folders in the local development environment are not lost during sync operations.
