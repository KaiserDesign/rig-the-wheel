# Putting Sway online

**The maker's own copy is online since 2026-12-22**, so for that one only "Updating" below is still needed. For your own copy, do all the steps: the `database_id` in `wrangler.toml` is the maker's and won't work for you. It runs on a free Cloudflare account, at `https://rig-the-wheel.<your-name>.workers.dev`.

**Cost:** none on the free plan. Past the daily limits (100,000 requests), it stops until the next day instead of charging.

Run these in this folder. If you're not logged in: `npx wrangler login`.

1. `npx wrangler d1 create sway`, then paste the `database_id` it prints into `wrangler.toml`. Leave `preview_database_id` and `name` alone: the copy on your computer finds its saved data by them.
2. `npm run db:init`
3. `npm run deploy`
4. `npx wrangler secret put SECRET --name rig-the-wheel`, with 32 or more random characters. **Never change it later:** every login and password depends on it. Keep a copy in a password manager. Until it is set, the page opens but nothing works.

**Check after publishing:** `npm run test:rooms -- https://rig-the-wheel.<your-name>.workers.dev` plays whole rooms against the live site. It leaves a few test rooms (gone after 30 days) and uses up that hour's login tries for your address.

**Your side of the feedback page:** make an account on the live site, then, with your username in place of NAME: `npx wrangler d1 execute sway --remote --command "INSERT OR IGNORE INTO owners SELECT id FROM users WHERE login = 'NAME'"`. After that, that account sees every post, can answer, hide and delete, and sees the rough numbers.

**Errors and traffic:** Cloudflare dashboard, Workers & Pages, rig-the-wheel. Metrics has the traffic, Logs and Issues the errors.

**Updating:** `npm run db:init` first if `schema.sql` changed (it only adds what's missing), then `npm run deploy` again. Rooms, lists and accounts are untouched.
