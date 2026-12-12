# WordPress Studio Mobile

**Experimental spike for a draft PR, not planned for merge.** This is a portable iOS and Android client for chatting with agents on your WordPress sites, not for building or managing sites. It is a standalone Expo project; it shares no packages or tooling with the desktop app or CLI.

## Run it

```sh
cd mobile
npm ci
npx expo start
```

Use Node.js 22.13+ on the 22.x line, or 24.3+ on the 24.x line. Use the matching Expo Go release on iOS or Android with **manual** sign-in. To use browser sign-in, install a development build that registers `studio-agents://auth`: run `npx expo run:ios` (macOS with Xcode) or `npx expo run:android` (with the Android SDK), then `npx expo start --dev-client`.

## Connect a site

Enter the URL of a self-hosted WordPress site with an A2A 0.3 streaming agent card and the Agents API conversation abilities. Review the discovered agent, then choose **Sign in with WordPress**. WordPress opens in the system browser and asks you to approve a new application password. The app accepts the callback only for the site you are adding. If the browser stays on WordPress after declining, close it to return to the app.

To sign in manually, create an application password under **Users → Profile → Application Passwords** on the WordPress site, then enter your username and that password in the app. Do not enter your main WordPress password. The app uses HTTPS and same-origin agent endpoints. Explicit `http://` URLs are allowed only for loopback and private IPv4 development addresses, where application passwords travel unencrypted. Use a reachable LAN address for a physical device; native dev builds are recommended for local networking.

Credentials live in the device's SecureStore; only the connected site list is saved separately. Removing a site deletes its credentials from the device. To revoke the application password on the server, remove it from your WordPress profile. Chats stay on the site; the app doesn't store a local transcript. You can continue app chats from the composer, while chats recorded from other platforms are read-only.

## Open questions

- How should push notifications for agent replies work?
- How should WordPress.com sites connect using OAuth instead of application passwords?
- Should the app be able to reply into Discord-recorded threads?
- How should shared channels and threads work? See [Automattic/agents-api#626](https://github.com/Automattic/agents-api/issues/626).
- Does this experience belong in WordPress Studio or in the WordPress app?
