# Notifications

Use the [toast helpers](../../data/app-messages.ts) to report an operation and its outcome. Use the same ID when progress becomes a result so the notification updates in place. Persistent notifications come from [the app message sources](../../data/queries/use-app-messages.ts).

- Write a short title that stands on its own. **Import finished** is enough for a routine success. When naming the app, use **WordPress Studio** in full.
- Omit the description by default. Add one when it tells the person what was affected, why an operation failed, or how to recover. Remove any sentence that repeats the title or button label.
- Offer at most one action. Use a short verb label such as **Copy link** or **Try again**. Supply the label and handler. The notification card provides the primary button, its placement, and a separate dismissal control when applicable.

The [preview notification](../../data/queries/use-sync-site.ts) shows **Preview ready** with **Copy link**. Only a warning adds a description. Copying briefly changes the label to **Copied** and leaves the link available to copy again.

Use the [update playground](../../dev/README.md) to check retry, download, and completion in light and dark mode.
