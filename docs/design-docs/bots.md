# Bots

## About this doc

This document defines bots in WordPress Studio: what a bot is, how it is created, how it connects, and how people and bots talk together on a WordPress site. It is the reference for work on bots, channels and multiplayer chat across WordPress Studio, Agents API and the runtimes that run bots.

It describes how the system works, not the exact APIs. Anything marked _(planned)_ isn't built, and _(in review)_ means an open pull request, often a draft. Those marks are what's left to ship, and [Order of work](#order-of-work) lists them in order. [Decisions](#decisions) lists what is settled.

## The idea

**WordPress Studio becomes the place where people and bots run a business together.** It starts with the business's sites, and later covers its social media and other accounts _(planned)_. Bots do real work there, and the conversation is where people ask for it, see it and steer it. The business owns its bots, what they know and who may use them, whichever AI model or app it uses.

**Every bot lives in one WordPress: its organization's home, or the site it belongs to.** The bot's name, instructions, memory, permissions and conversations are kept there. The model it uses, the machine it runs on and the app people talk to it from can all change without losing any of that.

Three rules describe the whole model:

1. **An organization lives in one WordPress, its home.** It has people, bots, channels, knowledge and sites.
2. **Bots and channels belong to the organization or to one of its sites.** The organization's bots can work on all its sites. A site's own bots, channels and knowledge stay with that site, and show wherever the site does.
3. **Each site decides who can do what on it.** Belonging to the organization doesn't give a person or a bot access to a site. For a site that isn't WordPress, the home decides; see [Sites and accounts that aren't WordPress](#sites-and-accounts-that-arent-wordpress).

**Everyone has a personal organization, and a shared one is made on purpose.** Someone decides that a business or a team is an organization, and which WordPress is its home. A business with one site usually picks that site. Having a bot, channels or knowledge doesn't make a live site an organization. The home records the organization's name and sites, and people create, change and delete one from the menu at the top of WordPress Studio's sidebar. The home is a live site with bots. Deleting an organization keeps its sites, bots and conversations.

**A site can be in several organizations.** It's the same site in each, with its own bots, channels, knowledge and permissions:

- Anyone who is a member of a site can add it to their personal organization and talk to its bots from there, with the access they already have on that site. Adding a site gives nobody new access.
- A personal organization is private. A site's other members can't see who added it to theirs.

For example, the owner of a shop also has a blog and a photography site. All three are in the owner's personal organization, which only the owner sees. The shop's organization has the shop, which is its home, and the photography site. The shop's team sees those two, and never the blog.

The same system fits other arrangements:

| Who                                           | Their organization                          | Its home                                                  |
| --------------------------------------------- | ------------------------------------------- | --------------------------------------------------------- |
| Someone working alone in WordPress Studio     | Their personal one, with any of their sites | Studio's own site, on their computer, once they add a bot |
| A business with one site                      | The business                                | That site                                                 |
| A publication with several sites              | The publication, with all of them           | Its existing WordPress network                            |
| An agency                                     | The agency, working on its clients' sites   | A private hosted WordPress                                |
| An agency's client with its own bots and team | The client, separate from the agency        | The client's site                                         |

**Clients stay separate.** A client that needs its own memory and team is its own organization, and it can give the agency's bots access to its site.

**What an organization has doesn't have to be a site.** A sports club may have one site and an Instagram account. The site is the home for both, and later WordPress Studio can be where the club manages the two together _(planned)_.

People and bots share channels, and a person mentions a bot to bring it in. WordPress Studio is where people create bots, talk to them and manage them.

**WordPress Studio is the first place to use these bots, not the only one.** It's the most complete one: people create and manage bots there, and work with them beside their sites. People who already work in an AI app such as ChatGPT or Claude can reach the same bots from there _(planned)_. See [Surfaces](#surfaces).

**Here is what running a business together looks like** _(planned)_**.** A bakery changes its opening hours for the holidays:

1. Sam, who works there, asks the bakery's bot to put the holiday hours on the site.
2. Sam can't edit the site himself, so the bot says so and changes nothing.
3. The owner sees it in the same conversation and tells the bot to go ahead. The bot shows the change, the owner confirms it, and the page is updated.
4. The conversation keeps who asked, who said yes and what changed. Anyone in it can pick up from there, and so can the bot.

**It works for one person too.** Someone working alone has the same app with just their bots in it. Channels and teammates come in when there is someone to work with.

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
- **Organization**: the people, bots, channels, knowledge, and sites and accounts that share one home. A person has a personal one and can belong to several others. A site can be in several too.
- **Home**: the WordPress an organization lives in. It can be the business's own site, a private WordPress, or Studio's own site. Where this document says the site stores a conversation or decides who answers, it means the home.
- **Studio's own site**: a WordPress that WordPress Studio runs out of sight on a person's computer. It's the home of their own organization, created when they add their first bot that doesn't belong to a live site or a shared organization.
- **Runtime**: what runs a bot's turn: WordPress Studio on a laptop, WordPress.com, a coding agent on a server, a remote service, or the site itself. The bots people use in WordPress Studio run on [Pi](#connecting-bots) by default.
- **Space**: a top-level group of channels.
- **Sites and accounts**: what an organization manages, such as a WordPress site, an Instagram account or a GitHub repository. Each can have its own channels, and a site can be in several organizations.
- **Channel**: a named place in an organization with members, such as `#General`. It has a main conversation and threads. It can be about any of the organization's sites and accounts, or none.
- **Thread**: a named conversation about one thing, inside a channel. The site stores its transcript.
- **Member**: a person or a bot that belongs to an organization, a channel or a thread.
- **Response policy**: when a bot answers in a given place.
- **Surface**: where someone is talking from: WordPress Studio, an AI app such as ChatGPT or Claude, WP Admin, mobile, Discord, Slack.

## Principles

1. **The home is the source of truth.** Bots, members and transcripts are stored in the organization's WordPress. Apps show them and may cache them.
2. **Identity is separate from runtime.** Moving a bot from one runtime or model to another keeps its name, memory and history.
3. **The site decides who answers.** A client sends a message and its mentions. It never picks the responder, so a conversation behaves the same from every app.
4. **Every message has an author.** Bots read the transcript with authors attached, and each reply is credited to the bot that wrote it.
5. **A bot never gains access from the conversation it is in.** What a turn may do is limited by both the bot's own permissions and those of the person who asked. The limit is enforced outside the model.
6. **Open protocols under the hood.** Clients and remote bots connect over [A2A](https://a2a-protocol.org/), so one client works with bots on WordPress.com and on self-hosted sites. It's plumbing: the interface never mentions it.
7. **One bot is the simple case.** Someone with one bot sees an ordinary chat. Channels, members and policies appear when there is a reason for them.
8. **WordPress Studio uses the WordPress plugins.** Agents API provides conversations, Data Machine provides the bots, and Intelligence provides shared knowledge. Each is its own plugin. When one is missing something Studio needs, it's added there. Studio carries no copies or workarounds.

### Defaults, not rules

People should be able to run their work in WordPress Studio the way that suits them. It has opinions about what works best, and ships them as defaults that anyone who manages the place can change:

- **What Agents API can do, WordPress Studio can do.** If a choice exists there, the app has a way to make it _(planned)_. It doesn't decide for people that they won't need it.
- **Nothing to set up first.** The defaults work untouched, and settings stay out of sight until someone selects the thing they belong to.
- **Common setups have a name, with the details underneath.** Most people pick "When mentioned". Someone who wants more can set each part, and a mix that matches no name shows as **Custom**.
- **The closest setting wins.** An organization sets how its channels work, a channel can differ, and a thread can differ from its channel.
- **Asking works too.** "Only answer when we mention you in here" changes the setting for that channel, if the person asking may change it. This works on live sites. In local chats it is _(planned)_.

What people may see and do isn't a default. Sites decide that, and no setting in a chat goes around it.

## What a bot is made of

| Part         | What it holds                             | Where it lives               |
| ------------ | ----------------------------------------- | ---------------------------- |
| Identity     | Slug, name, description, avatar           | Home                         |
| Owner        | The person responsible for it             | Home                         |
| Instructions | Its role and how it works                 | Home                         |
| Memory       | What it has learned                       | Home                         |
| Tools        | What it may use                           | Home, offered by its runtime |
| Access       | Who can talk to it, and at what level     | Home                         |
| Runtime      | Where its turns run, and on which model   | Set in the home              |
| Knowledge    | Pages it shares with the other bots there | Home                         |
| Policies     | When it answers, per channel or thread    | Home                         |

**Each bot has its own model,** set in WordPress with its other settings. A bot without one uses its home's default. WordPress Studio's agent works the same way, and the message box has no model switcher in any chat. Until Studio's own site exists, the agent runs on WordPress Studio's usual model.

Agents API defines these parts. For bots created in WordPress, [Data Machine](#what-data-machine-adds) stores and manages most of them: instructions, memory, tools and models.

Only identity is required. A bot that runs elsewhere can keep its instructions, memory and tools there.

### What a bot is told

A bot's prompt has two parts. WordPress Studio builds it this way for the bots people add, and for its own agent too:

- **Shared by every bot:** where the sites are, how to use its tools safely, the person's own standing instructions, and what the bots know about the person. The person edits both in **Settings → Bots → Instructions**, and a bot adds what it learns about the person there, so every bot knows it. This part is short, and it says nothing about who the bot is or what its job is.
- **The bot's own:** its name, instructions, memory and skills.

**No bot inherits another's instructions.** A bookkeeping bot is never told how to design a homepage. Skills carry guidance for a kind of work, such as building a site, and a bot loads one when its job calls for it.

**Skills are chosen for each bot, one by one,** on its **Edit** screen in **Settings → Bots**. A new bot has none:

- **A bot can have skills of its own.** They belong to it like its memory does, and no other bot sees them.
- **Shared skills are picked per bot.** These are the ones people save for a site or for all sites. A bot has only those picked for it, and a new shared skill reaches no bot until someone picks it. WordPress Studio's agent has all of them until some are picked for it.
- **WordPress Studio's built-in skills are optional too.** Its own agent always has them, and another bot has only those picked for it.

**WordPress rules are checks, not instructions.** WordPress Studio checks what a bot changed and puts the result in front of the bot. When a bot writes blocks to a file or a post, they are checked as part of the same step. Checking what else a change did to the site, and whether its pages still render, is _(planned)_. Every bot that works on a site gets the same checks, so none of them needs a long prompt about WordPress.

**A bot has tools for its own home.** It can update its own memory, use shared knowledge, and set up its automations. These are tools it calls directly, with the same limits as everything else it does, not commands listed in its instructions. It changes only its own files.

**A new bot starts without WordPress Studio's own tools.** Other tools go to every bot only if each would otherwise need its own copy. On a person's computer these are files, commands, WP-CLI, what the site's plugins can do, screenshots and images. Managing sites, previews, syncing, domains and page design belong to WordPress Studio's agent. People can pick any of them for another bot, and a bot without them mentions WordPress Studio's agent when it needs one. This gives each bot a clear job. It isn't a security boundary, as a bot that can run commands can also run the Studio CLI.

## Creating bots

A bot reaches a site in one of three ways:

| Way                | Who does it                        | Example                           |
| ------------------ | ---------------------------------- | --------------------------------- |
| **Create one**     | An admin gives it a name and a job | Events Reviewer                   |
| **Install one**    | A plugin or a portable bot package | Game Master comes with its plugin |
| **Bring your own** | A person adds the bot they run     | Their Claude Code _(planned)_     |

In WordPress Studio, **Add bot** asks for a name and what the bot should do. Everything else has a default that can be changed later, including which sites the bot is on: all of them, or only the ones chosen. In the chats of other sites it isn't offered and never answers. Choosing a site installs nothing on it: the bot stays one bot, with one memory, in its home. Installing a bot from the same place is _(planned)_.

**A bot can also live on a live site.** **Add bot** asks where the bot lives: on this computer, or on one of the person's live sites that already has bots. On a live site it takes a name and a job, and the bot is created in that site's own WordPress. Only the site's admins can add one. It runs on the server, so everyone the site allows can talk to it while the person's computer is off, and other bots can give it work right away. Its menu in **Settings → Bots** has **Edit**, for its name, job and skills. Choosing its model and picture there, deleting it, and turning on bots for a live site that has none, are _(planned)_.

Adding a bot changes nothing for the bots already there. It answers in the chats and channels started with it, and elsewhere when it's mentioned. See [Who answers](#who-answers).

**Start with one.** WordPress Studio's agent is there from the start, and it stays when other bots are added. Each new bot does its own job, and that job can include building and design. More bots are added one at a time, when there is a job for them. Nobody has to pick from a lineup to begin.

**A main bot is a habit, not a setting.** Extra Chill Bot is the main bot in practice, because its team set it to answer everywhere. Nothing in the system marks a bot as main, and several bots can answer every message in the same channel if people want that.

**Blueprints for bots** _(planned)_ are optional starting points for common jobs. A bot is defined in JSON and Markdown, so a blueprint is a bot package someone can add and then change by talking to it.

**Nobody gets a surprise bot.** A site never has a bot that nobody asked for, and a bot is never named after a person's login.

## Connecting bots

**The bots people use in WordPress Studio run on Pi by default,** the same runtime as WordPress Studio's agent, both on a person's computer and on WordPress.com. A bot then works the same way wherever it runs, and an improvement to the runtime reaches all of them. Bots that a coding agent or another service already runs keep their own runtime.

Every bot is registered on the site, whatever runs it. When it is the bot's turn, its runtime gets the turn in one of four ways:

1. **WordPress Studio or WordPress.com runs it.** Pi runs the turn with the bot's instructions and memory from the site. A local site's own bots run this way too, unless the site has a runtime for them.
2. **The runtime collects the turn.** The site queues the turn, and the runtime asks for its work over an outbound connection. This works behind a home router, so it is how WordPress Studio on a laptop connects, and how coding agents running next to a site do.
3. **The site calls the runtime.** The site sends the turn to an A2A address or an HTTP endpoint.
4. **The site runs it in PHP.** This is an option for background tasks, customer-facing bots and similar work.

The contract is the same for all four:

- The first turn in a conversation carries the transcript so far, with authors.
- The runtime is told who is speaking and where they are talking from.
- The reply is saved in the site's transcript, credited to the bot.
- The conversation has one ID everywhere, which is the site's.

### The WordPress Studio bot

**WordPress Studio's agent is a bot like any other.** It has the same parts as the rest, its site-building guidance and hosting recommendations are its own instructions, and it appears in the same list of bots. It uses this format even before Studio's own site exists, so nothing is converted when it joins. Two things set it apart: it's there from the start, and its base instructions come with the app, so they improve with each update. Its memory, and what the person changes about it, are kept like any other bot's.

**It doesn't join live sites' conversations.** A live site's own bot already works on the site directly, so people don't have to mention a second one to build. People can give that bot any of WordPress Studio's building skills _(planned)_, such as block checks, design guidance, images and audits. It has none of them until someone picks them.

### When a bot is offline

The message is saved and the turn waits in the queue. The conversation shows that the bot is offline and the reply is pending, and other bots carry on. Waiting turns expire after 24 hours, so a laptop opened after a week doesn't answer old questions.

## Studio's own site

Everybody can have an organization of their own in WordPress Studio. Its home is a WordPress that Studio runs out of sight on their computer. It holds WordPress Studio's agent, the bots they create, and their chats with them.

**It's created with the first bot or channel that needs it**: a bot they add themselves that doesn't belong to a live site or a shared organization, or their organization's first channel. WordPress Studio's agent isn't tied to a site either, but it's built into Studio and runs without a WordPress of its own. Someone who only uses that agent has nothing extra set up or running, and their preferences and chats stay in Studio's own files. When Studio's own site is created, the agent joins it as a member, so it can share chats with the other bots.

- **Setup is part of adding the bot or channel.** It takes about a minute and shows its progress. If it fails, WordPress Studio's agent keeps working and the person can try again.
- **Earlier chats keep working.** They're threads in their site's `#General`. New chats use the hidden WordPress once it exists.

Once it exists:

- **There is no separate global level.** What would be global is the person's own organization. It works like any other, except that only they see it.
- **People never have to know it's there.** They see bots and chats, not another site to set up or look after.
- **Its bots can work on many sites.** Each works on the sites it has been given access to, and keeps one memory of its own.
- **A local site's own bots join in.** While that site runs, they can be mentioned in its chats alongside the others. Their instructions and memory stay on the site, and so does the chat. WordPress Studio runs their turns on Pi, so the site needs no AI provider of its own. A site bot with its own runtime keeps using it.
- **WordPress Studio's agent lives here.** It doesn't join another organization's channels, so the person's files and its memory stay on their computer. See [The WordPress Studio bot](#the-wordpress-studio-bot).
- **A shared organization needs a hosted home.** Teammates can't reach a WordPress on someone else's computer, so inviting the first one means moving the bots they'll share to the business's site or a private hosted WordPress. A person's own bots can stay.
- **WordPress Studio works without it.** If it doesn't start, sites and WordPress Studio's agent still work.
- **Its bots answer only that person.** They run on the person's computer and can reach their files. A bot answers other people once it runs on a server.
- **It's useful before anything is live.** Someone can create bots and work with them while building a site or a business, then move them to a server. A bot is defined in files, so it keeps its memory when it moves.

While it is only on one computer, its bots don't follow the person to their phone or the browser.

## Shared knowledge

Memory is what one bot has learned. **Knowledge** is what the whole organization knows: how the business works, its clients, its style, its decisions. Every bot there reads the same pages, so nobody explains the business to each bot in turn.

**A site can have knowledge of its own.** It's opened from that site's menu, in every organization the site is in. **Knowledge** at the top of the sidebar is the organization's.

- It's kept in the home WordPress, as pages people can read and edit.
- Pages form a tree: a page can have others inside it, such as **Clients**, then **Acme**, then **Pricing**. People and bots see the same tree, and a bot puts a new page where it belongs.
- It's private unless the organization makes it public, and access is checked on every read.
- Bots can add to it. Every change records the person and the bot that made it.
- A bot sees only the pages the person asking may see.
- A page can be limited to certain people, such as one that holds client records.
- A file such as a PDF can be added, and becomes a page people and bots can search. The organization's AI model reads the PDF. The original file can usually be opened by anyone who has its link, even when the knowledge is private.
- Joining an organization lets a person read its knowledge _(planned)_.
- WordPress Studio has a **Knowledge** screen, opened from the sidebar, to read, edit, add and delete pages. In a person's own organization, it holds the knowledge that bots on their computer share. In a shared one, it holds the home's. A live site's pages can only be read there. Editing them, a page's history, limiting who can read a page and adding PDFs join it later _(planned)_.

[Intelligence](https://github.com/Automattic/intelligence) provides it. It's a WordPress plugin that keeps the pages as a wiki in the home, stored as WordPress posts, and gives every bot the same search and read tools. It can also search outside sources that the organization connects. It is its own plugin, installed when a home is set up, so it works on sites that don't use WordPress Studio.

## Channels and threads

**A channel is on a site or an account, or belongs to the whole organization. Either way, it has threads.** A site's channels are for work on that site, and are listed inside it. An account, such as an Instagram account, has channels the same way _(planned)_. The organization's own channels aren't tied to either: `#marketing` might cover the shop and its Instagram account, and `#General` nothing in particular. Bots follow the same pattern: the organization's bots can join any of its channels, and a site's own bots join that site's.

**Every conversation in WordPress Studio belongs to a channel**. People start in a channel, not with a chat that belongs nowhere:

- **Everyone starts with `#General`.** Each local site has one, and so does the organization on a person's computer. WordPress Studio's agent answers there, so it needs no bot and no hidden WordPress. A live site without channels of its own gets one too, which only that person sees.
- **Chats from before are threads there.** Each is in its site's `#General`. Those without a site, or whose site is gone, are in the organization's. Nothing is converted, so turning Multiplayer mode off brings the old view back.
- **There's no New chat button and no Recent list.** The shortcut for a new chat starts a thread in the open channel.
- **Private chats on a live site stay private.** On a live site with its own channels they're listed inside it as **Earlier chats**. Joining a channel never shares them.

WordPress Studio lists the organization's own channels above its sites. **New channel** in the organization's menu adds one.

A channel can be linked to one WordPress site. It's chosen when the channel is created or in its settings. Linking it to several, or to other accounts, comes later _(planned)_. A link does two things:

- Bots in it know which site is meant, so "fix the header" needs no explanation.
- The channel's header shows the site, and opens it.

It gives nobody access to the site. The site still decides what each person and bot may do there.

**A WordPress network connects once by default.** That suits one team running several sites: it has one set of channels, kept on its main site. When its sites belong to different people, such as a university's departments or an agency's clients, each site can be connected by itself instead, with its own channels, bots and members. WordPress Studio asks which when it finds a network over SSH, and a site connected by itself has its own row in the sidebar. The sites of a network are kept apart until a network administrator says they belong together. Then a bot can work on any of them from any channel, and what it asks to confirm names the site. A linked site only tells the bot which one is probably meant.

A channel's purpose comes from its site or topic, not from the bots in it. Bots come and go, one bot can be in many channels, and a channel doesn't need a bot at all.

- A space contains channels, and a channel contains threads. This is the structure people know from Slack and Discord.
- Creating a channel takes a name and, optionally, a site and the bot that answers in it. By default, anyone who can edit posts on the site can create one.
- A channel is visible to its **members** (the default) or to everyone in the organization.
- **Everyone in the organization** means the people who were added to it, by an invite or by an admin. Having an account on the home isn't enough, because a public site's subscribers and customers have one too. People who can edit posts count as added.
- Whoever creates a channel manages its members.
- Organizations, channels and threads can all have members:
  - An **organization's** members can be added to its channels. They see the channels that are open to everyone, not the members-only ones.
  - A **channel's** members see every thread in it.
  - A **thread** has its channel's members, and can have its own. Someone added only to a thread, such as a client or a freelancer, sees that thread and nothing else in the channel. WordPress Studio shows both in the thread's member list, and people and bots are added to the thread there. Someone added only to a thread sees it in their sidebar.

On a live site, a private one-to-one chat with a bot is a conversation without a channel.

**Direct messages** _(planned)_ are private conversations between two members of the organization: two people, or a person and a bot ([agents-api#760](https://github.com/Automattic/agents-api/pull/760), [#7255](https://github.com/Automattic/studio/issues/7255)). Agents API has them; WordPress Studio gets them after channels and teams work well.

- There is one for each pair, whoever opens it first, and each person sees the other's name on it.
- Only those two can read it, and nobody can be added. Bringing in someone else takes a channel. The site's admins get no special access to it in the app.
- A bot answers every message there, in the conversation itself instead of a thread.

### Threads work like Discord's

A site's channels work this way. WordPress Studio's sidebar lists each channel with its active threads, and selecting a channel opens its main conversation. A channel's **Threads** list has all of them, and people join or leave a thread from its header. **Reply in thread** on a message opens one, and a message has at most one. **New channel** in a site's menu makes one, and a channel's menu changes its name, who can see it and where bots answer, for people the site allows. They can also delete it there, with its threads and messages:

- **A channel has a main conversation** where people talk to each other, and threads for work on one thing.
- **A bot answers right in the conversation by default.** Someone who asks in a channel sees the answer in the same place, without having to know about threads. People start a thread when they want one.
- **Each channel can choose otherwise:** a new thread for every answer, which keeps a busy channel readable and lets several jobs run at once, or answers only in threads people start.
- **Anyone who can post can start a thread,** from a message or on its own. The message shows its thread below it, joined by a line, with who is in it, how many replies it has and the latest one. The thread starts with the message it came from.
- **A thread is a full conversation** with a name, its own page and its own row under the channel in the sidebar. It isn't a side column of replies to a message.
- **A channel is unread when someone posts in its main conversation,** and people can leave a channel or thread they were added to.
- **The sidebar shows the threads a person has joined that are still active.** A quiet thread leaves the sidebar after a while, and stays in the channel's list of threads. A new message brings it back.

A site's channel already behaves this way for one person: each new chat is a thread with the bot. So today's chats become threads with nothing to move.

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
- In a live site's conversation, bots mentioned in one message start together. Everywhere else, several bots answer one after another, and each sees the replies before it.
- In a live site's conversation, everyone sees which bots are working and which ones are next.
- By default a bot's reply wakes another bot only by mentioning it, and the chain has a limit, so bots can't loop.
- In a live site's conversation, a bot can split a job between other bots. It hears back once, when they have all finished, and can sum up the results.
- On a live site, a bot can also send a message to another channel or thread, or start a thread, and mention the bots that should work there. It hears back where it was asked, so one bot can hand out jobs to the others and run a project across several channels and threads. It can only post where both it and the person asking may post, and the chain limit covers all the conversations together. A line under its reply says where it sent a message, and the message itself says where it was sent from. Both are links, and only people who can open the other conversation see them. Bots in chats on a person's computer can't do this yet _(planned)_.
- Mentioning a bot that isn't a member adds it with the `mention` policy, if the person has access to that bot.
- A bot has one turn at a time in each conversation. Messages sent to it while it works are answered together in its next turn.

**A bot can also judge for itself.** Instead of answering every message, its model reads the conversation and decides whether to reply. A team can write what each bot should answer, such as "only questions about events". This applies once another person or bot is in the chat. A mention always gets an answer, and so does someone alone with the bot. If every bot declines, nobody answers.

**In WordPress Studio,** each bot, WordPress Studio's agent included, has one of three settings: **When mentioned**, **When it fits a rule** or **Every message**. The rule is the team's own words for what the bot should answer. In a chat on a person's computer, WordPress Studio's agent answers when no other bot does, and the chat says so. A chat's member list shows when each bot answers there. In a live site's chat, someone the site allows can change it; on a person's own computer, they always can.

Other settings on the site include answering only certain people. WordPress Studio leaves those as advanced settings.

## Automations

A bot also takes turns that nobody typed. An **automation** has three parts:

1. **A trigger:** a schedule, or an event such as an order, a form or a webhook _(events are planned)_.
2. **Optional steps:** work that needs no bot, such as fetching data. Many automations end here and never use a bot.
3. **A dispatch:** a message to a bot. The bot answers it like any other message.

**The reply comes back where the person asked.** An automation set up in a chat or thread posts there every time it runs, so the request, the results and any follow-up stay together. One set up for a channel, outside any thread, opens a new thread for each run.

After the dispatch it's an ordinary conversation. People can read it, reply and redirect the bot, and the bot can schedule its own follow-up in the same thread.

**Rules**

- **Named author.** The message shows the automation as its author, never a person who didn't write it.
- **Permissions.** An automation has an owner. Its turns get the narrower of the bot's permissions and the owner's. If the owner leaves the site, the automation pauses at its next run, and whoever resumes it becomes its owner. WordPress Studio shows why it paused.
- **Addressed.** A dispatch always names its bot, so the bot answers even under `mention`.
- **Visible.** Every automation is listed in **Settings → Bots → Automations**, with its bot, trigger, channel and last run. People can edit it, change its schedule, run it now, pause it, resume it or delete it there. The list covers this computer and the live sites that are connected.
- **Limited.** An automation that keeps failing pauses, and the conversation says why. On a live site, each run counts toward the site's usage _(planned)_.
- **Never silent.** When a run can't happen, for example because the site is out of AI credits, the conversation says so and how to fix it.
- **Inside the app, for now.** Automations and bots don't yet notify people who are away from WordPress Studio. Email and the mobile app come later _(planned)_.

**Creating one:** ask a bot in chat. It shows the schedule, the channel and the job, and a person confirms before it's switched on. It runs as the person who confirms it, so on a live site that has to be someone who can manage automations there and is in the conversation. A bot only ever proposes a new automation or a change to one. On a live site that can be any automation, not only a message to itself: read from a source, have AI work on it, and send the result somewhere, such as a new post. The request says what is read, where results go and whether anyone reviews them first. It can also run just once at a later time, such as a reminder, on a live site or this computer. Bots on a person's computer keep a few simple automation tools of their own, on top of Data Machine.

Data Machine runs the triggers and steps, and Agents API dispatches the message. A reply can go to a chat on the site or out through a bridge such as Discord, and into a site's own channels _(planned)_.

## Bringing in your team

Adding a person takes one step, and leaves them ready to talk to the bots. The site handles invites, and **Invite people** in a site's menu in WordPress Studio creates them. That works for sites connected over SSH; WordPress.com sites come next _(in review)_.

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

New accounts are subscribers by default. An invite can also open straight in the mobile app _(planned)_.

## Permissions

Two separate questions apply to every turn:

1. **Who can see and post in this channel?** Channel membership and visibility answer it.
2. **Who can talk to this bot?** WordPress answers it, normally with an access grant on the bot. Site admins can talk to every bot.

**Joining a channel doesn't let someone talk to its bot.** They can read the channel and post in it, even when they can't talk to any bot on the site, and they need access to the bot as well before it answers them. For every bot that would answer a message, including one that is mentioned, the site checks the access of the person who sent it. WordPress Studio says so when someone can't talk to a bot in the channel, and an admin adding a person can give them access in the same step.

What a turn may do is the narrower of the bot's permissions and the speaker's:

- An admin speaking to a coding bot can have it change the site.
- An editor speaking to the same bot, in the same thread, gets only what an editor may do.
- When a bot asks another bot for something, the person who started it still sets the limit.

### Confirming a change

**A bot can do for someone what that person can do themselves, and it checks with whoever asked.** On WordPress.com sites, people who aren't admins get this in channels and threads, not in private chats with a bot:

1. The bot shows the change it would make, in the conversation.
2. The person who asked confirms or declines it.
3. A confirmed change is made with that person's permission, exactly as shown. The conversation records who asked and who confirmed.

When someone asks for a change they can't make, the bot says so, and nothing waits for anyone. Someone in the conversation who can make it asks the bot themselves. Preparing a change for another person to approve may come later _(planned)_, if teams turn out to need it.

What asks is decided by the tool, not by the bot. On a live site that is page edits, automations and reminders, and anything another plugin offers to agents that it hasn't marked as only reading. A bot on a person's computer asks before a change through a local site's plugin too. The bot can't approve its own request, and a request can be given a time after which it expires.

The site's admins can decide too. Everyone in the conversation sees the request, and only someone who can decide gets the buttons. Agents API stores the requests, carries out approved ones, and adds each decision to the conversation as a message from the person who made it. The bot sees it on its next turn and on later ones, along with the other recent messages the site added.

WordPress Studio shows requests in the chat, on live and local sites.

**A person can let a bot go ahead.** On a live site, someone can have their own approval given automatically for what they ask one bot to do, from a request itself or in that bot's menu in **Settings → Bots**. It can be for everything, or for one kind of change. They're still asked about what other people, other bots or automations want, and about anything the site says always needs a person.

**Whoever manages a bot can set this for others,** for everyone or one person, and for every change or one kind of change. For example, Rich doesn't have to confirm, but refunding an order always asks. It's under **Confirming changes** in the bot's menu. The most specific setting counts, and a kind of change counts as more specific than a person. Someone who chose to be asked is always asked. None of this lets anyone make a change they couldn't make themselves.

**Confirming isn't a lock.** A bot that already has full access to a site, such as one with a shell, can still change it without asking. What limits a bot is its own access and the access of the person it answers.

**Being allowed to do something doesn't make it safe.** WordPress Studio's agent also asks "are you sure?" before a risky action the person is allowed to take. Every bot needs that check, wherever it runs _(planned)_. It never gives anyone a permission they don't have. A decision model that WordPress.com hosts judges whether an action is risky, instead of rules in the bot's instructions ([#6671](https://github.com/Automattic/studio/issues/6671)).

### How the limits are enforced

The runtime enforces this on every turn. A runtime that can't tell speakers apart must answer only its owner.

People's own accounts on other services stay personal. A bot may use a person's connected account only on that person's own turn.

### Changing a site's code

_(planned)_ Bots change posts, pages and settings on the site itself, with the usual [confirmation](#confirming-a-change). Code works the same way on every site: work on a copy, review it, apply it.

1. **A copy for each thread.** A thread gets its own copy of the code, a Git worktree where the bot runs, when it first changes some. Work in two threads doesn't overwrite each other.
2. **A review.** The person sees a preview and a summary of what changed.
3. **Applying it.** This is confirmed in the conversation like any other change. Finishing the code doesn't apply, merge or deploy anything.

**A site doesn't need a repository.** By default the copy comes from the live site's theme or plugin files, and applying writes the changed files to the site. People never see Git. Before that, the bot checks whether the site's files changed since the copy was made and brings those changes in. The old files are kept, so a change can be undone.

**A site can connect repositories**, for example one for each plugin. The copy then comes from the repository, the review is a pull request, and after the merge the site's own way of deploying ships it. Merging and deploying are each confirmed too.

The site keeps which repositories it has and how it deploys. WordPress Studio and Agents API don't know about any particular deployment tool.

### Sites and accounts that aren't WordPress

An organization's home is always WordPress, but its public site may not be, and it may have accounts such as Instagram. Those can't check a bot's permissions themselves, so the home does it _(planned)_:

1. Someone who manages the site or account connects it to the organization, for example through its API or its code repository.
2. The home decides which bots and people can use that connection. An admin can see it and remove it.

**Connecting is a button, not setup work.** The person signs in to the service, picks what the organization may use, such as one GitHub repository, and is done. Nobody creates an account for a bot or copies a key. On the service, changes show as made by the app, with the name of the bot and of the person who asked.

This connection belongs to the organization, unlike a person's own account. Linking a channel to a site doesn't create one: it only tells the bots which site is meant.

## Surfaces

- **WordPress Studio** comes first, and is the most complete: people create bots, manage members and talk in channels there. It talks to the site over A2A and the site's abilities, and doesn't depend on another chat app.
- **AI apps** such as ChatGPT and Claude connect to the home over [MCP](https://modelcontextprotocol.io/) _(planned)_. Someone signs in with their account on the home, and can then ask a bot for something and read the organization's knowledge without leaving that app. The same permissions apply as everywhere else. What they ask the bot, and its answer, are saved in the home. The rest of their chat stays in the AI app.
- **WordPress Studio mobile** uses the same protocol _(in review)_.
- **WP Admin** can show the same channels, since it reads the same data _(planned)_.
- **Discord, Slack and others** connect through bridges. Their threads are saved on the site, so bots can search them.

**Conversations are not mirrored between surfaces.** A thread started in Discord continues in Discord, and a thread started in WordPress Studio continues there. What crosses over is knowledge: the same bot, with the same memory, can search both.

A bot is told which surface it is replying in, so it can adapt how it writes.

## In WordPress Studio

- **Sidebar:** the organization at the top, then its own channels, then its sites. Each site has its chats and its channels inside it, and each channel has its threads. Sites look the same as without bots, with an icon for a live site and another for one on this computer. Someone with several organizations switches between them at the top. A live site that isn't an organization's home is listed with the person's other sites. Bots and people aren't listed in the sidebar. Bots are added and changed in the Bots screen. A one-to-one chat with a bot or a person gets its own row once it's started _(planned)_. **Knowledge** opens from the sidebar too.
- **Sites:** a screen with every site the organization manages, where people add a site and open it. It becomes **Sites and accounts** once the first kind of account can be connected, so the name never promises something that isn't there.
- **Organization switcher:** the menu under the organization's name, at the top of the sidebar. Shared organizations are listed there for someone who belongs to any. People also create and edit one there.
- **Conversation header:** the conversation's members, each bot with its policy. Whether each bot is online is _(planned)_.
- **Composer:** `@` mentions a bot for that message. A chat works like a group chat: people and bots are in it, and each bot's policy decides whether it answers. There is no menu for choosing a bot or a model.
- **Messages:** an author's name and avatar whenever a chat has more than one bot or person.
- **Mentions:** when someone mentions you on a live site, the channel or thread gets a badge and your computer shows a notification. Opening the conversation clears the badge.
- **Members:** each channel lists its people and bots together, and bots have a **Bot** label. The organization has the same list, with everyone in it, in the menu under its name. A filter shows only people or only bots. Someone who manages the channel adds and removes people and bots there, and selects a bot to choose which messages it answers. Local chats have the same list.
- **Bots screen:** **Settings → Bots** holds the bots, their automations, the skill library and the instructions for all bots. It lists the organization's bots, each with its job, its model, which messages it answers and which sites it's on, and the **Add bot** action. A bot can use any model from a provider the person has connected. The bots on each live site are listed too, with who can chat with each one. That site's admins add and remove people there, and manage the rest in WordPress. Each bot has a picture: WordPress Studio's agent has the app's icon, and people pick one for their own bots _(planned)_. Without one, a bot shows its initial. A bot's owner and runtime join it later _(planned)_.

Local chats use the same model of members, authors and policies, so a local chat and a site chat behave alike. WordPress Studio stays in sync by asking the site what changed since its last check. Live updates come later _(planned)_.

## Who owns what

| Layer                | Owns                                                                                                                                |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **Agents API**       | Bot registration, channels, members, policies, transcripts, access, search, the A2A server                                          |
| **Data Machine**     | The bots themselves: creating and installing them, instructions, memory, tools, models, automations, and running turns in PHP       |
| **Intelligence**     | Shared knowledge: the organization's pages, and searching them                                                                      |
| **WP Coding Agents** | Runtimes: queueing turns, runtimes that collect them, calls to remote bots, bridges. Setting up a site for its bot with one command |
| **WordPress Studio** | The interface, and the runtime for the bots on a person's computer, including its own                                               |
| **WordPress.com**    | Hosting: running a site's bot in the cloud                                                                                          |

**Talking to bots needs only Agents API** and the runtime contract. That covers chats, channels, members and mentions, whatever supplies the bots. It also covers approvals and who may use which bot, which a site's admins can grant and remove.

**Creating and managing bots needs something that supplies them.** That is Data Machine.

### What Data Machine adds

[Data Machine](https://github.com/Extra-Chill/data-machine) is an open source plugin from Extra Chill, where it runs the bots in [the example above](#an-example-extra-chill). Agents API began inside it and was split out so that any plugin can build on it.

Agents API defines what a bot is and how conversations work, and leaves the rest to other plugins. Data Machine fills that in:

- **Creating and installing bots,** including the portable bot packages that blueprints will use.
- **Instructions and memory,** kept as Markdown files that people and bots can both edit.
- **Tools and models:** which tools each bot can use, and which model it runs on.
- **Automations:** schedules, multi-step jobs, retries and history.
- **Running turns in PHP,** for background tasks, customer-facing bots and similar work.

An organization's home has Data Machine installed, including Studio's own site. A site that people only chat on doesn't need it if its bots come from somewhere else.

**It's a real dependency.** Without it, a home would have channels and members, but no built-in way to create a bot, give it memory or schedule its work. Another plugin could take its place by registering its bots with Agents API. The parts of WordPress Studio that create and manage bots call Data Machine directly, so those would need to change too.

## Order of work

This document describes one system, built as two projects that can move separately. When a piece ships, its mark in this document and its line here are removed.

### Bots in WordPress Studio

Bots come first, and channels and teammates follow. Each step is useful without the next one, and it gets to [the whole idea](#the-idea) gradually, so nobody opens WordPress Studio one day to find a different app.

**1. Everyday use.**

- [ ] Each bot's owner and runtime in the Bots screen, and installing a bot from it
- [ ] Checks in place of WordPress rules in the prompt, taken in pieces from [#5146](https://github.com/Automattic/studio/pull/5146): whether a site's pages still render after a change ([#6602](https://github.com/Automattic/studio/pull/6602), draft)
- [ ] The same "are you sure?" check for every bot, using the decision model WordPress.com hosts
- [ ] Editing a live site's pages in the **Knowledge** screen, then a page's history, limiting who can read a page, and adding PDFs
- [ ] Automations on live sites: starting them from events, and counting each run toward the site's usage

**2. Live sites and the team.**

- [ ] A place for invited people to talk to the bots right after they join
- [ ] Bots in chats on a person's computer that send messages to other channels and threads, and hear back, as they do on live sites
- [ ] **Invite people** for WordPress.com sites ([#7098](https://github.com/Automattic/studio/pull/7098), draft)
- [ ] The team channel, and invites from the conversation, which also let the person read the organization's knowledge
- [ ] Changing a bot's answering settings by asking it, in local chats
- [ ] Channels linked to several sites and accounts
- [ ] Choosing the model and picture of a live site's bot in WordPress Studio
- [ ] Turning on bots for a live site that has none, when adding or moving a bot there
- [ ] A copy of a live site's code for each thread, with a review before it is applied: first for sites without a repository, then with connected repositories
- [ ] Asking before a bot runs a command that changes a live site, by the same rule as other changes: commands that only read run, the rest ask unless the person has it approved for them
- [ ] Answering a bot's request from Slack, Telegram, email and web chat
- [ ] Conversations with several bots and people on WordPress.com sites. The site decides who answers and WordPress.com runs each bot; this is on for a test site only
- [ ] Automations that post in a site's own channels
- [ ] Talking to a bot, and reading the organization's knowledge, from AI apps such as ChatGPT and Claude
- [ ] The mobile app ([#6731](https://github.com/Automattic/studio/pull/6731), draft), with notifications
- [ ] Email notifications from bots and automations
- [ ] Sites and accounts that aren't WordPress, starting with GitHub, then the social accounts [Data Machine Socials](https://github.com/Extra-Chill/data-machine-socials) can already post to

**3. Skills for each bot.**

- [ ] WordPress Studio's building skills on live sites, for the bots people pick them for: screenshots of the site's pages, block checks and design guidance, then images and audits

[External bots](#external-bots) come after all of this. Blueprints, live updates, direct messages and channels in WP Admin have no place in the order yet.

### Bots on a server

Running bots on WordPress.com is a separate project with its own plan, and neither project waits for the other. They meet in step 2, which works because both use the same bot files and the same Agents API contracts. Whatever is missing is added there, not in either product.

## Rollout in WordPress Studio

**New bot interface ships behind one feature flag, off by default.** It covers everything this document adds to the app: members and mentions, several people and bots in a chat, channels in the sidebar, the Bots screen, **Add bot**, invites and automations. One flag, because the parts only make sense together.

- With the flag off, WordPress Studio looks and behaves as if none of this existed. Each pull request that adds bot interface checks this.
- The flag hides interface. It is not a permission: the site still decides who can see a channel or talk to a bot.
- Chatting with a site's own bot is outside the flag. It appears only on sites that have one.
- The flag is **Settings → General → Experimental → Multiplayer mode**, or `STUDIO_MULTIPLAYER=1` for the desktop app, the browser app and the CLI. Each piece can reach trunk behind it as soon as it's ready.
- **The feature is called Bots.** "Multiplayer mode" is only the name of the experiment.
- At launch there is no switch. Bots gradually replace the default experience, one piece at a time, and a piece leaves the flag when it's ready for everyone _(planned)_. The flag is removed with the last one.

## External bots

Everything above works without this section. An external bot is one that somebody built or runs with another product, and connects to an organization. Using an organization's own bots from an AI app is the other way around; see [Surfaces](#surfaces). External bots come after the rest of the [order of work](#order-of-work).

There are two kinds:

| Kind                       | Examples           | Connects over                                            | Answers                                      |
| -------------------------- | ------------------ | -------------------------------------------------------- | -------------------------------------------- |
| **Hosted elsewhere**       | Hermes, OpenClaw   | [A2A](https://a2a-protocol.org/), at its web address     | Whoever the home allows                      |
| **On a person's computer** | Claude Code, Codex | [Agent Client Protocol](https://agentclientprotocol.com) | Its owner, while WordPress Studio is running |

Both follow the same rules as any other bot. An external bot becomes a member of the home, can be added to any of its channels, and answers according to its response policy. It keeps its own runtime, memory and model. The home's permissions decide what it can reach.

### Hosted elsewhere

The plumbing is supported, and WordPress Studio has no interface for adding one ([#6990](https://github.com/Automattic/studio/issues/6990)). They can join through site configuration.

- WP Coding Agents registers a remote A2A bot as a member. Mentions, names on replies and follow-ups work with Hermes and OpenClaw. That was tested with a stand-in model.
- Hermes and OpenClaw both include an A2A 1.0 server, which is off by default.
- OpenClaw doesn't stream its replies, so they arrive all at once.

### On a person's computer

Someone who already uses Claude Code or Codex can bring it into a conversation and mention it _(planned)_. WordPress Studio connects to it ([#7003](https://github.com/Automattic/studio/issues/7003)). It answers only its owner. While their computer is off, the turn [waits](#when-a-bot-is-offline).

## Out of scope

- **Mirroring conversations between WordPress Studio and Discord or Slack.**
- **A bot with several homes.** A bot can work on many sites, but it lives in one WordPress, which keeps its memory and permissions. A site's own bot shows in every organization the site is in, and it's still one bot.
- **A marketplace of bots.**
- **How bots are hosted.** Running them on a server is its own project; see [Order of work](#order-of-work).

## Decisions

Settled in December 2026. Changing one takes a reason, recorded here.

1. **An organization lives in one WordPress, and a bot belongs to it or to one of its sites.** Both are the same kind of bot, and there is no global level above organizations. An organization is made on purpose, never worked out from a site having a bot. A business with one site usually makes that site the home. A separate home is for several sites, or for keeping the bots off the public site. A site can be in several organizations, and adding it to one changes nobody's access.
2. **A channel is inside a site or an account, or directly in the organization.** A flat list of channels beside the sites didn't show which site a channel was on. Work that isn't about one site or account has the organization's own channels. This matches bots: some work across the organization, and some belong to one site.
3. **No bot replaces another.** WordPress Studio's agent is there by default and stays when others are added. Each bot does its own job, which can include building and design, and answers according to its response policy. One can become the main bot in practice through its policies, but there is no such setting.
4. **Local sites don't each get a bot.** WordPress Studio's agent works on all of them, and more bots are added when there is a job for them.
5. **Only admins create bots.** A bot can hold tools and spend money. Anyone allowed to can bring their own bot, which answers only them.
6. **The organization pays for its bots,** even when they work on someone else's site. A person pays for the bot they bring.
7. **The default policy is `always` in a one-to-one chat and in a channel or chat started with that bot,** and `mention` everywhere else. WordPress Studio's agent follows the same rule.
8. **A message to an offline bot waits 24 hours.** Then the conversation says it wasn't answered.
9. **Studio's own site starts on the computer, with the first bot that needs it.** That is a bot the person adds that doesn't belong to a live site or a shared organization. WordPress Studio's agent is built in and doesn't need it. Until then nothing hidden is set up or running. Hosting is offered when someone invites a teammate, or wants the same bots on their phone and in the browser.
10. **An admin of a site grants a bot access to it,** sees it listed there, and can remove it. The bot's own permissions and those of the person asking both still apply.
11. **A bot that runs on a person's computer answers only that person,** because it can reach their files. Bots that answer several people run on a server. WordPress Studio's agent joins the channels of the person's own organization, not a live site's. A live site's own bot can be given the skills to build there.
12. **An organization's sites don't have to be WordPress.** Someone who manages the site or account connects it to the organization, and the home decides which bots and people can use that connection.
13. **Who answers, and on which model, is set in WordPress.** Response policies decide who answers, and each bot's settings decide its model. The message box has no menu for either. A mention brings a bot in.
14. **Intelligence provides shared knowledge.** It stays its own plugin, installed when a home is set up.
15. **People can be invited by a link that anyone can use, or by email.** A link gives only "can chat".
16. **Start with the basics and iterate.** Extra screens, such as one list of everything waiting for approval, wait until people are using the basics.
17. **Being in an organization means having been added to it.** An account on the home isn't enough, so a public site's subscribers and customers never see its channels.
18. **Threads work like Discord's.** They are named conversations listed under their channel. People start them. By default a bot answers where it was asked, and a channel can choose a thread per answer instead.
19. **The sidebar lists places:** the organization's channels, then its sites with their channels and threads. The organization's knowledge has an entry of its own, and a site's knowledge opens from the site. Only a channel has a `#`. Bots and people are together in each channel's member list, with a filter for either. In the sidebar, a list of them would grow with the team and only be a shortcut to starting a chat.
20. **External bots come last.** The plumbing supports them, and WordPress Studio has no screen for adding one. See [External bots](#external-bots).
21. **WordPress Studio's agent is a bot like any other, and no bot inherits its instructions.** Every bot shares a short prompt about its tools and sites. Everything else belongs to one bot. Skills are picked for each bot, one by one, and a bot can have its own.
22. **WordPress Studio's opinions are defaults.** How people use channels, threads, members and bots is theirs to change. Only permissions are fixed, by each site.
23. **Bots in WordPress Studio run on Pi by default,** on a computer and on WordPress.com. Running turns in PHP on the site stays an option for background tasks, customer-facing bots and similar work. External bots keep their own runtime.
24. **Notifications stay in the app for now.** The core features come first. Email and the mobile app come later.
25. **WordPress Studio is the first place to use bots, not the only one.** It's where people and bots run the business together. The bots, their knowledge and their permissions belong to the business's WordPress, so people can also reach them from the AI apps they already use.
