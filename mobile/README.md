# WordPress Studio Mobile

**Experimental spike for a draft PR, not planned for merge.** WordPress Studio Mobile is WordPress Studio for live sites: one place to manage all your WordPress sites in natural language. Each site’s agent runs on its server. The phone is only a client: it doesn’t run agents, use SSH, or build local sites. This standalone Expo project shares no packages or tooling with the desktop app or CLI.

## Run it

```sh
cd mobile
npm ci
npx expo start
```

Use Node.js 22.13+ on the 22.x line, or 24.3+ on the 24.x line. Browser sign-in requires a native development build that registers `wp-studio://auth` and `studio-agents://auth`. Run `npx expo run:ios` (macOS with Xcode) or `npx expo run:android` (with the Android SDK), then `npx expo start --dev-client`. Expo Go supports manual self-hosted sign-in only.

## Connect your sites

- **WordPress.com:** Choose **Sign in with WordPress.com**. The app uses the same OAuth client and redirect as desktop WordPress Studio and lists the active sites on your account. It keeps the token in SecureStore and deletes it from the device on sign-out. If it expires, choose **Sign in again**.
- **Self-hosted:** Choose **Add a self-hosted site** and enter the URL of a WordPress site with an A2A 0.3 streaming agent card and the Agents API conversation abilities. Approve an application password in the browser, or create one under **Users → Profile → Application Passwords** and enter it with your username. Don’t enter your main WordPress password. Removing the site deletes its saved credentials from SecureStore; revoke the application password in your WordPress profile if you also want to disable it on the server.

Self-hosted agent cards and endpoints must be on the same origin. Explicit `http://` URLs are allowed only for loopback and private IPv4 development addresses, where application passwords travel unencrypted. Use a reachable LAN address for a physical device.

## Chat with a site’s agent

Select a site and use the **New chat** composer. Replies stream over A2A and render as Markdown. Sites without an agent are listed, but have no composer.

- **WordPress.com:** The agent retains history under the A2A context ID. The device keeps only a per-account, per-site chat index in AsyncStorage: context IDs, titles made from the first prompt, and last-activity timestamps. Reopening a chat starts with an empty view and continues the original context. The app doesn’t store transcripts.
- **Self-hosted:** Chats and messages are listed from the site’s Agents API. You can continue app chats, while chats recorded from other platforms are read-only here.

## Open questions

- Can mobile share the `wp-studio://` scheme and OAuth client with desktop WordPress Studio, or does it need its own client and redirect?
- Can WordPress.com provide a server-side listing for site-agent chats so the list follows users across devices?
- How should push notifications for agent replies work?
- How should Spacefast sites appear and connect?
- How should shared channels and threads work? See [Automattic/agents-api#626](https://github.com/Automattic/agents-api/issues/626).
