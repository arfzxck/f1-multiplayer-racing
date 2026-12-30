# F1 Multiplayer Racing

A 3D arcade racing game for the browser. Up to 6 players race each other in real time on any of the 22 circuits of the 2026 season, plus two extras. One player creates a room, shares the 6-character code, and everyone else joins with it.

**Play:** https://arfzxck.github.io/f1-multiplayer-racing/

- Plain HTML, CSS and JavaScript, drawn with Three.js (WebGL) and built with Vite.
- Hosted as a static site on GitHub Pages. There is no game server to run.
- Multiplayer uses Supabase Realtime (Broadcast for car positions, Presence for the lobby).
- All artwork and sound are generated in code. The trackside banners and the eleven car colours carry real sponsor and team names as plain text only, with no logos.

## Controls

| Action | Keyboard | Touch | Gamepad |
| --- | --- | --- | --- |
| Accelerate | W or Up | GAS | RT (or D-pad up) |
| Brake, then reverse | S or Down | BRAKE | LT (or D-pad down) |
| Steer | A / D or Left / Right | Arrow buttons | Left stick (or D-pad) |
| Handbrake | Space | HB | X (square) |
| Boost | Shift | Hold GAS and push the finger upward | A (cross) |
| Change camera (chase, cockpit) | C | Camera button | Y (triangle) |
| Pause (alone) / leave the race | P, Esc | Pause, X buttons | Start |
| Restart at once (alone) | R | Restart button | Back / View |
| Pit stop tyres | Space | Tap the tyres | A (cross) |

Keys and the on-screen arrows steer progressively: a short tap turns the wheel part of the way, holding the key builds up to full lock in under a fifth of a second, and below about 120 km/h a press is full lock at once (hairpins, the pit box). Pressing the other key while turning swings the wheel straight across, faster than a normal turn. A gamepad's stick has a small dead zone and finer control near the middle. Any standard controller works (Xbox, PlayStation, most others) in Chrome, Edge, Firefox and Safari; in a dialog A presses the highlighted button and B the other one. The code is `src/game/Steering.js` and `src/game/Input.js`.

The keyboard keys can be changed in Settings → Keyboard controls: click a key and press the new one. Each action has two keys; a key moved from another action leaves it (or swaps places, so no action is left without a key), and Esc, Tab, the number keys (quick chat) and the F keys cannot be used. Reset to defaults puts them back. The keys are kept in the browser with the other settings (`src/game/Keys.js`).

Replays play the engine sound of the car being watched.

The game loads in parts: the 3D engine and the online library are separate files that browsers keep in their cache, so after an update of the game only the game's own code (about 75 KB compressed) is downloaded again. The online library is fetched in the background after the menu appears.

**Braking marker** (Settings, on by default): two chevrons on the racing line show where you have to start braking for the next corner at the speed you are doing. They move as your speed changes, turn from amber to red as you reach them, and come sooner in the rain. If you are already late they stay just in front of the car. They are hidden with the Steering + braking assist, which brakes for you.

### Driving assist

Settings → **Driving assist**, saved in the browser. It works in every race, online and VS AI.

- **Steering + braking**: the car follows the racing line and brakes for the corners by itself, so holding the gas is enough to get round. Press A / D (or the arrows) to go where you want, to pass a car or turn into the pit lane: your steering leads and the assist helps. It also slows the car if it starts to slide at full lock.
- **Braking**: the game brakes for the corners; you steer.
- **Off** (the default): no help.

The assist uses the same racing line as the computer drivers, worked out for your car and the conditions, so in the rain it brakes earlier and takes the corners slower. On the pit road it hands over to the pit limiter and your steering. The code is `src/game/Assist.js`.

On a phone the game is always shown in landscape. If the phone is held upright the page is turned a quarter turn, so hold it sideways. The phone HUD shows position, lap and time top left, speed and boost top right, steering bottom left and the pedals bottom right.

## Circuits

All 22 circuits of the 2026 season, in calendar order (Bahrain and Saudi Arabia were cancelled that year), plus Sepang and the Nürburgring.

| Circuit | Character |
| --- | --- |
| Melbourne | Fast park circuit around a lake |
| Shanghai | The snail, a hairpin and a 1.2 km back straight |
| Suzuka | Figure of eight: the back straight crosses the lap on a bridge. Esses, hairpin, chicane |
| Miami | Around the stadium: fast esses, a slow chicane, a long back straight |
| Montreal | Island circuit: chicanes, a hairpin and the final chicane wall |
| Monaco | Narrow streets with walls right at the kerb, a tight hairpin and a tunnel |
| Barcelona | Long main straight, a sweeping turn 3 and a tight final sector |
| Spielberg | Short and quick: three long uphill and downhill straights |
| Silverstone | Very fast: Copse, Maggotts, Becketts and Stowe |
| Spa | The longest lap: La Source, Eau Rouge and the Kemmel straight |
| Budapest | Twisty and tight in a valley: hard to pass |
| Zandvoort | Seaside dunes, banked corners, a roller coaster of a lap |
| Monza | Temple of speed: long straights, chicanes and the Parabolica |
| Madrid | New for 2026: a street and park lap with a steeply banked turn |
| Baku | City streets: a narrow castle section and a 2 km flat-out run |
| Marina Bay | Night street circuit: twenty corners between the walls |
| Austin | Uphill turn 1, fast esses and a long back straight |
| Mexico City | High altitude: a very long run to turn 1 and the stadium section |
| Interlagos | Anticlockwise and hilly: the Senna S and a long uphill finish |
| Las Vegas | Night race down the Strip: a 1.9 km straight |
| Qatar | Desert circuit: a very long start straight, then fast, flowing corners with two tight lefts |
| Yas Marina | Season finale at sunset: two long straights and a marina section |
| Sepang (not on the 2026 calendar) | Two long straights joined by a big hairpin, fast sweepers |
| Nürburgring (not on the 2026 calendar) | Diagonal start straight, sharp first corner, the arena, a long run down to the far hairpin and back up to the long diagonal and the chicane |

Pick the circuit on the setup screen that opens when you press VS AI or Practice Laps. For a room, the host picks it when creating the room and can change it in the lobby; everyone races on it.

All of them are hand-drawn approximations that follow the corner sequence, direction and overall shape of the real places, scaled to laps of about 13 to 18 thousand units. They are not surveyed copies and use no official branding. Circuits are defined in `src/game/Tracks.js` and `src/game/Tracks2026.js` as a list of corner points; the 2026 additions get their grandstands, pit building and other buildings placed automatically (`src/game/Scenery.js`), so adding another is a matter of adding one entry (`npm test` checks that a new layout closes, only crosses itself at a bridge, has a usable pit lane and can be lapped).

## Conditions

Every race is run in one of four conditions, chosen with the mode (by the host in a room):

| Conditions | What changes |
| --- | --- |
| Day | Dry track in sunshine |
| Night | Dry track under floodlights: a dark, starry sky, floodlight towers around the lap, and the surroundings fading into the dark |
| Rain | Wet track: about 22% less cornering grip and 20% less braking for every car (`WET` in `src/utils/Constants.js`), a grey sky, falling rain, spray behind the cars, flashing red rear lights and the hiss of rain. The computer drivers brake earlier and corner slower to match |
| Changing | The race starts dry and the rain arrives part-way through (between about a fifth and a half of the expected race time). The track then gets wet over 20 seconds: grip and braking fall step by step to the rain values, the rain gets heavier, and the computer drivers switch to their wet braking points once the track is more wet than dry. The driving assist and the braking marker follow the grip as it falls. Laps go into the lap records as dry or wet, by the state of the track at the end of the lap; there is no practice ghost for changing conditions |

In a room the conditions travel with the start message, so every player's game uses the same grip. With changing conditions the start message also carries the moment the rain starts, so it reaches every car at the same race time.

## Game modes

| Mode | Rule |
| --- | --- |
| Normal | A straight race. The pit lane is there but nothing happens in it. |
| Hard | Every driver must make one pit stop. |
| Extreme | A long race (10 to 50 laps) on tyres that last 4 laps. |

In extreme mode:

- The race is 10 to 50 laps, chosen on a slider (setup screen for VS AI and Practice Laps, lobby for a room).
- A set of tyres lasts 4 laps. On a fifth lap on the same set the top speed is 90%, on a sixth 85%, on a seventh 80%, and so on, 5% less each lap (never below 10%) until you pit. Wear ends at the chequered flag.
- Every visit to the pit lane is a stop for new tyres, with the same tyre game as in hard mode, as often as you like. The stop itself is not compulsory; the speed loss is the penalty.
- The note at the top of the screen shows which lap the tyres are on and says when to pit.
- Computer drivers change tyres on the fourth lap of a set (some a lap earlier) and skip the stop on the final lap.
- In a room, tyre wear is applied by each player's own game. Unlike the hard-mode stop, the other players' games do not verify it.
- The numbers are in `EXTREME` in `src/utils/Constants.js`.

In hard mode:

- Steer into the pit lane yourself, on any lap. There is no automatic pit stop. On the pit road the car holds the speed limit and brakes itself to a halt in the yellow box; the steering stays with the driver.
- While the car is stopped, tyres are thrown up on screen. Hit four of them (click, tap or swipe through them; Space also works, more slowly). The faster you are, the less time you lose. The shortest possible stop is 1.3 seconds.
- Hard races are at least 2 laps.
- One stop per race, any time before the finish, including the final lap. A driver who crosses the line after the final lap without having stopped is not classified until they have pitted and crossed the line again. The HUD warns about this all race long.
- The pit lane is a road of its own: it leaves the track before the start straight, passes the pit box behind a pit wall, and rejoins after the line. The wall only starts just before the box, so a car that turns in late can still get across. The speed limit applies between the two white lines across it.
- Cars pass through each other anywhere on the pit tarmac, so there are no crashes in the pits.
- Other players' games only accept a finish from a car they watched standing still in the pit lane, so a modified client cannot skip the stop.

The mode is chosen in the same places as the circuit.

## VS AI

**VS AI** on the main menu opens a setup screen where you choose the circuit, the mode, the difficulty, your car (colour and design) and the number of laps, then start a race on your own against five computer drivers. Nothing is sent over the network; the five cars are simulated in your browser.

VS AI and Practice Laps can be paused (pause button, P or Esc). The clock, your car and the computer drivers all stop; Resume counts 3-2-1 and the race carries on where it stopped. A race in a room cannot be paused. Racing alone you can also restart straight away with R, the ↻ button, a controller's Back button or Restart in the pause menu: the same session starts again from the lights, with the same drivers on the same grid places. A season round restarts uncounted; a room race cannot be restarted.

| Level | How it drives |
| --- | --- |
| Easy | Stays near the middle of the road, brakes early, well below top speed, misjudges corners fairly often |
| Medium | Half a racing line, tidy but not on the limit, the odd mistake |
| Hard | Most of the racing line, quick and consistent, uses the boost, three mistakes a race at most |
| Expert | Between Hard and F1 Driver: nearly the full racing line, late braking, a slightly stronger car, one mistake a race at most |
| F1 Driver | Professional: the full racing line, late braking, boost out of every corner, no mistakes, and a stronger car |

Every circuit has a racing line worked out when it loads (`src/game/RacingLine.js`): the smoothest path that still fits on the asphalt, out wide on the way into a corner, across the apex and out wide again, with a speed for every point that the corner allows and that can be braked for. Each level uses a share of that line and of the car's grip and brakes.

The computer drivers use the same controls as a player (throttle, brake, steering, boost) and go through the same physics, barriers, laps and pit stops. Easy, Medium and Hard drive the same car as you. The Expert's car has 1.2 times the engine power and 1.25 times the cornering grip, which puts it about halfway between Hard and F1 Driver on every circuit. The F1 Driver's car is stronger: 1.6 times the engine power and 1.7 times the cornering grip (`acc` and `lat` in `AI_LEVELS`), which is what brings its laps down to about 32 seconds at Sepang. At Suzuka it gets a little less (1.3 and 1.5, in `tune`) for laps of about 26.3 seconds; the top speed is the same as yours. A mistake is a corner taken too fast, so the car runs wide and loses time. Cars touch in VS AI, as they do in an online race: a bump pushes both cars apart and costs speed, and the player feels the hit. Cars that have taken the flag and cars on the pit lane pass through each other. A computer driver that catches a slower car moves out and passes it on a straight, on the side nearer the racing line; in braking zones and corners it follows instead, unless it is already alongside, and it leaves room for a car beside it. The logic is in `src/game/AIDriver.js` (`traffic`) and `resolvePair` in `src/game/Collision.js`.

## Season

Season on the main menu: the circuits of the 2026 calendar in order (22 rounds from Melbourne to Yas Marina; or a short season of 8 spread over the year), against the same five computer drivers all season. You choose the difficulty, laps per race, Normal or Hard mode and qualifying when the season starts. Each race gives 25, 18, 15, 12, 10 and 8 points for the six places; a tie on points goes to the driver with more wins, then more second places, and so on. Singapore, Las Vegas, Qatar and Abu Dhabi are night races; elsewhere about three races in ten are wet or have rain arriving during the race, and the whole forecast is on the calendar from the start. The season is kept in this browser (`src/multiplayer/Season.js`), so you can stop after any race; a race you leave before the flag does not count and the round can be raced again.

## Qualifying and the practice ghost

**Qualifying** (VS AI, choose On in the setup): before the race, every car goes out together for three laps: an out lap from the grid, then two timed laps. The cars pass through each other, so nobody's lap is spoilt by traffic. The faster timed lap sets each driver's grid place; the computer drivers' times are laps they really drove, not numbers made up for them. The session runs until you have done your laps (the others then get the usual 30 seconds), there is no pit stop or tyre wear in it, and Start the race on the results screen starts the race from those grid places, in the mode and with the laps you chose. Race Again after the race qualifies again.

**Ghost** (Practice, On by default): your best lap at each circuit in each condition (day, night, rain) is kept in this browser, from any race or practice. In practice it drives again as a see-through car from every crossing of the line, and VS BEST on the HUD shows how far ahead (green, minus) or behind (red, plus) you are at the same point of the lap. A faster lap replaces the ghost at once. The code is `src/game/Ghost.js`.

## Lap records

Menu → **Records**: the lap records for each circuit, in all conditions, dry (day and night) or rain.

It opens on the circuit of your last race (season rounds included). After a race, **Leaderboard** on the results screen opens that circuit's records, and Back returns to the results. A new personal best that reaches the online leaderboard shows "saved to the … leaderboard". Championship points stay in the Season screen: the leaderboard holds lap times.

A lap is sent online when it beats your best at that circuit in the same conditions. The leaderboard takes at most 30 laps per name an hour; a best lap it misses (that limit, or no connection) is sent the next time the game opens, from the ghost of that lap, which keeps its path.

- **Your best laps** (right): every lap you complete, in a race or in Practice Laps, is kept in this browser, the best ten per circuit. A new best shows a message during the race.
- **Online leaderboard** (left): the best lap of each driver, top 20 per circuit, with the conditions, the driving assist used and the date. Your laps are sent when they beat your best of the session. It needs the `lap_records` table in Supabase: run [`supabase/schema.sql`](supabase/schema.sql) once in the Supabase SQL Editor (it is safe to run again; it only adds what is missing). Until then the Records screen says the online board is not set up, and everything else works the same.

A lap faster than a car could possibly go (flat out on boost the whole way) is refused by the game, and the table only accepts sensible values. On its own that is a casual record: the site uses the public key, so someone determined could post a made-up time. The optional step below makes that much harder.

### Harder-to-cheat leaderboard (optional)

Every lap the game sends goes with the path the car drove (ten points a second, about 5 KB). A Supabase Edge Function, [`supabase/functions/submit-lap`](supabase/functions/submit-lap/), checks it on Supabase's servers before storing the lap. The path must start and end at the line and take as long as the lap time says, stay inside the barriers (the pit road counts), pass every part of the circuit in order, never move faster than the car's top speed, and corner and accelerate within the car's grip and engine for 95% of the lap. The check is in [`validate.js`](supabase/functions/submit-lap/validate.js); the game's tests run it on real laps of every circuit and on doctored ones (a quicker time on a real path, a path squeezed into less time, shortcuts, teleports, driving off through the scenery, backwards laps). One name can add at most 30 laps an hour. The function writes to the table with the service key that Supabase gives it on their servers: that key is never in this repository or in the website.

What is left: a fake path made up to obey all of those rules would still get through. It shows that a lap could have been driven with this car, not that it was.

To switch it on (once; you need Node.js, and the project ref is the part before `.supabase.co` in your Supabase URL):

```bash
cd ~/Downloads/f1-multiplayer-racing
npx supabase login
npx supabase functions deploy submit-lap --no-verify-jwt --project-ref enmizwrimwzdixrvbefj
```

`--no-verify-jwt` is needed because the game uses Supabase's new publishable key, which is not a JWT; the function checks every lap itself. Drive a lap in the live game and check that it appears on the Records screen. Then run [`supabase/lap-records-lock.sql`](supabase/lap-records-lock.sql) in the SQL Editor: from then on the website cannot add laps to the table directly, only the function can. Until the function is deployed the game keeps adding laps directly, as before. After changing a circuit, run `npm run export-tracks` and deploy the function again (a test fails if you forget).

## Corner names, quick chat and replays

**Corner names.** The best-known corners of every circuit (Eau Rouge, Copse, 130R, Sainte Dévote, Parabolica, ...) are marked with a small dot on the minimap. Coming up to one, its dot turns yellow and its name appears next to it. Corners without a well-known name show their official turn number. The circuits are simplified outlines, so a name marks the bend that stands for that part of the real track. The list is in `src/game/CornerNames.js`.

**Quick chat** (online rooms): fixed messages and emojis only, nothing typed, so there is nothing to moderate. Send them from the lobby, from the results screen, or during a race with the 💬 button or the number keys 1-8 (Good luck!, Ready!, Wait for me, Let's go!, GG, Nice race, Sorry!, Rematch?). Messages appear on the left with the sender's name in their car colour and fade after six seconds. A player can send one message every 1.5 seconds.

**Replay.** After the race, **Watch replay** on the results screen plays your final lap again, with every car, from the line crossing before your finish to just past the flag (if you did not finish, the last minute). It switches between trackside TV cameras that follow the cars past, and the chase camera; 2× speeds it up; Exit or Esc goes back to the results. It plays again from the start when it reaches the end. The race keeps the last 150 seconds of every car's movement (20 snapshots a second, a fixed amount of memory however long the race); nothing is uploaded. The code is `src/game/Replay.js`.

## Camera views

The game is drawn in 3D with two cameras: **chase** (behind the car, the default) and **cockpit**. Press **C** or the camera button during a race, or choose one in Settings. The choice is saved in the browser.

The camera only changes how the race is drawn. Physics, lap counting and multiplayer run on a flat 2D map of the circuit and are the same for everyone. The game needs WebGL; a browser without it shows a message instead of the race.

## What you need to do once: connect Supabase

Online play does not work until the site knows which Supabase project to use. Until then the game shows a setup message, and Practice Laps still works.

1. **Create a project.** Sign in at https://supabase.com, choose **New project**, pick any name and region, and wait for it to finish setting up. The free plan is enough.
2. **Get the project URL.** In the project, open **Project Settings → Data API** (or the **Connect** button). Copy the **Project URL**. It looks like `https://abcdefgh.supabase.co`.
3. **Get the public key.** Open **Project Settings → API Keys**. Copy the **publishable** key (`sb_publishable_...`). On older projects this is the **anon public** key. Do **not** copy the secret or service-role key.
4. **Configure the game.** Open [`src/supabase.config.js`](src/supabase.config.js) and paste both values:

   ```js
   export const SUPABASE_URL = 'https://abcdefgh.supabase.co';
   export const SUPABASE_ANON_KEY = 'sb_publishable_...';
   ```

   These two values are designed to be public, so committing them is fine. Commit and push; the site redeploys by itself.

   If you would rather not commit them, leave the file empty and add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as repository **variables** under **Settings → Secrets and variables → Actions → Variables**. The deploy workflow passes them to the build. They still end up in the published JavaScript, because a browser game has to know them.

5. **Create the database tables (optional).** The game runs on Realtime alone. If you also want the online lap records leaderboard and a record of rooms and race results, open the **SQL Editor** in Supabase, paste the contents of [`supabase/schema.sql`](supabase/schema.sql) and run it. Without the tables the game works the same; it just logs a note in the browser console that nothing was saved.
6. **Row Level Security.** `schema.sql` already enables RLS on both tables and adds policies that allow inserting and reading only. There is nothing else to switch on. Do not disable RLS on these tables.
7. **Realtime.** Broadcast and Presence need no per-table setup. Check one setting: **Realtime → Settings → Allow public access** must be on (it is by default). The game uses public channels named `f1mp:<room code>`.
8. **Test it.** Open the site in two different browsers, or on two devices. Create a room in one, join with the code in the other, press Ready in both, and start the race from the host.

### Free plan limits to know about

Each car sends 10 position updates per second, so a full room sends about 60 messages per second while racing. That fits within the free plan's realtime limits for one room at a time. Several full rooms racing at the same moment can exceed them; if cars start to stutter with many rooms open, that is the cause.

## Run it on your computer

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # automated tests (physics, laps, multiplayer protocol)
npm run build      # production build in dist/
```

**Local test mode.** Add `?local=1` to the address (for example `http://localhost:5173/?local=1`). Rooms then connect tabs of the same browser on the same device, with no Supabase. This is for trying the lobby and race flow only; it is not online play.

## Deploying to GitHub Pages

Deployment is automatic. Every push to `main` runs [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml), which runs the tests, builds the site and publishes it.

One setting has to be changed by hand the first time, because GitHub only lets the repository owner do it:

1. Open https://github.com/arfzxck/f1-multiplayer-racing/settings/pages
2. Under **Build and deployment → Source**, choose **GitHub Actions**.
3. Open the **Actions** tab and re-run the latest "Deploy to GitHub Pages" run if it failed before you changed the setting.

The site is built for the address `https://arfzxck.github.io/f1-multiplayer-racing/`. If you ever serve it from a different path or a custom domain, set the `VITE_BASE` variable for the build (for example `/` on a custom domain).

## How multiplayer works

There is no central game server and no room object stored anywhere.

- **A room is a realtime channel.** Its roster is the channel's presence list. A code is valid when someone is present on that channel.
- **The host is whoever joined first.** Every client works this out the same way from the roster, so when the host leaves, the next player becomes host without any hand-over.
- **Each player simulates only their own car** and broadcasts its position 10 times per second. Other cars are drawn slightly in the past and interpolated, so they move smoothly despite network delay.
- **The countdown is synchronised.** Each client measures the difference between its clock and the host's, and the host announces a start time. In tests, six clients whose clocks differed by up to 5 seconds got the green light within 35 ms of each other.
- **Disconnections and rejoining.** A racer who drops out (lost connection, page reloaded, tab closed, phone switched away) has 30 seconds to come back before being retired. While racing in a room the browser remembers the room and the player's id, so reloading the page, or opening the invite link again in the same browser, goes straight back into the room. The host (or, if the host is the one who dropped out, the new host) then sends the race back: the car stands where the others last saw it, with the laps and lap times it had done, and carries on from there (from a standstill, so dropping out always costs time). In Hard mode a pit stop the others saw is kept; in Extreme mode the car comes back on fresh tyres. A player who presses Leave is retired straight away, so nobody waits 30 seconds for them. Joining from another browser or device does not count as rejoining. After the winner finishes, everyone else has 30 seconds to finish.

## Security: what a browser-only game can and cannot guarantee

Every player runs the game code in their own browser and can modify it. With no server checking the physics, cheating cannot be made impossible. What this game does:

- **Results are not taken from the host or from the player claiming them.** Every client follows every other car through 24 timing sectors using the positions it receives, and only accepts a finish it has watched happen.
- **Laps need the whole circuit, in order, in the right direction.** Reversing over the line, driving the lap backwards or cutting across the infield earns nothing.
- **Impossible movement is ignored for lap credit.** A position jump faster than a car can travel is displayed but does not count.
- **Finish times are bounded.** A claimed time is only used if it matches what the observer saw, and can never be faster than physically possible.
- **A race in progress cannot be hijacked.** Only the host can start a race, messages from players who are not on the grid are ignored, and a host cannot end a race early.
- **All data from other players is validated and cleaned** before it is used or displayed (names, colours, numbers).
- **Only the public Supabase key is used.** The site refuses to start online play if a secret key is configured.

What it does not prevent:

- A player who modifies their own game can drive with altered physics that stay within plausible speeds (for example more grip). Other clients cannot tell.
- Anyone who knows a room code can join that room while it has free seats. Codes are random, and a room holds 6 players.
- Someone could flood a room with messages to disrupt it. Supabase rate limits apply, but there is no moderation.
- The optional database tables for rooms and race results accept inserts from anyone, within the size and format limits in `schema.sql`. Treat saved results as a casual record, not as proof. Lap records do the same until the `submit-lap` function is deployed and the table locked (see Lap records); after that a lap needs a believable path, though a carefully made-up one could still pass.

For a game between friends this is a reasonable level. Ranked or prize play would need a server that simulates the race itself.

## Project layout

```
src/
  main.js                 app wiring: screens, rooms, race events
  supabase.config.js      your Supabase URL and public key
  game/                   Track, Car, Physics, Collision, LapManager, Camera,
                          Renderer3D (chase and cockpit cameras),
                          Effects, Input, CarSprites, GameEngine
  multiplayer/            SupabaseClient, RoomManager, PlayerManager,
                          NetworkSync, RaceManager, LocalTransport
  ui/                     MainMenu, Lobby, HUD, Leaderboard, Results, Settings
  audio/AudioManager.js   synthesised engine, effects and music
  styles/                 main, menu, lobby, game
  utils/                  Constants, Helpers, Storage
supabase/schema.sql       optional tables and RLS policies
tests/                    automated tests (run with npm test)
.github/workflows/        GitHub Pages deployment
```

## Tuning

Car handling, boost, network rate and race timing are all constants in [`src/utils/Constants.js`](src/utils/Constants.js). Circuits are lists of corners in [`src/game/Tracks.js`](src/game/Tracks.js).
