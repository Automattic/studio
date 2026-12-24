# Host test

Measures what a WordPress host allows a plugin to do over HTTP, to decide how WordPress Studio can pull and push sites it can't reach over SSH (STU-3109). It is a plugin for test sites, and ships in no app.

**Use it on empty test sites only**, never on a site someone relies on. The plugin is separate from the WordPress Studio plugin in `apps/wordpress-plugin`.

## Test a host

1. `node scripts/host-probe/build.ts` builds `build/wordpress-studio-host-test.zip`, the one file a tester needs.
2. On the test site, upload it under **Plugins → Add New Plugin → Upload Plugin** and activate it. That opens the test, which is also under **Tools**.
3. Follow the page: name the host and plan, start the test, download the results, and remove the plugin.

A host that refuses the plugin is a result too: write it down.

The test runs in the tester's browser, without cookies. Two things to know when reading the results:

- A firewall can let a browser through and stop an app. Send a request to the site's address from a script to see whether it does.
- Safari can give up on a request after 60 seconds by itself. The file names the browser.

## What it checks

Checks marked as needed are those pull and push can't do without.

| Check                                                         | Needed     | Decides                                                                 |
| ------------------------------------------------------------- | ---------- | ----------------------------------------------------------------------- |
| Request through the home page, `?rest_route=` and `/wp-json/` | Home page  | Which address the plugin answers on                                     |
| Authorization header                                          | No         | Whether an Application Password would work at all                       |
| Compressed, plain PHP and plain SQL bodies                    | Compressed | How a push sends code and content past a firewall                       |
| Largest request, 40 pieces in a row, 16 MB download           | Yes        | The size of each piece, and whether the host limits how often they come |
| Longest request                                               | 5 s        | How much work each step does                                            |
| Database import in steps, table swap and undo                 | Yes        | Whether the database part of a push works                               |
| MySQL 8 collation                                             | No         | Whether a push has to change the collations of the local export         |
| Folder swap in `wp-content`                                   | Yes        | Whether themes and plugins can be pushed, or only content and settings  |
| Private folder in `wp-content`                                | No         | Whether uploaded pieces can wait on disk without visitors reaching them |
| Site opens its own home page                                  | Yes        | Whether a push can notice that it broke the site, and undo itself       |

It doesn't cover Reprint, which pull builds on. Test that on the same site with [its plugin and client](https://developer.wordpress.org/reprint/getting-started/copy-a-site/).

## What the plugin can do

It answers only requests from its own page, which an administrator opened within the last hour. Those can create, rename and delete the test's own tables (`studio_probe_*`) and folders (`studio-probe-<random>`). There is no way to run code or SQL through it, or to read the site's content. Deactivating the plugin removes everything it made.
