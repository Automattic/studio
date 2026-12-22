# Bots

## About this doc

This document defines bots in WordPress Studio: what a bot is, how it is created, how it connects, and how people and bots talk together on a WordPress site. It is the reference for work on bots, channels and multiplayer chat across WordPress Studio, Agents API and the runtimes that run bots.

**This is a work in progress.** Much of the foundation is already released: channels, members, response policies, authored replies, an A2A server, and runtimes that connect to a site. Most of what remains is the experience in WordPress Studio and the rules around automations. [Status](#status) lists each piece, [Decisions](#decisions) lists what is settled, and [Open decisions](#open-decisions) lists what isn't.

It describes the architecture and the rules, not the exact APIs, which are expected to evolve. Items marked _(in review)_ have an open pull request, often a draft. Items marked _(planned)_ are not built.

## The idea

**A bot belongs to an organization, and an organization lives in one WordPress.** The bot's name, instructions, memory, permissions and conversations are kept there. The model it uses, the machine it runs on and the app people talk to it from can all change without losing any of that.

Three rules describe the whole model:

1. **An organization lives in one WordPress, its home.** It has people, bots, channels, knowledge and sites.
2. **Bots and channels belong to the organization.** Either can be tied to a site.
3. **Each site decides who can do what on it.** Belonging to the organization doesn't give a person or a bot access to a site. For a site that isn't WordPress, the home decides; see [Sites and accounts that aren't WordPress](#sites-and-accounts-that-arent-wordpress).

**For a business with one site, that site is the home.** There is nothing else to set up, and nobody sees the word organization. Any other arrangement is the same system with a different home:

| Who                                           | Their organization                        | Its home                             |
| --------------------------------------------- | ----------------------------------------- | ------------------------------------ |
| Someone working alone in WordPress Studio     | Themselves, with their local sites        | Studio's own site, on their computer |
| A business with one site                      | The business                              | That site                            |
| A publication with several sites              | The publication, with all of them         | Its existing WordPress network       |
| An agency                                     | The agency, working on its clients' sites | A private hosted WordPress           |
| An agency's client with its own bots and team | The client, separate from the agency      | The client's site                    |

**Clients stay separate.** A client that needs its own memory and team is its own organization, and it can give the agency's bots access to its site.

**What an organization has doesn't have to be a site.** A sports club may have one site and an Instagram account. The site is the home for both, and later WordPress Studio can be where the club manages the two together _(planned)_.

People and bots share channels, and a person mentions a bot to bring it in. WordPress Studio is where people create bots, talk to them and manage them.

A bot is closer to a teammate than to a chat window: it has a role, a place where it works, and a history other people can read.

### An example: Extra Chill

Extra Chill is a music publication running on WordPress, with several bots in production:

| Bot             | Its job                                              | What limits it                                                 |
| --------------- | ---------------------------------------------------- | -------------------------------------------------------------- |
| Extra Chill Bot | The main bot: builds and runs the site with its team | The permissions of the person speaking                         |
| Events Bot      | Works on the events site                             | Tied to that site, with web search and image tools turned off  |
| Events Reviewer | Reviews event submissions                            | Six tools: reading events and venues, and recording a decision |
| Game Master     | Narrates an interactive story                        | One tool: moving the story forward                             |

The bots differ in job, tools, model and where they run. To the people using them they are the same kind of thing.

## Terminology

- **Bot**: a named participant that can read a conversation and reply. In code and protocols it is an _agent_ (`agent:<slug>`, `agents/*`, A2A). The interface says bot.
- **Organization**: the people, bots, channels, knowledge and sites that share one home. A person can belong to several.
- **Home**: the WordPress an organization lives in. It can be the business's own site, a private WordPress, or Studio's own site. Where this document says the site stores a conversation or decides who answers, it means the home.
- **Studio's own site**: a WordPress that WordPress Studio runs out of sight on a person's computer. It's the home of their own organization, the one everybody starts with.
- **Runtime**: what runs a bot's turn: the site itself, a coding agent on a server, WordPress Studio on a laptop, or a remote service.
- **Space**: a top-level group of channels.
- **Channel**: a named place in an organization with members, such as `#general`. It can be about a site, or about anything else.
- **Thread**: one conversation in a channel. The site stores its transcript.
- **Member**: a person or a bot that belongs to a channel or thread.
- **Response policy**: when a bot answers in a given place.
- **Surface**: where someone is talking from: WordPress Studio, WP Admin, mobile, Discord, Slack.

## Principles

1. **The home is the source of truth.** Bots, members and transcripts are stored in the organization's WordPress. Apps show them and may cache them.
2. **Identity is separate from runtime.** Moving a bot from one runtime or model to another keeps its name, memory and history.
3. **The site decides who answers.** A client sends a message and its mentions. It never picks the responder, so a conversation behaves the same from every app.
4. **Every message has an author.** Bots read the transcript with authors attached, and each reply is credited to the bot that wrote it.
5. **A bot never gains access from the conversation it is in.** What a turn may do is limited by both the bot's own permissions and those of the person who asked. The limit is enforced outside the model.
6. **Open protocols under the hood.** Clients and remote bots connect over [A2A](https://a2a-protocol.org/), so one client works with bots on WordPress.com and on self-hosted sites. It's plumbing: the interface never mentions it.
7. **One bot is the simple case.** Someone with one bot sees an ordinary chat. Channels, members and policies appear when there is a reason for them.
8. **WordPress Studio uses the WordPress plugins.** Agents API provides conversations, Data Machine provides the bots, and Intelligence provides shared knowledge. Each is its own plugin. When one is missing something Studio needs, it's added there. Studio carries no copies or workarounds.

## What a bot is made of

| Part         | What it holds                                 | Where it lives                |
| ------------ | --------------------------------------------- | ----------------------------- |
| Identity     | Slug, name, description, avatar               | Home                          |
| Owner        | The person responsible for it                 | Home                          |
| Instructions | Its role and how it works                     | Home                          |
| Memory       | What it has learned                           | Home                          |
| Tools        | What it may use                               | Home , offered by its runtime |
| Access       | Who can talk to it, and at what level         | Home                          |
| Runtime      | Where its turns run, and on which model       | Set in the home               |
| Knowledge    | Documents it shares with the other bots there | Home                          |
| Policies     | When it answers, per channel or thread        | Home                          |

**Each bot has its own model,** set in WordPress with its other settings. A bot without one uses its home's default. The message box has no model switcher.

Agents API defines these parts. For bots created in WordPress, [Data Machine](#what-data-machine-adds) stores and manages most of them: instructions, memory, tools and models.

Only identity is required. A bot that runs elsewhere, such as WordPress Studio's, can keep its instructions, memory and tools there.

## Creating bots

A bot reaches a site in one of three ways:

| Way                | Who does it                        | Example                           | Today                                                |
| ------------------ | ---------------------------------- | --------------------------------- | ---------------------------------------------------- |
| **Create one**     | An admin gives it a name and a job | Events Reviewer                   | WP-CLI and code; no interface _(planned)_            |
| **Install one**    | A plugin or a portable bot package | Game Master comes with its plugin | Works                                                |
| **Bring your own** | A person adds the bot they run     | The WordPress Studio bot          | Site side works; WordPress Studio side _(in review)_ |

In WordPress Studio, creating or installing a bot is one **Add bot** action _(planned)_. Creating a bot asks for a name and what it should do. Everything else has a default that can be changed later.

Adding a bot changes nothing for the bots already there. It answers in the chats and channels started with it, and elsewhere when it's mentioned. See [Who answers](#who-answers).

**Start with one.** WordPress Studio's agent is there from the start, and it stays when other bots are added. Each new bot does its own job, and that job can include building and design. More bots are added one at a time, when there is a job for them. Nobody has to pick from a lineup to begin.

**A main bot is a habit, not a setting.** Extra Chill Bot is the main bot in practice, because its team set it to answer everywhere. Nothing in the system marks a bot as main, and several bots can answer every message in the same channel if people want that.

**Blueprints for bots** _(planned)_ are optional starting points for common jobs. A bot is defined in JSON and Markdown, so a blueprint is a bot package someone can add and then change by talking to it.

**Nobody gets a surprise bot.** A site never has a bot that nobody asked for, and a bot is never named after a person's login.

## Connecting bots

Every bot is registered on the site, whatever runs it. When it is the bot's turn, the site hands the turn to its runtime in one of three ways:

1. **On the site.** The turn runs in PHP. This suits bots with focused jobs, such as reviewing or narrating.
2. **The runtime collects the turn.** The site queues the turn, and the runtime asks for its work over an outbound connection. This works behind a home router, so it is how WordPress Studio on a laptop connects, and how coding agents running next to a site do.
3. **The site calls the runtime.** The site sends the turn to an A2A address or an HTTP endpoint.

The contract is the same for all three:

- The first turn in a conversation carries the transcript so far, with authors.
- The runtime is told who is speaking and where they are talking from.
- The reply is saved in the site's transcript, credited to the bot.
- The conversation has one ID everywhere, which is the site's.

### The WordPress Studio bot

WordPress Studio's built-in agent can join a site as that person's bot, for example `studio-chris` _(in review)_. It brings the tools on their computer: local sites, files and WP-CLI.

This is for reaching a person's own computer from a site's conversation. Nobody needs it to build with a site's own bot, which works on the site directly, so it comes late in the [order of work](#order-of-work).

- **It answers only its owner.** A mention from anyone else gets a short decline, because the bot acts with the owner's local tools. Sharing it can be a deliberate setting later.
- **It answers while WordPress Studio is running.** Otherwise the turn waits, and is answered when WordPress Studio starts.

### When a bot is offline

_(Planned.)_ The message is saved and the turn waits in the queue. The conversation shows that the bot is offline and the reply is pending, and other bots carry on. Waiting turns expire after 24 hours, so a laptop opened after a week doesn't answer old questions.

Today, a bot that can't be reached holds up the whole conversation ([agents-api#710](https://github.com/Automattic/agents-api/issues/710)).

## Studio's own site

Everybody who uses WordPress Studio starts with an organization of their own. Its home is a WordPress that Studio runs out of sight on their computer _(planned)_. It holds their preferences, WordPress Studio's agent, any bots they create, and chats from before a site exists.

- **There is no separate global level.** What would be global is the person's own organization, and it works like any other.
- **People never have to know it's there.** They see bots and chats, not another site to set up or look after.
- **Its bots can work on many sites.** Each works on the sites it has been given access to, and keeps one memory of its own.
- **WordPress Studio's agent lives here.** In another organization's channels it is that person's bot, so their files and memory stay on their computer. See [The WordPress Studio bot](#the-wordpress-studio-bot).
- **A shared organization needs a hosted home.** Teammates can't reach a WordPress on someone else's computer, so inviting the first one means moving the bots they'll share to the business's site or a private hosted WordPress. A person's own bots can stay.
- **WordPress Studio works without it.** If it doesn't start, sites and WordPress Studio's agent still work.
- **Its bots answer only that person.** They run on the person's computer and can reach their files. A bot answers other people once it runs on a server.
- **It's useful before anything is live.** Someone can create bots and work with them while building a site or a business, then move them to a server. A bot is defined in files, so it keeps its memory when it moves.

While it is only on one computer, its bots don't follow the person to their phone or the browser.

## Shared knowledge

Memory is what one bot has learned. **Knowledge** is what the whole organization knows: how the business works, its clients, its style, its decisions. Every bot there reads the same documents, so nobody explains the business to each bot in turn _(planned)_.

- It's kept in the home WordPress, as documents people can read and edit.
- Bots can add to it. Every change keeps its author and history.
- A bot sees only the documents the person asking may see.

[Intelligence](https://github.com/Automattic/intelligence) provides it. It's a WordPress plugin that keeps the documents as a wiki in the home, stored as WordPress posts, and gives every bot the same search and read tools. It can also search outside sources that the organization connects. It is its own plugin, installed when a home is set up, so it works on sites that don't use WordPress Studio.

**What exists:** reading, writing, search and revisions. The wiki is private unless a site makes it public, and access is checked on every read. WordPress.com already installs Intelligence with each bot it hosts.

**What's missing** _(planned)_**:**

1. **Members can read it.** A site can now let someone read the published documents and nothing else ([intelligence#29](https://github.com/Automattic/intelligence/pull/29), released in 1.2). Nobody has that by default, so adding someone to an organization still has to grant it.
2. **Restricted documents.** Access is the same for everyone who can read the private wiki. Some documents, such as client records, should be limited to certain people ([intelligence#27](https://github.com/Automattic/intelligence/issues/27)).
3. **Showing the bot as the author.** Intelligence now records the person and the bot behind every change ([intelligence#30](https://github.com/Automattic/intelligence/pull/30), released in 1.3). WordPress Studio has no screen for it yet.
4. **Adding files,** such as a PDF. Intelligence can now turn a file from the media library into a document people and bots can search ([intelligence#31](https://github.com/Automattic/intelligence/pull/31), released in 1.4). WordPress Studio has no way to add one yet. A PDF is read by the AI model set up on the site, and this hasn't been tried with a live model. The original file can usually be opened by anyone who has its link, even when the knowledge is private.
5. **A place in WordPress Studio** to read and edit the documents.

## Channels and threads

**Every channel belongs to the organization, and can be about a site.** Channels aren't stored inside sites, because some cover several sites or none, and because what a channel is about can change without moving its history.

Tying a channel to a site does two things:

- Bots in it know which site is meant, so "fix the header" needs no explanation.
- WordPress Studio can group it under that site.

It gives nobody access to the site. The site still decides what each person and bot may do there.

A channel's purpose comes from its site or topic, not from the bots in it. Bots come and go, one bot can be in many channels, and a channel doesn't need a bot at all.

- A space contains channels, and a channel contains threads. This is the structure people know from Slack and Discord.
- Creating a channel takes a name and, optionally, a site and the bot that answers in it. By default, anyone who can edit posts on the site can create one.
- A channel is visible to its **members** (the default) or to everyone in the organization.
- **Everyone in the organization** means the people who were added to it, by an invite or by an admin. Having an account on the home isn't enough, because a public site's subscribers and customers have one too. People who can edit posts count as added.
- Whoever creates a channel manages its members.
- Threads inherit the channel's members. A thread can add its own.

A private one-to-one chat with a bot stays what it is today: a conversation without a channel.

## Who answers

Each bot has a response policy in each channel or thread:

| Policy    | The bot answers                                                |
| --------- | -------------------------------------------------------------- |
| `always`  | Every message, unless the message is addressed to someone else |
| `mention` | When it is mentioned                                           |
| `never`   | Not at all                                                     |

WordPress stores the policy, and it works the same for every bot, WordPress Studio's agent included. People who manage a channel can change it there. The defaults:

| Where                                                    | Default policy                        |
| -------------------------------------------------------- | ------------------------------------- |
| A one-to-one chat with a bot                             | `always`                              |
| A channel or thread created with a bot                   | `always` for that bot                 |
| A new chat in WordPress Studio, with no other bot chosen | `always` for WordPress Studio's agent |
| A bot added or mentioned later, in any chat or channel   | `mention`                             |

Adding a bot never changes another bot's policy.

The rules:

- Mentioned bots answer. With no mention, `always` bots answer.
- Several bots answer one after another, and each sees the replies before it.
- By default a bot's reply wakes another bot only by mentioning it, and the chain has a limit, so bots can't loop.
- Mentioning a bot that isn't a member adds it with the `mention` policy, if the person has access to that bot.
- A message sent while a bot is working waits for the next turn.

**A bot can also judge for itself.** Instead of answering every message, its model reads the conversation and decides whether to reply. A team can write what each bot should answer, such as "only questions about events". This applies once another person or bot is in the chat. A mention always gets an answer, and so does someone alone with the bot. If every bot declines, nobody answers. Released in Agents API 0.54 ([#706](https://github.com/Automattic/agents-api/pull/706)); WordPress Studio has no field for it yet.

Other settings on the site include answering only certain people. WordPress Studio shows the three policies and leaves the rest as advanced settings.

## Automations

A bot also takes turns that nobody typed. An **automation** has three parts:

1. **A trigger:** a schedule, or an event such as an order, a form or a webhook.
2. **Optional steps:** work that needs no bot, such as fetching data. Many automations end here and never use a bot.
3. **A dispatch:** a message to a bot. The bot answers it like any other message.

**The reply comes back where the person asked.** An automation set up in a chat or thread posts there every time it runs, so the request, the results and any follow-up stay together. One set up for a channel, outside any thread, opens a new thread for each run.

After the dispatch it's an ordinary conversation. People can read it, reply and redirect the bot, and the bot can schedule its own follow-up in the same thread.

**Rules** _(planned)_

- **Named author.** The message shows the automation as its author, never a person who didn't write it.
- **Permissions.** An automation has an owner. Its turns get the narrower of the bot's permissions and the owner's. If the owner leaves the site, the automation pauses until someone takes it over.
- **Addressed.** A dispatch always names its bot, so the bot answers even under `mention`.
- **Visible.** Every automation is listed on its bot, with its trigger, channel, last run and a way to pause it.
- **Limited.** Each run counts toward the site's usage. An automation that keeps failing pauses and tells its owner.
- **Never silent.** When a run can't happen, for example because the site is out of AI credits, the conversation says so and how to fix it.

**Creating one** _(planned)_**:** ask a bot in chat. It shows the schedule, the channel and the job, and a person confirms before it's switched on.

**Today:** Data Machine runs the triggers and steps, and its `dispatch_message` task calls `agents/dispatch-message` in Agents API, which hands the message to a connector. Extra Chill runs its progress reports, weekly venue research and test alerts this way, delivered to Discord. On sites whose bot WordPress.com hosts, WP Coding Agents 5.4.9 delivers to the chat the person asked in. Delivery to a site's own channels is planned.

## Bringing in your team

Adding a person should take one step, and leave them ready to talk to the bots. The site's side of invites is built; the interface in WordPress Studio is _(planned)_.

1. **A team channel comes with the first bot** _(planned)_**.** Its members are the owner and that bot, so there's always somewhere to invite people to. It looks like an ordinary chat until someone joins.
2. **Invite by email or link,** from the conversation. The owner picks from plain choices, such as "can chat" or "can also edit the site", and the site maps them to WordPress roles.
3. **Accepting does everything.** It creates or connects the person's account on the site, adds them to the channel and gives them access to the bots named in the invite. Channel membership and bot access stay two separate things on the site; the invite sets both.
4. **They land in the conversation** _(planned)_**,** with its history, and the bot introduces itself and says what it can do for them.

**Rules**

- An invite names one channel and the bots the person may talk to, and the owner sees both before sending it. It doesn't open the site's other members-only channels, or any other bot.
- The default choice is "can chat", which can't change the site.
- An invite can't carry a role that manages the site or its users.
- **There are two kinds.** Anyone with a **link** can join with it until it expires or is cancelled. An **email invite** works once, for that address.
- A link gives only "can chat". Anything more takes an email invite.
- Both can create a new account. Someone who joins by link confirms their email address first, and an address that already has an account has to log in.
- Removing someone from the site ends their access to its channels and bots.
- Someone who joined by link and was removed can't use that link again. They could still join with a different email address, so when an owner removes a person, WordPress Studio offers to cancel the link too.
- A teammate needs no AI account. The organization pays for its bots' turns; see [decision 6](#decisions).

**Today:** Agents API has invites by link or email ([#679](https://github.com/Automattic/agents-api/issues/679)). Accepting one creates the account if it's needed, with the subscriber role by default, joins the channel and gives access to the named bots. On a multisite network, someone removed from a site loses its open channels, but for now keeps their place in members-only channels and their access to its bots ([#707](https://github.com/Automattic/agents-api/issues/707)). Links that anyone can use, and channels open only to the team, are released in 0.53 ([#702](https://github.com/Automattic/agents-api/pull/702)). Opening an invite straight in the mobile app is planned.

WordPress Studio's invite link is a referral for new users, not a way to join a site. The mobile app ([#6731](https://github.com/Automattic/studio/pull/6731), draft) already chats with a site's bots on WordPress.com and self-hosted sites.

## Permissions

Two separate questions apply to every turn:

1. **Who can see and post in this channel?** Channel membership and visibility answer it.
2. **Who can talk to this bot?** WordPress answers it, normally with an access grant on the bot. Site admins can talk to every bot.

**Joining a channel doesn't let someone talk to its bot.** They can read the channel, and they need access to the bot as well before it answers them. For every bot that would answer a message, including one that is mentioned, the site checks the access of the person who sent it.

What a turn may do is the narrower of the bot's permissions and the speaker's:

- An admin speaking to a coding bot can have it change the site.
- An editor speaking to the same bot, in the same thread, gets only what an editor may do.
- When a bot asks another bot for something, the person who started it still sets the limit.

### Asking for approval

When someone asks for a change they can't make themselves, the bot can prepare it and ask _(planned)_:

1. The bot shows the change it would make, in the conversation.
2. Someone who is allowed to make that change approves or declines it.
3. An approved change is made with the approver's permission, exactly as shown. The conversation records who asked and who approved.

The bot can't approve its own request, and a request can be given a time after which it expires.

Agents API stores requests and carries out approved ones ([#708](https://github.com/Automattic/agents-api/pull/708), merged, not released yet). By default the person who asked and the site's admins can decide. WordPress Studio's side isn't started.

### How the limits are enforced

The runtime enforces this on every turn. A runtime that can't tell speakers apart must answer only its owner, as the WordPress Studio bot does.

People's own accounts on other services stay personal. A bot may use a person's connected account only on that person's own turn.

### Sites and accounts that aren't WordPress

An organization's home is always WordPress, but its public site may not be, and it may have accounts such as Instagram. Those can't check a bot's permissions themselves, so the home does it _(planned)_:

1. Someone who manages the site or account connects it to the organization, for example through its API or its code repository.
2. The home decides which bots and people can use that connection. An admin can see it and remove it.

This connection belongs to the organization, unlike a person's own account. Tying a channel to a site doesn't create one: it only tells the bots which site is meant.

## Surfaces

- **WordPress Studio** is the main place to create bots, manage members and talk in channels. It talks to the site over A2A and the site's abilities, and doesn't depend on another chat app.
- **WordPress Studio mobile** uses the same protocol _(in review)_.
- **WP Admin** can show the same channels, since it reads the same data _(planned)_.
- **Discord, Slack and others** connect through bridges. Their threads are saved on the site, so bots can search them.

**Conversations are not mirrored between surfaces.** A thread started in Discord continues in Discord, and a thread started in WordPress Studio continues there. What crosses over is knowledge: the same bot, with the same memory, can search both.

A bot is told which surface it is replying in, so it can adapt how it writes.

## In WordPress Studio

- **Sidebar:** the organization at the top, then its sites, bots and people. A site is a channel like any other, with its threads under it, and other channels join the list when they're introduced. A local site and its live version keep separate entries, as they do today.
- **Organization switcher** _(planned)_: appears only for someone who belongs to two or more.
- **Conversation header:** its members, people and bots, each bot with its policy and whether it is online.
- **Composer:** `@` mentions a bot for that message. A chat works like a group chat: people and bots are in it, and each bot's policy decides whether it answers. There is no menu for choosing a bot or a model.
- **Messages:** an author's name and avatar whenever a chat has more than one bot or person.
- **Bots screen** _(planned)_: the organization's bots, with their job, owner, runtime, access and policies, and the **Add bot** action.

Local chats use the same model of members, authors and policies _(in review)_, so a local chat and a site chat behave alike. WordPress Studio stays in sync by asking the site what changed since its last check. Live updates come later _(planned)_.

## Who owns what

| Layer                | Owns                                                                                                                          |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **Agents API**       | Bot registration, channels, members, policies, transcripts, access, search, the A2A server                                    |
| **Data Machine**     | The bots themselves: creating and installing them, instructions, memory, tools, models, automations, and running turns in PHP |
| **Intelligence**     | Shared knowledge: the organization's documents, and searching them                                                            |
| **WP Coding Agents** | Runtimes: queueing turns, runtimes that collect them, calls to remote bots, bridges                                           |
| **WordPress Studio** | The interface, and the runtime for its own bot                                                                                |
| **WordPress.com**    | Hosting: running a site's bot in the cloud                                                                                    |

**Talking to bots needs only Agents API** and the runtime contract. That covers chats, channels, members and mentions, whatever supplies the bots. Agents API also stores who may use which bot ([#709](https://github.com/Automattic/agents-api/pull/709), merged, not released yet), unless another plugin such as Data Machine does. A site's admins can grant and remove that access ([#712](https://github.com/Automattic/agents-api/pull/712), merged, not released yet).

**Creating and managing bots needs something that supplies them,** and today that is Data Machine.

### What Data Machine adds

[Data Machine](https://github.com/Extra-Chill/data-machine) is an open source plugin from Extra Chill, where it runs the bots in [the example above](#an-example-extra-chill). Agents API began inside it and was split out so that any plugin can build on it.

Agents API defines what a bot is and how conversations work, and leaves the rest to other plugins. Data Machine fills that in:

- **Creating and installing bots,** including the portable bot packages that blueprints will use.
- **Instructions and memory,** kept as Markdown files that people and bots can both edit.
- **Tools and models:** which tools each bot can use, and which model it runs on.
- **Automations:** schedules, multi-step jobs, retries and history.
- **Running turns in PHP,** for bots that work on the site itself.

It also has its own storage for approvals and for who may use which bot. Both now come with Agents API, so Data Machine's versions will be removed _(planned)_.

An organization's home has Data Machine installed, including WordPress Studio's hidden one ([#7030](https://github.com/Automattic/studio/pull/7030)). A site that people only chat on doesn't need it if its bots come from somewhere else.

**It's a real dependency.** Without it, a home would have channels and members, but no built-in way to create a bot, give it memory or schedule its work. Another plugin could take its place by registering its bots with Agents API. The parts of WordPress Studio that create and manage bots call Data Machine directly today, so those would need to change too.

## Status

As of December 22, 2026.

| Piece                                                       | State                                                                                                                                                                           |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Channels, threads, visibility, sync                         | Released in Agents API 0.44–0.45                                                                                                                                                |
| Members, response policies, mentions, attribution           | Released in Agents API                                                                                                                                                          |
| A2A 1.0 server                                              | Released in Agents API 0.46                                                                                                                                                     |
| Runtimes that register themselves and collect turns         | Released in WP Coding Agents 5.2                                                                                                                                                |
| Switching between a site's bots in a chat                   | Merged in WordPress Studio [#6971](https://github.com/Automattic/studio/pull/6971); mentions replace it                                                                         |
| Members and mentions in site chats                          | WordPress Studio [#6929](https://github.com/Automattic/studio/pull/6929), draft                                                                                                 |
| Mentioning a live site's bots, with their names and avatars | WordPress Studio [#7021](https://github.com/Automattic/studio/pull/7021), draft proof of concept                                                                                |
| Chatting with a local site's own bots                       | Merged in WordPress Studio [#7022](https://github.com/Automattic/studio/pull/7022); mentions in [#7017](https://github.com/Automattic/studio/pull/7017), draft proof of concept |
| Several people and bots in local chats                      | WordPress Studio [#6982](https://github.com/Automattic/studio/pull/6982), draft                                                                                                 |
| The WordPress Studio bot on WordPress.com sites             | WordPress Studio [#6984](https://github.com/Automattic/studio/pull/6984), paused draft                                                                                          |
| A2A 1.0 client                                              | Merged in WordPress Studio [#7000](https://github.com/Automattic/studio/pull/7000)                                                                                              |
| Mobile app                                                  | WordPress Studio [#6731](https://github.com/Automattic/studio/pull/6731), draft spike                                                                                           |
| Automations                                                 | Triggers and dispatch released in Data Machine and Agents API; rules and interface not started                                                                                  |
| Invites by email, and by a link anyone can use              | Released in Agents API 0.53; WordPress Studio side not started                                                                                                                  |
| Channels tied to a site, channels without a bot             | Released in Agents API 0.52; WordPress Studio side not started                                                                                                                  |
| Organization switcher                                       | Not started                                                                                                                                                                     |
| Shared knowledge                                            | Released in Intelligence; gaps are listed under [Shared knowledge](#shared-knowledge); WordPress Studio side not started                                                        |
| Studio's own site                                           | Not started                                                                                                                                                                     |
| Approvals, and who may use which bot                        | Merged in Agents API, not released yet; WordPress Studio side not started                                                                                                       |
| Channels in the sidebar, Bots screen, Add bot, team channel | Not started                                                                                                                                                                     |

## Order of work

This document describes one system, built as two projects that can move separately.

### Bots in WordPress Studio

Bots come first, and channels and teammates follow, so nobody opens WordPress Studio one day to find a full team chat app.

1. **A group chat on the computer.** Studio's own site, with WordPress Studio's agent and one more bot in the same chat. Members and policies decide who answers, each bot uses its own model, and either can work on any local site.
2. **Everyday use.** Add bot, the Bots screen, shared knowledge, approvals and automations.
3. **Live sites and the team.** Channels beyond sites in the sidebar, and the organization switcher. Join a live site's conversations from WordPress Studio, move a bot from the computer to a server, invite teammates in one step, and use the mobile app ([#6731](https://github.com/Automattic/studio/pull/6731), draft) with notifications ([agents-api#643](https://github.com/Automattic/agents-api/issues/643)).
4. **The WordPress Studio bot in a live site's conversations.** The site keeps the conversation and hands the turn to the app on its owner's computer.

[External bots](#external-bots) come after all of this.

### Bots on a server

Running bots on WordPress.com is a separate project with its own plan, and neither project waits for the other. They meet in step 3, which works because both use the same bot files and the same Agents API contracts. Whatever is missing is added there, not in either product.

One change is needed on WordPress.com before step 3: its site agent endpoint doesn't pass mentions on to the site yet, so the same bot answers every message. It matters once a site has a second bot.

## Rollout in WordPress Studio

**New bot interface ships behind one feature flag, off by default.** It covers everything this document adds to the app: members and mentions, several people and bots in a chat, channels in the sidebar, the Bots screen, **Add bot**, invites and automations. One flag, because the parts only make sense together.

- With the flag off, WordPress Studio looks and behaves as it does today. Each pull request that adds bot interface checks this.
- The flag hides interface. It is not a permission: the site still decides who can see a channel or talk to a bot.
- Chatting with a site's own bot was released in WordPress Studio 2.7.0 and appears only on sites that have one. It stays outside the flag.
- The flag is `STUDIO_MULTIPLAYER=1`, for the desktop app, the browser app and the CLI. It's merged ([#7028](https://github.com/Automattic/studio/pull/7028)), so each piece can reach trunk as soon as it's ready.
- The flag is removed when the feature is released to everyone.

## External bots

Everything above works without this section. An external bot is one that somebody built or runs with another product, and connects to an organization. External bots come after the rest of the [order of work](#order-of-work).

There are two kinds:

| Kind                       | Examples           | Connects over                                            | Answers                                      |
| -------------------------- | ------------------ | -------------------------------------------------------- | -------------------------------------------- |
| **Hosted elsewhere**       | Hermes, OpenClaw   | [A2A](https://a2a-protocol.org/), at its web address     | Whoever the home allows                      |
| **On a person's computer** | Claude Code, Codex | [Agent Client Protocol](https://agentclientprotocol.com) | Its owner, while WordPress Studio is running |

Both follow the same rules as any other bot. An external bot becomes a member of the home, can be added to any of its channels, and answers according to its response policy. It keeps its own runtime, memory and model. The home's permissions decide what it can reach.

### Hosted elsewhere

The plumbing is supported, and WordPress Studio has no interface for adding one for now ([#6990](https://github.com/Automattic/studio/issues/6990)). They can join through site configuration.

- WP Coding Agents can register a remote A2A bot as a member. Real Hermes and OpenClaw agents have shared a conversation with a local bot on a test site, with mentions, names on replies and follow-ups working. They ran on a stand-in model.
- Hermes and OpenClaw both include an A2A 1.0 server, which is off by default.
- OpenClaw's doesn't stream replies. WordPress Studio supports agents that don't since [#7033](https://github.com/Automattic/studio/pull/7033), which isn't released yet.

### On a person's computer

Someone who already uses Claude Code or Codex can bring it into a conversation and mention it _(planned)_. WordPress Studio connects to it ([#7003](https://github.com/Automattic/studio/issues/7003)). It follows the same rules as [the WordPress Studio bot](#the-wordpress-studio-bot).

## Out of scope

- **Mirroring conversations between WordPress Studio and Discord or Slack.**
- **A bot with several homes.** A bot can work on many sites, but it belongs to one organization, which keeps its memory and permissions.
- **A marketplace of bots.**
- **How bots are hosted.** Running them on a server is its own project; see [Order of work](#order-of-work).

## Decisions

Settled on December 22, 2026. Changing one takes a reason, recorded here.

1. **A bot belongs to an organization, and an organization lives in one WordPress.** There is no separate kind of bot for sites and no global level above organizations. With one site, that site is the home. A separate home is added only when it's needed, for example for several sites, or to keep the bots off the public site.
2. **Channels belong to the organization and can be about a site.** The hierarchy is organization → channel → thread.
3. **No bot replaces another.** WordPress Studio's agent is there by default and stays when others are added. Each bot does its own job, which can include building and design, and answers according to its response policy. One can become the main bot in practice through its policies, but there is no such setting.
4. **Local sites don't each get a bot.** WordPress Studio's agent works on all of them, and more bots are added when there is a job for them.
5. **Only admins create bots.** A bot can hold tools and spend money. Anyone allowed to can bring their own bot, which answers only them.
6. **The organization pays for its bots,** even when they work on someone else's site. A person pays for the bot they bring.
7. **The default policy is `always` in a one-to-one chat and in a channel or chat started with that bot,** and `mention` everywhere else. WordPress Studio's agent follows the same rule.
8. **A message to an offline bot waits 24 hours.** Then the conversation says it wasn't answered.
9. **Studio's own site starts on the computer.** Hosting is offered when someone invites a teammate, or wants the same bots on their phone and in the browser.
10. **An admin of a site grants a bot access to it,** sees it listed there, and can remove it. The bot's own permissions and those of the person asking both still apply.
11. **A bot that runs on a person's computer answers only that person,** because it can reach their files. Bots that answer several people run on a server. WordPress Studio's agent can join the same channels as other bots, under this rule.
12. **An organization's sites don't have to be WordPress.** Someone who manages the site or account connects it to the organization, and the home decides which bots and people can use that connection.
13. **Who answers, and on which model, is set in WordPress.** Response policies decide who answers, and each bot's settings decide its model. The message box has no menu for either. A mention brings a bot in.
14. **Intelligence provides shared knowledge.** It stays its own plugin, installed when a home is set up.
15. **People can be invited by a link that anyone can use, or by email.** A link gives only "can chat".
16. **Start with the basics and iterate.** Extra screens, such as one list of everything waiting for approval, wait until people are using the basics.
17. **Being in an organization means having been added to it.** An account on the home isn't enough, so a public site's subscribers and customers never see its channels.
18. **The sidebar is a simple list:** the organization, its sites, its bots and its people, with other channels added later.
19. **External bots come last.** The plumbing supports them, and WordPress Studio has no screen for adding one for now. See [External bots](#external-bots).

## Open decisions

None right now.
