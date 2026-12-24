# Host test

Measures what a WordPress host allows a plugin to do over HTTP, to decide how WordPress Studio can pull and push sites it can't reach over SSH (STU-3109). It is a test plugin and a script that calls it, and ships in no app.

**Use it on empty test sites only**, never on a site someone relies on. The plugin is separate from the WordPress Studio plugin in `apps/wordpress-plugin`.

## Test a host

`node scripts/host-probe/build.ts` builds `build/wordpress-studio-host-test.zip`, the one file a tester needs: the plugin's own zip, the script as plain JavaScript, and [instructions](instructions.txt). Follow those to test a host yourself too, or run `index.ts` in place of `host-test.mjs`. Add `--long` to also try a request of 130 seconds.

A host that refuses the plugin or blocks the first request is a result too: write it down, as no file is saved for it.

Put the files testers send back in `scripts/host-probe/results/`, which Git ignores, and `node scripts/host-probe/index.ts summary` prints them as one table.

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

It answers only requests signed with the key an administrator approved, for 24 hours, and each request once. An approved key can read the server's PHP, WordPress and database settings, and create, rename and delete the test's own tables (`studio_probe_*`) and folders (`studio-probe-<random>`). There is no way to run code or SQL through it, or to read the site's content. Deactivating the plugin removes everything it made.
