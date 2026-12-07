# Xdebug in WordPress Studio

Turn on Xdebug for a WordPress Studio site to set breakpoints, step through PHP code, and inspect variables from your code editor.

[Xdebug](https://xdebug.org/) is a PHP extension for step-through debugging. It ships with WordPress Studio, so there’s nothing to install on your computer. When Xdebug is on, every request to the site starts a debug session and connects to your editor on port `9003`.

**Applies to:** every local site, in the WordPress Studio app and WordPress Studio CLI. You don’t need a WordPress.com account. Your editor needs a PHP debugger that listens on port `9003`, such as Visual Studio Code with the PHP Debug extension, or PhpStorm.

## Before you start

- A code editor with Xdebug support. This page covers [Visual Studio Code](https://wordpress.studio/docs/xdebug/#set-up-visual-studio-code) and [PhpStorm](https://wordpress.studio/docs/xdebug/#set-up-phpstorm).
- No other site with Xdebug turned on. Xdebug runs on one site at a time.

## Turn on Xdebug

<span id="enabling-xdebug"></span>To turn on Xdebug in the app:

1.  Choose **Settings** from the site menu. To open the site menu, click the **Site menu** button with the site’s name at the top left of the site’s header, or right-click the site in the sidebar.
2.  Select **Development**, then find **Debugging**.
3.  Turn on **Xdebug**.
4.  Click **Save** at the top of the dialog. An Xdebug icon replaces the globe icon next to the site in the sidebar. If the site is running, it restarts with Xdebug loaded.

To turn on Xdebug from the terminal, run this from the site’s directory:

```bash
studio config set --xdebug
```

To turn it off, turn off **Xdebug** on the **Development** page and click **Save**, or run `studio config set --no-xdebug`.

## Set up your editor

<span id="using-xdebug-with-your-ide"></span>Connect your editor after Xdebug is on. WordPress Studio runs sites on native PHP, which uses the real file paths on disk, so you don’t need a path mapping. If you set up a `/wordpress` path mapping for the Sandbox runtime, which WordPress Studio 1.24.0 removed, you can delete it.

### Set up Visual Studio Code

<span id="visual-studio-code-setup"></span>To debug a site in Visual Studio Code:

1.  Install the [PHP Debug extension](https://marketplace.visualstudio.com/items?itemName=xdebug.php-debug).
2.  Create a `.vscode/launch.json` file in your project with the configuration below.
3.  Set breakpoints in your code.
4.  Choose **Run → Start Debugging**. Visual Studio Code starts listening on port `9003`.
5.  Open a page of the site in the preview or your browser. Visual Studio Code stops at the first breakpoint the request reaches.

```json
{
  "version": "0.2.0",
  "configurations": [
    {
      "name": "Listen for Xdebug",
      "type": "php",
      "request": "launch",
      "port": 9003
    }
  ]
}
```

### Set up PhpStorm

<span id="phpstorm-setup"></span>To debug a site in PhpStorm:

1.  Go to **Site settings → Development → Debugging**.
2.  Under **Xdebug**, check that **Debug port** is `9003`.
3.  Turn off **Force break at first line when no path mapping specified**.
4.  Turn off **Force break at first line when a script is outside the project**.
5.  Click **Start Listening for PHP Debug Connections** in the toolbar.
6.  Set breakpoints in your code.
7.  Open a page of the site in the preview or your browser. PhpStorm stops at the first breakpoint the request reaches.

Steps 3 and 4 stop PhpStorm from pausing on the first line of every request.

## Limits

- <span id="important-limitations"></span>**One site at a time.** If another site already has Xdebug on, the **Development** page shows “Xdebug is enabled on another site:” followed by that site’s name. Turn off Xdebug on that site first.
- **Slower pages.** Xdebug slows down every request on the site, because each one starts a debug session. Turn it off when you aren’t debugging.

## Troubleshooting

### Why can’t I turn on Xdebug for this site?

Another site has Xdebug on. In the app, the **Development** page names that site. In the terminal, `studio config set --xdebug` stops with this error:

```text
Only one site can have Xdebug enabled at a time. Disable Xdebug on "<site name>" first.
```

Turn off Xdebug on the named site, then turn it on for this one.

### Why doesn’t my editor stop at my breakpoints?

Check each of these:

- Xdebug is on for this site, and the site shows the Xdebug icon in the sidebar.
- Your editor is listening for debug connections on port `9003`.
- The breakpoint is in code the request runs. Load the page that runs it.

### Why are pages slow?

Xdebug is on. Turn it off on the **Development** page when you aren’t debugging.

## Related

- <span id="learn-more"></span>[Debugging in WordPress Studio](https://wordpress.studio/docs/debugging/)
- [PHP runtimes](https://wordpress.studio/docs/php-runtimes/)
- [WordPress Studio CLI](https://wordpress.studio/docs/cli/)
- [Xdebug documentation](https://xdebug.org/docs/)
