# Experimental features

## About this doc

How WordPress Studio keeps unfinished work on trunk without anyone running into it, and how people try it.

## The list

Every feature that isn't on for everyone yet is an entry in `packages/common/lib/experimental-features-list.ts`, with a name, a description, an owner and an environment variable. Each is off by default and has a toggle in Settings ▸ General ▸ Experimental. Voice input has settings of its own, so its toggle is with them in Settings ▸ General ▸ Dictation.

The toggle is saved as `preferences.experimentalFeatures` in `~/.studio/config.json`, so the app and the CLI agree. Without a saved choice, the variable turns the feature on, unless it is empty, `0` or `false`. Set it for the CLI or for the Studio app, whose CLI processes inherit it.

An entry marked `internal` offers its toggle, and its Settings search entry, only to people signed in with an Automattic account, while we test it ourselves. If it is already on for someone else, they still see the toggle, so they can turn it off. This decides what WordPress Studio shows. It isn't access control.

An entry with `platforms` runs only on those computers (Node's `<platform>-<arch>`, such as `win32-x64`). On the others the feature is off, whatever was chosen or set, and it has no toggle.

## Checking a feature

- In Node (the CLI, the Desktop main process, `studio ui`'s server): `isExperimentalFeatureEnabled( id )` from `@studio/common/lib/experimental-features`.
- In `apps/ui`: a preference the host computes with that check, as `multiplayer` is. The UI never reads the variable.

While a feature is off, WordPress Studio looks and works as if it didn't exist. Cover that with a test.

## Adding and removing a feature

1. Add its id and entry to the list, and put its code behind the check. The toggle and its Settings search entry come from the list.
2. End it: ship it to everyone or delete it. Either way, remove the entry and every check.

A feature that people should keep being able to turn off after it ships gets an ordinary setting.
