# Experimental features

## About this doc

How WordPress Studio keeps unfinished work on trunk without anyone running into it, and how people try it once it's ready.

## The list

Every feature that isn't on for everyone yet is an entry in `packages/common/lib/experimental-features-list.ts`, with a name, a description, an owner, an environment variable and a stage. All are off by default.

| Stage            | How it turns on                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------- |
| `in-development` | Its environment variable, set for the CLI or for the Studio app, whose CLI processes inherit it               |
| `ready-to-try`   | A toggle in Settings ▸ General ▸ Experimental. The variable still works for anyone who hasn't used the toggle |

A variable counts as set unless it is empty, `0` or `false`. The Experimental group shows only when a feature is ready to try.

The toggle is saved as `preferences.experimentalFeatures` in `~/.studio/config.json`, so the app and the CLI agree.

## Checking a feature

- In Node (the CLI, the Desktop main process, `studio ui`'s server): `isExperimentalFeatureEnabled( id )` from `@studio/common/lib/experimental-features`.
- In `apps/ui`: a preference the host computes with that check, as `multiplayer` is. The UI never reads the variable.

While a feature is off, WordPress Studio looks and works as if it didn't exist. Cover that with a test.

## Adding, moving and removing a feature

1. Add its id and entry to the list as `in-development`, and put its code behind the check.
2. When its owner thinks others can use it, change the stage to `ready-to-try`. That adds the toggle and its Settings search entry.
3. End it: ship it to everyone or delete it. Either way, remove the entry and every check.

A feature that people should keep being able to turn off after it ships gets an ordinary setting.

"Pull with Reprint" has an ordinary setting too, shown while the feature is on, which switches back to the Jetpack Backup pull. Before it becomes `ready-to-try`, remove that setting, so there is one toggle.
