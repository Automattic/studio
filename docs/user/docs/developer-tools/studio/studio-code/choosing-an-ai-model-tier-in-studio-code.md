# Choosing an AI model tier in WordPress Studio Code

When WordPress.com is your AI provider, pick Fast, Balanced, or Strong for each message in WordPress Studio Code. Stronger tiers cost more AI credits.

All three tiers use [AI credits](https://wordpress.studio/docs/studio-code/ai-credits-guidelines/). Fast works with your free allowance from the start. Balanced and Strong unlock after your first AI credit purchase.

**Applies to:** WordPress Studio Code in the WordPress Studio app and in the terminal, with WordPress.com as the AI provider. Other AI providers list their own models by name, and they don’t use AI credits. See [AI providers](https://wordpress.studio/docs/studio-code/#ai-providers).

## Choose a tier

<span id="the-short-version"></span>Pick the tier that fits the job:

| Tier | What it’s for | Can use free allowance? |
| --- | --- | --- |
| Fast | Everyday changes: small edits, quick fixes, straightforward requests | Yes |
| Balanced | Work that benefits from more careful reasoning, without the cost of the top tier | Yes, after your first purchase |
| Strong | Complex, high-stakes, or architecture-level work | Yes, after your first purchase |

Fast reads text only. It can’t look at images you attach or at screenshots of your site. Use Balanced or Strong when the agent needs to see the page. If you attach an image while Fast is selected, the composer says Fast needs Balanced or Strong and offers **Add credits** until your first purchase unlocks those tiers.

The models behind each tier change as newer models come out. For example, WordPress Studio 1.23 moved Balanced and Strong to newer models. You don’t need to change anything when this happens, because you choose by tier.

## Switch tiers

To change the tier in the desktop app:

1.  Click the model menu in the composer.
2.  Choose a pinned tier, or open **Other models** to find another tier. A checkmark shows the current tier in the main menu.

In the terminal, run `/model` and choose a tier.

You can switch tiers at any point, even in the middle of a task. WordPress Studio Code uses the selected tier for each new message.

![The WordPress Studio Code model menu open above the composer, with Fast selected, Balanced and Strong marked with a warning icon, and Other models below them.](../../../../screenshots/images/model-menu.webp)

## Unlock Balanced and Strong

<span id="balanced-and-strong-require-purchased-credits"></span>Your first AI credit purchase unlocks Balanced and Strong. Until then, the desktop model menu marks Balanced and Strong with a warning icon and **Needs credits**. Choosing one opens **Settings → Usage**, where you can buy credits. The terminal’s `/model` command explains how to unlock the other tiers.

```text
Models that need purchased AI credits are hidden — add credits to unlock them.
```

To buy credits in the desktop app, open **Settings → Usage**, choose an amount under **Top up your credits**, and click **Buy credits**. You complete the purchase on WordPress.com in your browser.

Once unlocked, Balanced and Strong stay available even after you spend your purchased balance. All three tiers use any remaining free allowance first, then purchased credits.

## How tiers use AI credits

<span id="all-tiers-use-ai-credits"></span><span id="how-credit-consumption-actually-works"></span>Every message in WordPress Studio Code spends AI credits, whichever tier you choose. Every WordPress.com account starts with a one-time free allowance of AI credits.

- **Every reply costs credits, including when you continue a conversation.** There’s no free “continue.” WordPress Studio Code treats a new question and the fifth follow-up in the same thread the same way.
- **Cost depends on reading and writing, not a flat fee per message.** It grows with how much the model reads, which is your prompt plus the conversation and project context, and how much it writes back. A short, targeted request costs less than one that makes the model work through a lot of code or write a long answer.
- **Stronger tiers cost more per reply.** Balanced and Strong use models that cost more to run, so the same question costs more on Strong than on Fast, even a simple one.
- **Switching tiers doesn’t change what you already spent.** Each message costs what its tier charged when you sent it. Moving from Fast to Strong partway through a conversation only changes the messages you send after that.
- **Long or exploratory work adds up.** When a task takes several rounds of back-and-forth, retries, or investigation before the model acts, each round costs credits on top of the original request.

WordPress Studio Code doesn’t show a reply’s cost in advance, because it depends on what you asked and how the model answers. What you can rely on is the balance, which updates as you go, and the order of cost: Fast costs least, Strong costs most, and Balanced sits in between.

## Check your balance

<span id="keeping-an-eye-on-your-balance"></span>Open **Settings → Usage** in WordPress Studio to see how much of your one-time free allowance remains and how many purchased credits you have left. **Free allowance** and **Purchased credits** each show the credits remaining. Hover over the model button in the composer for a quick look at the balance your next message draws from.

When both balances are empty, prompts through WordPress.com pause until you add AI credits. You can buy credits inside WordPress Studio Code. See [How AI Credits Work](https://wordpress.studio/docs/studio-code/ai-credits-guidelines/) for purchase and account details.

## FAQ

### Does a new conversation cost more than continuing an old one?

No. Cost depends on what the model reads and writes in that reply, not on whether the conversation is new. A long conversation can cost more per reply than a new one, because the model carries more context. That comes from its size, not its age.

### Can I use different tiers in the same project or conversation?

Yes. You choose the tier for each message. For example, start a task on Fast and switch to Balanced or Strong only for the parts that need it.

### Why can’t I switch to Balanced or Strong when I still have free allowance?

Your first purchase unlocks those tiers. After that, you can use any remaining free allowance with them.

## Related

- [How AI Credits Work](https://wordpress.studio/docs/studio-code/ai-credits-guidelines/)
- [WordPress Studio Code](https://wordpress.studio/docs/studio-code/)
- [Providers in WordPress Studio](https://wordpress.studio/docs/providers/)
