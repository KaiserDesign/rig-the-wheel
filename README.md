# Rig the Wheel

A free spin wheel for groups. Everyone adds items, everyone votes, and the votes change how much of the wheel each item gets. Then someone spins. In general terms, it's a weighted randomizer that a group can share.

**Try it:** https://rig-the-wheel.bhk468.workers.dev · **Run your own:** [on your computer](#run-it-on-this-computer), then [online](DEPLOY.md), on Cloudflare's free plan · **Licence:** [MIT](LICENSE); the fonts keep their own (SIL Open Font License, in `public/fonts/`)

It was built under the name Sway, which is still what the project is called inside the code.

**How the pages are designed:** [DESIGN.md](DESIGN.md), one page of rules.

**State:** version 1 is online. The code here can be a step ahead of it.

**Succeeds if** a group can open one link, add, vote and spin on their phones without signing up, and the odds visibly follow the votes.
**Can't succeed if** joining needs an account, people see different results, or a saved list vanishes without the warning having said it could.

## How it works

1. **Add and vote.** The host starts a wheel and sends the link. Everyone adds items, one at a time, pasted in bulk, or from a saved list with some items unticked, and votes up, down or not at all on everyone else's. Both happen on the same screen, at the same time. An item always has a name (50 characters), and can have a description (300), one link and one picture. Both boxes count down the characters left. The description is there to read while voting and never shows on the wheel. A description keeps its line breaks, up to 20 lines, and shows one line until it's opened. A link and a picture are small buttons; the link's first shows where it goes and that it leaves this site (`src/preview.js` looks that page up, so the other site doesn't see the visitor). The same item can't go in twice. Alone on a wheel, you vote on your own, up to 5 each way.
2. **Spin.** The list closes, and the wheel shows what the votes did. Until then there is no wheel to see, and nobody sees a vote but their own, the host included, so nobody just follows the crowd. Items everyone wants (whoever added it, plus an upvote from every other person here) are marked "Everyone's in" and listed first. The wheel shuffles itself before every spin, and everyone sees the same spin and result. Every spin has a winner at once, with its number; the results so far are a log, and the host can take one out. Results can also be sent to a **runoff**: a temporary wheel of past results and "Everyone's in" items at equal odds, whose spin decides. A runoff that would be the wheel already up isn't offered, and the button says why.

**Items that drop.** When the voting closes, an item that more than half of the people voted against comes off the wheel. It takes three people. The host can change that to "everyone else", or never, and can bring an item back. If fewer than two would be left, all stay. With two people nothing drops: the item is marked "In disagreement", and the downvote counts double. What sat out or dropped folds away under the list, each with its reason.

**Asking the host.** Everyone else can ask for a spin, another spin, a runoff, an item back, or to go back to adding and voting. The host sees one line per request, does it or says "Not now".

**Going from voting to the spin.** Each person says when they're "Ready to spin", and everyone sees who is and who isn't. Only the host moves the room on, with or without the people who aren't ready. An item added after you said you're ready is marked "New". "Change my votes" takes your "ready" back, after a warning, and tells the host. Once the voting is closed, the host can go back a stage: it opens the list again for everyone, with votes and results kept and the votes hidden. If an item that others voted on changes its name, the chat says so.

**When someone joins your own wheel.** If you voted on your own items while alone and that setting is off, you're asked whether to keep those votes, always before the wheel shows. If they join while the wheel is up, nothing on it changes, and you're asked when the list opens again. Removing them goes back to the group's rule. Keeping them turns on "people can vote on their own items" for everyone, one vote per item each; yours come down to one as well.

**Chat.** One chat per wheel, for "not ready yet" and "can we go back?". It is the log as well: small gray lines with the time say who came and left, what the host changed, what sat out, every spin with its winner, and each time the room moves on. The last 200 lines are kept. It is a box under the list of who's here, on every screen. While it is out of sight, a new line pops up for a moment and the tab's title counts it.

"Sit out" takes an item off the wheel without deleting it.

## Getting back in

A browser remembers its place in a wheel for 30 days, even if it is closed. If it forgets (cleared cookies, a new phone):

- **Your own link:** once someone is on a wheel, the address in their browser is the invite link with eight letters behind it (`/r/<wheel>#<person>`), which say whose place it is. So the browser's history, a bookmark or that address on another phone brings them back, with nothing to press. Opened where that person isn't known, it asks "Are you Gus?" first, because people pass on what is in their address bar; "No" joins as someone new. It gives nobody's place away while that person is on the wheel (their page sent a signal in the last 90 seconds), and a place that belongs to an account only comes back by logging in. The part behind `#` is never sent when a page is opened or a link is followed. "Invite" always gives the plain link.
- **By name:** joining with the name of someone who's away asks "Are you Gus?". After "No", or with "I was here before, on another device", there is a short list of who else is away. Nobody has to confirm it, but everyone reads it in the chat. The host's place, and any place with an account, is never on that list.

Either way the new and old person become one, so nobody ends up with two votes.

## The vote math

Every item starts at weight 1. `weight = (1 + s × ups) / (1 + s × downs)`, and its chance is its weight divided by everyone's total.

| Votes | Gentle (s = 0.5) | Normal (s = 1) | Strong (s = 2) |
|---|---|---|---|
| none | 1× | 1× | 1× |
| 1 up | 1.5× | 2× | 3× |
| 2 up | 2× | 3× | 5× |
| 1 down | 0.67× | 0.5× | 0.33× |
| 2 down | 0.5× | 0.33× | 0.2× |
| 1 up, 1 down | 1× | 1× | 1× |

- Four items with no votes get 25% each. If one gets a single upvote, it has 40% and the others 20% each.
- Nothing ever reaches zero.
- Weights grow by adding, not multiplying: in a group of ten, nine upvotes make 10×. Doubling per vote would have made it 512×.
- Heavy items are cut into several slices spread around the wheel. That changes the look, never the odds.
- The server picks the winner with a secure random source; the page only animates it.

## Wheel settings (host)

Votes or odds set by hand (0.25× to 10×, for solo wheels) · how much a vote counts · voting on your own items (off; always on while you're alone) · who can spin (only the host; or anyone who's ready) · take winners off the wheel (off) · pass on hosting or remove someone. Once the host has been gone for 10 minutes (or 1, 5, 30 or 60: a setting), someone else can take over; until then their button counts down. Every setting can be changed mid-game.

**For new wheels.** "Wheel default settings", behind your name, sets what every wheel you start begins with. A wheel's own settings can be made the usual ones with "Start my next wheels like this". A wheel without a name gets a random one ("Wheel Mango"), and the host can change it. Kept with the person, so an account has them on every device.

## Accounts and saving

| | What is kept | How it can be lost |
|---|---|---|
| **Guest** | a name, recent wheels and a place in each, for 30 days | clearing browser data, a private window, a new phone |
| **Remembered device** | lists and recent wheels, tied to a cookie | clearing browser data, a private window, a new phone |
| **Account** | the same on any device, plus the pictures in saved lists | forgetting both the password and the recovery code |

Creating an account keeps everything the device had, remembered or not. Logging in to an existing account moves it there: lists, recent wheels, and the person's place in each wheel (items, votes, hosting). If the account was already in one of those wheels, the two places become one. A recent wheel shows who else is in it and what won, or what it waits for; that lasts as long as the wheel does. It is listed once someone else is on it, it has an item, or its link or code went out, with the wheel last played first. "From a list" offers its items too, without pictures. The top bar has one button for all of this: your name, or "Log in" before you have one. The username starts as that name; after that the two are separate: the username logs in and never changes, the name is only what others see, and can. No email is asked for, so the recovery code shown at sign-up is the only way back in: Log in, "Use your recovery code", then a new password and a new code. Someone who lost the code but knows the password gets a new one behind their name, "New recovery code"; the old one stops working.

Wheels delete themselves, chat and pictures included, 30 days after their last use.

**Pictures.** Up to 10 MB going in. The browser redraws them small (at most 1100 pixels, under 500 KB) before sending, which also drops the place and camera details in the photo. They are kept with the wheel. Saving a list copies them to the account; without an account the list is saved without them, after a warning.

## Exporting lists

**Copy** gives the names, one per line, which paste straight into a new list. **File** is a spreadsheet file (CSV) with name, description, link and odds, for one list or all of them. Pictures aren't in it. A name that starts like a formula gets a `'` in front, so a spreadsheet never runs it.

## Groups and past wheels

For accounts. A **group** is your own list of friends, up to 49; only you see it, and the people in it aren't told. "Start a wheel" with one invites everyone in it, and a group can be invited from inside a wheel. Ending a friendship takes the person out of your groups, and you out of theirs.

**Recent wheels**, on the start page, shows the newest five, and up to twenty after "Expand". With an account they go back a year: title, latest result, and who with an account was there. It is written when the wheel is spun, one line per person, so it outlives the wheel itself. "Same people again" starts a new wheel and invites the ones who are your friends. Deleting an account takes it out of everybody's list.

## Friends

For accounts. Someone is found by their whole username, by opening your friend link (`/f/<code>`), or from the wheels you've been on together; that last list shows only names, never usernames. They accept or decline. A no is quiet: the sender goes on seeing "waiting", and asking again doesn't show up again. Removing a friend works the same way, and your old link won't let them back in. A new link stops the old one.

Friends are invited to a wheel by name. The invitation waits on their start page (an open page looks every 45 seconds) until they open it, say no, or 30 days pass. Nothing is sent to their phone. The rules are in `src/friends.js`.

## Security

- Anyone with a wheel's link can join it. That is the point; the host can remove people. Someone determined can still vote twice by joining from a second browser.
- The password is stretched in the browser (PBKDF2, 600,000 rounds), so the server never receives it. The server salts and hashes the result with a secret.
- The login cookie can't be read by scripts, and the database holds only its hash.
- Links must be ordinary web addresses; the page finds the address in whatever was pasted. Pictures must really be JPEG or WebP, and only people in the wheel can see them.
- Typed text is only ever shown as text. A strict content policy blocks outside scripts. Requests from other websites are refused.
- Sign-ups, logins, new wheels and code guesses are rate limited.

## The small print

A line of links at the bottom of every page: `/about`, `/faq`, `/feedback`, `/ai` and `/privacy` (plain pages in `public/`, English only), and the maker's donation and links pages. **Each fact has one home:** About says why and how, the FAQ holds the details, For AI has the rules for bots, Privacy says what is kept. The others link there. **One thing is said twice on purpose:** when to use it and when not, for AIs on `/ai` and with everyday examples on `/about`, which also names one tool for each "when not" (chosen and checked 2026-12-23; look again now and then). **When what the app stores or does changes, `privacy.html` and `faq.html` change with it.** `robots.txt`, `sitemap.xml`, `llms.txt` and the facts in `index.html` are for search engines and AIs; wheels and friend links ask not to be listed (`_headers`). If the site's address changes, change it in all of these.

**Feedback** is a module that stands on its own: `src/feedback.js`, `public/feedback.js`, `public/feedback.css` and its tables. While someone types, posts like theirs show up, to vote for or add to; the maker can pin, archive, merge, split and give posts a topic. The app only tells it who is there (`say` in `src/worker.js`). Anyone can post, without a name, with one or more tags (idea, problem, review, general). A guest's post waits until the maker shows it or moves it on from "Unreviewed". "Make feedback private" keeps a post between its writer and the maker. Votes from accounts decide the order; guests' votes are counted apart. Ten posts a day and one a minute, per account, or per address without one. The maker's tools are on `/desk` only, with a log and Undo; `/feedback` is the same for everyone. The desk's Settings can change the tags, statuses, limits and what is switched on; what is written here is the standard. There the maker's account (DEPLOY.md) can answer, change the tags, set where it stands, hide or delete, and sort and filter by state, date, tag, votes and account or guest. When the page itself breaks it sends the error message to the server's log, without a name or a wheel's address.

## Files

| Path | What it is |
|---|---|
| `src/odds.js` | The vote math, cutting the wheel, choosing the winner |
| `src/room.js` | One live room: who may do what, and what each person sees. Also each account's picture shelf |
| `src/worker.js` | Accounts, saved lists and the door to each room |
| `src/feedback.js` | The feedback module: posts, votes, limits, numbers, merging and splitting, the maker's side and its log |
| `src/settings.js` | What the maker can switch, rename or limit on the desk, and the rules for it |
| `src/feedback-github.js` | Optional: copies feedback into a GitHub repository; off without its two settings |
| `src/maker.js` | Who the maker is, rough numbers, and reports of page errors |
| `src/friends.js` | Friends, the friend link and invitations |
| `src/common.js` | Small helpers the API's files share, rate limits included |
| `public/` | The page (`words.js` and `lang/` are the languages): no framework, no build step. `fonts/` holds Space Grotesk and the needed parts of DotGothic16, both under the SIL Open Font License |
| `schema.sql` | Database tables |
| `tests/` | `npm test` checks the math, links, names on the wheel, colours and languages. `npm run test:rooms`, `test:friends`, `test:page`, `test:start`, `test:people`, `test:about` and `test:wheel` play against a running copy, the last five through the real page in a hidden Edge or Chrome. Each needs to be told which copy, because it makes accounts and wheels there: `npm run test:rooms -- http://127.0.0.1:8795` |

## Run it on this computer

`npm install`, put `SECRET=` and 32 or more random characters in a file named `.dev.vars`, then `npm run db:init:local` and `npm run dev`. Open http://localhost:8792. To be a second person, open http://two.localhost:8792 (a separate cookie).

## Limits

A long name takes two lines on the wheel if its slice has room, and is cut short after that (`public/fit.js`). The server still takes names up to 80, so ones saved before the limit was 50 stay whole.

Per wheel: 50 people, 200 items, 60 per person, 100 pictures. Per account: 100 lists of 200 items, 60 pictures in a list, 300 in all.

## The look

The wheel as a weighing instrument. One look on every step: dark (black and orange, the standard) or light (blue, white, gold and dark gray only: the wheel's slices are one gold, one white and one dark gray, one per item, so the number box and bar in the list match the wheel, and picked so neighbours seldom share one; a white item's box stays an outline; `public/colours.js`). Each person switches with the round button at the top, and their browser remembers it. A wheel is one screen: the dial, under it what can be added, and under that the list; once decided, a poster in the look's main colour. The vote arrows are green and orange on dark, gold and gray on light: an outline until pressed, then filled.

- Every mark shows something true, or it isn't drawn. A slice's width is its share. While votes are secret, all slices are equal.
- Space Grotesk is for reading. The pixel font is only for numbers and measures, at multiples of 16 pixels.
- An item's number is the same in the list, on the blueprint, on the dial and on the poster.
- The working name is one constant, `NAME` in `public/app.js` (and the title in `index.html` and `manifest.json`).

## Everyone's in, everyone's out, and the middle of the wheel

An item everyone wants is marked "Everyone's in". One that everybody except the person who added it voted against is marked "Everyone's out", and the host is asked whether to drop it (it sits the round out and can be brought back). A setting drops such items by itself, unless fewer than two would be left; going back to the list brings them back. A press on the wheel spins it, by the same rules as the button. The middle is a toy: anyone can spin it, on their own screen only.

## Languages

**Only English is switched on for now**, while the wheel still changes a lot (`ON` in `public/words.js`). The other files stay, and may lag behind: before one is switched on again, `node tests/sentences.js <code>` lists what it misses.

English, Spanish, French, Brazilian Portuguese and Japanese. With more than one switched on, the page follows the browser's language; the flag at the top changes it, and that browser remembers. Everyone on one wheel can read it in their own language, the chat's own lines included. What people type stays as typed.

The English sentence in the code is the key, and each language is one file, `public/lang/<code>.json`. **To add or correct one:** copy `es.json`, change the right-hand sides (keep `{0}` and the spaces at the ends), add the language to `LANGS` and `ON` in `public/words.js` and its flag to `public/flags.js`, and run `npm test`: it says which sentences are missing or left over. `node tests/sentences.js es` lists only what's missing. A missing sentence shows in English. The four translations were made by Claude and have not been checked by a native speaker.
