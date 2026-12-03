# Kammul Paara · කම්මුල් පාර — online 1v1

Sri Lankan Avurudu slap championship. Game By LioNKoLLA.

## Modes
- **Online 1v1**: quick match (if nobody turns up in 10 seconds you get a bot), or create a room with a 4-digit code you can share on WhatsApp (`/?room=1234` links join directly).
- **Vs bot**: best of 3.
- **2 players, one phone**: the attacker taps the meter, the defender taps the ring.
- **Career**: 6 rivals, coins, Palm and Cheek upgrades (career only). Beating a rival unlocks their look for online.

Feel: the cheek jiggles on every hit, with hit-stop and a zoom punch on big slaps.

**Pattaa Slap**: 3 PERFECTs in a row turns your next slap into a ×1.5 combo with a gold swing. The streak shows next to your HP, and the defender is warned it's coming.

**KO clip**: the slow-motion KO replay is recorded, with sound and a branded end card. On the result screen, **Share KO clip** shares it on phones that allow sharing files (WhatsApp, TikTok and so on) or downloads it elsewhere. Chrome and Edge record .mp4; some browsers only make .webm.

**Fighters**: 11 looks. Beat a Career rival to unlock them for online.
New: **Kottu Aiya** (3 fakes a round, tak-tak blades), **Thambili Seeya** (+12 HP every 4th turn), **Avurudu Kumari** (one fan block a round) and the secret boss **Raja**, the perahera elephant (slow trunk wind-up, huge damage). To meet Raja, win a whole Career lap without losing. Each has a catchphrase and their own KO animation. Signature moves only work in Career and vs Bot; online fighters are cosmetic, so ranked stays fair.

Online play: best of 3, a 5-second turn timer, 2 fake swings per round (a fake costs the defender 6 HP if they tap early), Sinhala taunts, Elo rating with Village / City / Lanka titles, a top-10 board, a slow-motion KO replay, and rematches. The server decides every grade and every bit of damage. The defender's screen is never told that a swing is a fake.

## Files
| File | What it is |
|---|---|
| `index.html` | The whole game client |
| `lib/engine.js` | Match rules, shared by the browser (bot, one-phone, career) and the server |
| `api/game.js` | Vercel Function: rooms, matchmaking, moves, Elo, leaderboard. No npm packages. |
| `dev-server.js` | Local test server with an in-memory store (not deployed) |

## Deploy on Vercel
1. Push this folder to a GitHub repo, then in Vercel choose **Add New → Project** and import it. Framework preset: **Other**. Leave the build settings empty.
2. In the project, open **Storage** (or the Marketplace), add **Upstash for Redis** (the free plan is fine) and connect it to the project. This sets `KV_REST_API_URL` and `KV_REST_API_TOKEN`; `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` also work.
3. **Redeploy** so the function can see the new variables.
4. Open `https://your-project.vercel.app`. If online play says it needs a database, step 2 or 3 didn't take.

## Test locally
```
node dev-server.js
```
Open http://localhost:3000 in two windows (one incognito) and play yourself. Node 18 or newer, nothing to install.

## How online works
Matches are turn-based, so the game uses short HTTP polling (every 200–450 ms during a match) to one Vercel Function, with room state in Redis. This needs no WebSocket beta and works on the Hobby plan. Each poll is usually one Redis read; a full match uses roughly 1–2k Redis commands. Check Upstash's free-tier limits if the game takes off.

Clocks are synced from each response. Taps are sent as a time on the server clock, and the server grades them. It rejects taps from the future or more than 1.5 s old.

Players who stop polling for 20 seconds lose by walkover. Rooms expire after 30 minutes.

Players are identified by a random ID saved in their browser. There are no accounts, so clearing browser data starts a new rating.
