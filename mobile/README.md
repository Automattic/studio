# WordPress Studio Mobile

**Experimental spike for a draft PR, not planned for merge.** WordPress Studio Mobile is WordPress Studio for live sites: one place to manage all your WordPress sites in natural language. Each site’s agent runs on its server. The phone is only a client: it doesn’t run agents, use SSH, or build local sites. It has its own dependencies, and shares the code that talks to sites with the desktop app: `packages/providers`.

## Run it

```sh
npm ci # In the repository’s root, for the shared packages.
cd mobile
npm ci
npx expo start
```

Use Node.js 22.13+ on the 22.x line, or 24.3+ on the 24.x line. Browser sign-in requires a native development build that registers `wp-studio://auth` and `studio-agents://auth`. Run `npx expo run:ios` (macOS with Xcode) or `npx expo run:android` (with the Android SDK), then `npx expo start --dev-client`. Expo Go supports manual self-hosted sign-in only.

## Connect your sites

- **WordPress.com:** Choose **Sign in with WordPress.com**. The app uses the same OAuth client and redirect as desktop WordPress Studio and lists the active sites on your account. It keeps the token in SecureStore and deletes it from the device on sign-out. If it expires, choose **Sign in again**.
- **Self-hosted:** Choose **Add a self-hosted site** and enter the URL of a WordPress site with an A2A 1.0 agent card and the Agents API conversation abilities. Approve an application password in the browser, or create one under **Users → Profile → Application Passwords** and enter it with your username. Don’t enter your main WordPress password. Removing the site deletes its saved credentials from SecureStore; revoke the application password in your WordPress profile if you also want to disable it on the server.

Self-hosted agent cards and endpoints must be on the same origin. Explicit `http://` URLs are allowed only for loopback and private IPv4 development addresses, where application passwords travel unencrypted. Use a reachable LAN address for a physical device.

## Chat with a site’s bots

A site shows its channels, the threads you follow in them, and your own chats with its agent. A dot marks what’s new since you last opened it on this device.

- In a channel, choose **Reply in thread** or **Open thread** under a message.
- When a bot asks a question, tap a choice or type an answer. Send files a bot asks for from Studio on a computer.
- An open conversation checks the site for new messages every few seconds.

The site keeps every conversation. The app stores only your sign-in, your list of self-hosted sites and when you last opened each conversation.

## Open questions

- How should push notifications for agent replies work?
- How should Spacefast sites appear and connect?
