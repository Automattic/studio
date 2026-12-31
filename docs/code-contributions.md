# Code Contributions

## Development

### Required Dependencies

Before you can build and run the app, you need to install the following dependencies:

- [Node.js](https://nodejs.org/) - required JavaScript runtime environment.
- [Python](https://www.python.org/) - required for building native dependencies.
- [setuptools](https://pypi.org/project/setuptools/) - required for building native dependencies.

Many project contributors rely upon [`nvm`](https://github.com/nvm-sh/nvm) and [Homebrew](https://brew.sh) to manage Node.js and Python installations respectively.

If you manage packages with Homebrew you can do the following:

```bash
brew install python3 python-setuptools
```

`nvm` commands referenced in the remaining documentation operate under the assumption that installed Node.js versions are managed with `nvm`. To use the correct Node.js version and install the project dependencies, run the following commands:

```bash
nvm use
npm install
```

WordPress Studio uses npm workspaces. Run installs from the repo root (this also runs the nested CLI install required for packaging).

Postinstall reuses current server files in `wp-files` and caches server file downloads and PHP packages across checkouts. Set `STUDIO_DOWNLOAD_CACHE_DIR` to override the per-user cache directory or `STUDIO_FORCE_DOWNLOAD=1` to bypass the cache and rebuild the server files. An already installed PHP package in `php-bin` is still reused.

### Running the App

Once all required dependencies are installed, you can run the app with the following command:

```bash
npm start
```

This command starts the app in dev mode and opens it automatically, with the Chromium developer tools opened by default. Studio uses [Electron Forge](https://www.electronforge.io/) for running the app in dev mode, building, and packaging.

To start with a clean, isolated appdata file (useful for testing without affecting your real sites), use `npm run start:test` instead.

As with any Electron app, the code is split into two processes:

1. **Renderer Process** (reloads automatically):

   - The Agentic UI in `apps/ui/`, served by its own Vite dev server
   - Any code that runs in the browser window context

2. **Main Process** (relaunches the app automatically):
   - IPC handlers in `apps/studio/src/ipc-handlers.ts`
   - Electron main process code in `apps/studio/src/index.ts`
   - Node.js operations like file system access

When you save main process code, `npm start` rebuilds it and relaunches the app. After a change to the preload script (`apps/studio/src/preload.ts`), reload the window. The CLI, which runs the sites, is built once when `npm start` begins: run `npm run cli:build` after changing it.

A good rule of thumb: if the code interacts with the operating system, file system, or PHP server, it's likely main process or CLI code.

> [!TIP]
> If you encounter `Error: Cannot find module 'appdmg'` error, ensure that `python-setuptools` are installed in your environment according to the previous steps.

### Running the CLI

The CLI is built separately from the Electron app. There are two commands to be aware of:

- `npm run cli:build` runs a one-time build.
- `npm run cli:watch` watches the source files and rebuilds automatically.

Both commands output a `apps/cli/dist/cli/main.mjs` file. To test the newly built CLI code, run the following command:

```
node apps/cli/dist/cli/main.mjs
```

### Project Structure

The project follows a modular architecture with both global and feature-specific code organization:

#### Global Directories

| Directory                     | Description                                                                   |
| ----------------------------- | ----------------------------------------------------------------------------- |
| `apps/cli/`                   | Root directory for CLI code                                                   |
| `apps/studio/src/`            | Root directory for Studio code                                                |
| `apps/studio/src/lib/`        | Utility functions and helper libraries                                        |
| `apps/studio/src/modules/`    | Feature-specific code                                                         |
| `packages/common/`            | Shared code between CLI and Studio (constants, types, utility functions, etc) |
| `tools/`                      | Development-only tooling (not shipped): benchmarks, perf metrics, etc         |
| `tools/compare-perf/`         | Compare-perf tooling workspace                                                |
| `tools/eslint-plugin-studio/` | Custom ESLint rules                                                           |

#### Important Entry Points

| File                       | Description                                                                 |
| -------------------------- | --------------------------------------------------------------------------- |
| `apps/cli/index.ts`        | The entry point for the CLI bundle                                          |
| `scripts/`                 | Scripts for building and testing the app                                    |
| `apps/studio/src/index.ts` | The entry point for the main process                                        |
| `apps/ui/src/main.tsx`     | The entry point for the "renderer," the code running in the Chromium window |

#### Feature Modules

Main-process code for each feature lives in `apps/studio/src/modules/<feature>/lib/` (for example `sync`, `preview-site`, `import-export`, `user-settings`), and logic it shares with `studio ui` lives in `packages/common/`. The UI for those features lives in `apps/ui/src/`.

### Code Formatting

Code formatting is set up to make merging pull requests easier. It uses the same Prettier/ESLint mechanism as Calypso, the code powering the WordPress.com dashboard. See [JavaScript Coding Guidelines](https://github.com/Automattic/wp-calypso/blob/trunk/docs/coding-guidelines/javascript.md) for guidance on setting up your editor for code formatting.

### CLI Development

The CLI relies upon a separate instance of the app to run. When developing the CLI, the CLI can be invoked with the following steps:

- Run `npm start` to launch the first instance of the app.
- Within `apps/studio/forge.config.ts`, change the `WebpackPlugin` ports used for the second instance:
  - Set the development `port` to `3457`.
  - Add a `loggerPort` property set to `9001`.
- Run `npm start -- -- --cli"=<CLI-COMMAND>"` in separate terminal session.

## Testing

See [Testing](./testing.md) for every kind of test, how to run it, what CI runs, and where a new test goes.

## Debugging

The renderer process can be debugged using the Chromium developer tools. To open the developer tools, press <kbd>Cmd</kbd>+<kbd>Option</kbd>+<kbd>I</kbd> on Mac or <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>I</kbd> on Windows. You can also use the [React Developer Tools](https://chromewebstore.google.com/detail/react-developer-tools/fmkadmapgofadopljbjfkapdkoienihi) to debug the renderer process.

The main process can be debugged using the Node.js inspector. To do this, run the app with the `--inspect-brk` and `--sourcemap` flags:

```bash
npm start -- --inspect-brk --sourcemap
```

Then open `chrome://inspect` in a Chromium-based browser and click "inspect" next to the process you want to debug.

## Building Installers

Once all required dependencies are installed, you can build installers for the app.
Installers can be built on Mac (Intel or Apple Silicon), Windows (x64 or ARM64), and Linux (x64 or ARM64) using the following commands:

```bash
npm install
npm run make
```

After the build process completes, you can find the executables in the `out/` directory.

Linux has additional source-build steps and platform-specific troubleshooting — see the [Linux notes](./linux.md).

## Localization

See [Localization](./localization.md) documentation.

## Versioning and Updates

See [Versioning and Updates](./versioning-and-updates.md) documentation.

## Design Docs

- [Custom Domains and SSL](./design-docs/custom-domains-and-ssl.md)
- [Sync](./design-docs/sync.md)

## Dependencies

### Bundled workspace packages

The apps bundle the workspace packages (`@studio/common`, `@studio/agent`, …) together with their dependencies, except for what an app lists in its own `dependencies`. The CLI keeps those external and installs them with `install:bundle` (`apps/cli/vite.config.base.ts`).

A package dependency that can't be bundled, because it has native binaries or reads files from its own folder (such as `playwright` and `pi-tui`), is also listed in the app, with the same range as in the package. When an app no longer imports a dependency or needs it external, take it out of the app's list. `scripts/dependency-ranges.test.mjs` fails when a package and an app list the same dependency with different ranges.

### Playground packages

Pin `@wp-playground/*` packages, and any `@php-wasm/*` they pull in, to exact versions in every `package.json`, and bump them together. With a `^` or `~` range, `install:bundle` resolves a newer version once one is published, and npm installs duplicate nested copies of the shared packages.

Studio uses `@wp-playground/blueprints` only for Blueprint types and schema validation, and `@wp-playground/tools` for the phpMyAdmin files. Keep `@wp-playground/blueprints` a devDependency and import only types from it: Vite bundles the schema validator, and `packages/blueprints/details.ts` narrows the steps. A runtime import makes the CLI ship about 100 MB of its dependencies.
