# PHP runtimes

WordPress Studio runs every site on native PHP binaries and supports PHP 8.3, 8.4, and 8.5.

A site set to an older PHP version, such as PHP 8.2, runs on the closest supported version, PHP 8.3. PHP 8.2 stops getting security fixes at the end of 2026.

A PHP runtime is the program that runs a site’s PHP code. WordPress Studio’s native PHP runs with few layers between it and your computer, so sites are fast and behave like they would on a typical PHP server. Each site has its own PHP version, extensions, number of PHP workers, and file access setting.

**Applies to:** every local site, in the WordPress Studio app and WordPress Studio CLI. You don’t need a WordPress.com account.

## Change a site’s PHP version

To change the PHP version of a site:

1.  Choose **Settings** from the site menu. To open the site menu, click the **Site menu** button with the site’s name at the top left of the site’s header, or right-click the site in the sidebar.
2.  Select **Development**, then find **Runtime**.
3.  Choose a **PHP version**.
4.  Click **Save** at the top of the dialog. If the site is running, it restarts on the new version.

You can also choose the PHP version when you create a site, under **Advanced**, or run `studio config set --php 8.3` from the site’s directory. Check that your plugins and themes support the version you choose.

## PHP extensions

WordPress Studio’s PHP comes with the extensions most WordPress sites and plugins need, including APCu, BCMath, cURL, Exif, GD, igbinary, Intl, mbstring, MySQLi, OPcache, PDO MySQL and PDO SQLite, Redis, SOAP, Sockets, Sodium, SSH2, XSL, YAML, and Zip. On macOS and Linux, it also includes the Imagick extension, so WordPress can use ImageMagick to resize and convert images. [Xdebug](https://wordpress.studio/docs/xdebug/) is included and loads only on the site where you turn it on.

To check which extensions a site has, run this from the site’s directory:

```bash
studio wp eval 'print_r( get_loaded_extensions() );'
```

## PHP workers

Each site can run several PHP workers, and each worker serves one request at a time. By default, a site has up to 4 workers, so it can serve up to 4 requests at once. A site starts with one worker and starts the others when requests arrive at the same time. After 10 minutes without requests, the extra workers stop and one stays ready, so a running site you aren’t using holds little memory, and short pauses while you edit don’t slow the next page down. When every worker is busy, a new request waits for the first worker that becomes free. Give a site more workers if it serves many requests in parallel, for example from REST API clients, AI agents, or background tasks.

To change the number of workers, run this from the site’s directory with the [WordPress Studio CLI](https://wordpress.studio/docs/cli/):

```bash
studio config set --php-workers 8
```

The number can be from 1 to 64. If the site is running, WordPress Studio restarts it. To see the current number, run `studio config get php-workers`.

More workers don’t make a single request faster, and each one is another PHP process that uses more memory while it runs.

## File access

The **File access** setting controls which files PHP can read and write on your computer:

- **All files** (default): PHP can access any file on your computer.
- **Site directory:** PHP can access only the site’s folder, the system temporary folder, and a few WordPress Studio folders, such as the one phpMyAdmin runs from.

With **Site directory**, WordPress Studio sets PHP’s `open_basedir` directive and turns off a small set of risky PHP functions, such as creating symlinks or sending signals to other processes. This isn’t a strict sandbox. It protects against misbehaving or careless code, such as a path traversal bug that tries to read or delete files outside the site.

Symlinked files and folders inside the site, such as a plugin or theme you’ve symlinked from another folder, are allowed automatically. If you add a new symlink while the site is running, WordPress Studio restarts the site to allow it.

### Restrict a site to its own folder

To change a site’s file access:

1.  Choose **Settings** from the site menu.
2.  Select **Development**, then find **Runtime**.
3.  Set **File access** to **Site directory**.
4.  Click **Save** at the top of the dialog.

![The Runtime fieldset in site settings in WordPress Studio, with the PHP version set to 8.4 and File access set to All files.](../../../screenshots/images/site-settings-php.webp)

You can also choose the file access when you create a site, under **Advanced**. Existing sites keep their current setting.

To change the setting with the [WordPress Studio CLI](https://wordpress.studio/docs/cli/), run this from the site’s directory:

```bash
studio config set --file-access site-directory
```

Use `--file-access all-files` to go back to the default. You can also pass `--file-access` to `studio create`.

### Child processes

PHP can run external commands and start child processes, like a typical local PHP installation. Plugins and tools that run other programs keep working, such as image processing, backups, and Git.

Child processes run as your user account, and `open_basedir` doesn’t apply to them. Because of this, **Site directory** doesn’t protect against plugins or themes that are deliberately malicious. Only install code you trust.

## What happened to the Sandbox runtime?

Earlier versions of WordPress Studio offered a second runtime, **Sandbox**, which ran sites on [WordPress Playground](https://wordpress.org/playground/) WebAssembly binaries. WordPress Studio 1.24.0 removed the Sandbox runtime and the PHP runtime setting.

Sites that used the Sandbox runtime move to native PHP automatically the first time you open WordPress Studio or run a WordPress Studio CLI command after updating. You don’t need to do anything. If one of these sites was set to a PHP version that WordPress Studio no longer supports, such as PHP 7.4, WordPress Studio moves it to the closest supported version.

After the move:

- Sites that are already running when you update aren’t restarted. They switch to native PHP the next time they start.
- If you use Xdebug, you no longer need the `/wordpress` path mapping. Native PHP uses the real paths on disk, so remove any Sandbox path mappings from your editor. See [Xdebug in WordPress Studio](https://wordpress.studio/docs/xdebug/).
- If you created a site with the experimental `pull-reprint` command while it was on the Sandbox runtime, you may need to pull it again.
- Native PHP installs a site’s language pack if it’s missing, and WP-CLI can run as the root user, for example inside a Docker container.

The WordPress Studio CLI no longer accepts the `--runtime` option for `studio create` or `studio config set`.

## Troubleshooting

### Why are pages slow on Windows?

Before WordPress Studio 2.6.0, a site with **File access** set to **Site directory** ran without PHP’s file path cache, which made pages slow on Windows. Update WordPress Studio: both settings now load pages at the same speed. If pages are still slow, see [How can I make WordPress Studio faster on Windows?](https://wordpress.studio/docs/frequently-asked-questions/#how-can-i-make-wordpress-studio-faster-on-windows)

### Why does a plugin fail to read a file outside the site?

The site’s **File access** is **Site directory**, so PHP can’t open files outside the site’s folder. Symlink the file or folder into the site, or set **File access** to **All files**.

### Why is the site slow when many requests arrive at once?

Each PHP worker serves one request at a time, and a site has up to 4 by default. [Give the site more workers](https://wordpress.studio/docs/php-runtimes/#php-workers).

## Related

- [Xdebug in WordPress Studio](https://wordpress.studio/docs/xdebug/)
- [Debugging in WordPress Studio](https://wordpress.studio/docs/debugging/)
- [WordPress Studio CLI](https://wordpress.studio/docs/cli/)
- [WordPress Studio sites](https://wordpress.studio/docs/sites/#site-settings)
