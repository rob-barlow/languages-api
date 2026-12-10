// Plays real 1v1 matches against the real Durable Object running under `wrangler dev`. Not part of `npm test`
// (it takes about 40 seconds, because the matches really last 30 seconds).
//
//   npm run test:game            the usual scenarios
//   npm run test:game -- --long  also the draw by sudden-death time-out (about 65 seconds)
//
// How it works without the real sign-in service: it starts a tiny fake "auth" server that publishes a test public key,
// starts the API pointed at it, and signs session cookies with the matching private key, exactly as the real auth
// service does. A temporary database is used, so nothing local is touched. Needs a free port 8798 and 8799.

import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SignJWT, exportJWK, generateKeyPair } from "jose";
import WebSocket from "ws";

const LONG = process.argv.includes("--long");
// --dump <file> also saves the messages of the "win by 5 ahead" match to <file> (JSON), so the browser code in
// language-learning-apps can be checked against what the server really sends.
const DUMP = process.argv.includes("--dump") ? process.argv[process.argv.indexOf("--dump") + 1] : null;
let dump = null;
const API_PORT = 8798;
const AUTH_PORT = 8799;
const API = `http://localhost:${API_PORT}`;
const WS_URL = `ws://localhost:${API_PORT}`;
const AUTH_URL = `http://localhost:${AUTH_PORT}`;
const ORIGIN = "http://localhost:5173"; // any localhost origin is allowed by ALLOWED_HOSTS=localhost
const wranglerBin = fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// ---------------------------------------------------------------- the fake auth service and session cookies
const { publicKey, privateKey } = await generateKeyPair("ES256");
const jwk = { ...(await exportJWK(publicKey)), kid: "test", alg: "ES256", use: "sig" };
const authServer = http
  .createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ keys: [jwk] })); // the only thing the API asks of it
  })
  .listen(AUTH_PORT);

async function player(sub, name = null) {
  const token = await new SignJWT({ use: "session", name })
    .setProtectedHeader({ alg: "ES256", kid: "test" })
    .setSubject(sub)
    .setIssuer(AUTH_URL)
    .setExpirationTime("1h")
    .sign(privateKey);
  return { sub, cookie: `session=${token}` };
}

// ---------------------------------------------------------------- start the API
const tmp = mkdtempSync(path.join(os.tmpdir(), "play-test-"));
let wrangler;
function stopEverything() {
  if (wrangler?.pid) {
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(wrangler.pid), "/T", "/F"]);
    else wrangler.kill();
  }
  authServer.close();
  try {
    rmSync(tmp, { recursive: true, force: true });
  } catch {} // Windows may still hold a file for a moment; the temp folder is harmless
}

async function startApi() {
  const node = process.execPath;
  const migrate = spawnSync(node, [wranglerBin, "d1", "migrations", "apply", "languages", "--local", "--persist-to", tmp], {
    encoding: "utf8", input: "y\n",
  });
  if (migrate.status !== 0) throw new Error("Could not prepare the temporary database:\n" + migrate.stdout + migrate.stderr);

  let log = "";
  wrangler = spawn(
    node,
    [wranglerBin, "dev", "--port", String(API_PORT), "--persist-to", tmp, "--var", `AUTH_URL:${AUTH_URL}`, "--var", "ALLOWED_HOSTS:localhost"],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  wrangler.stdout.on("data", d => (log += d));
  wrangler.stderr.on("data", d => (log += d));
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(`${API}/health`)).ok) return;
    } catch {}
    await sleep(500);
  }
  throw new Error("The API did not start:\n" + log);
}

// ---------------------------------------------------------------- tiny test kit
const results = [];
let failures = 0;
function scenario(name) {
  const lines = [];
  results.push({ name, lines });
  return (what, ok, detail = "") => {
    if (!ok) failures++;
    lines.push(`  ${ok ? "PASS" : "FAIL"} ${what}${ok ? "" : "  -> " + detail}`);
  };
}

async function post(path, who, body, origin = ORIGIN) {
  return fetch(API + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(origin && { Origin: origin }), ...(who && { Cookie: who.cookie }) },
    body: JSON.stringify(body ?? {}),
  });
}

const codes = {}; // tag -> match code, so the database can be checked afterwards

async function create(who, body = {}, tag) {
  const res = await post("/languages/fr/games", who, body);
  const { code } = await res.json();
  if (tag) codes[tag] = code;
  return code;
}

// A connected player: collects every message, and lets a test wait for the next one of a kind.
function connect(code, who, { origin = ORIGIN, lang = "fr" } = {}) {
  const ws = new WebSocket(`${WS_URL}/games/${code}/ws?lang=${lang}`, { headers: { Cookie: who.cookie, Origin: origin } });
  const inbox = []; // messages not yet read by next()
  const log = []; // every message, in order (for --dump)
  const client = {
    inbox,
    log,
    closed: null,
    send: message => ws.send(JSON.stringify(message)),
    // The next not-yet-read message of this type (or throws after `ms`).
    async next(type, ms = 6000) {
      const until = Date.now() + ms;
      while (Date.now() < until) {
        const i = inbox.findIndex(m => m.type === type);
        if (i >= 0) return inbox.splice(i, 1)[0];
        await sleep(15);
      }
      throw new Error(`no "${type}" message within ${ms} ms; got ${JSON.stringify(inbox.map(m => m.type))}`);
    },
    async untilClosed(ms = 9000) {
      const until = Date.now() + ms;
      while (!client.closed && Date.now() < until) await sleep(15);
      return client.closed;
    },
    close: () => ws.close(),
  };
  ws.on("message", data => {
    const message = { ...JSON.parse(data), at: Date.now() };
    inbox.push(message);
    log.push(message);
  });
  ws.on("close", (code, reason) => (client.closed = { code, reason: reason.toString(), at: Date.now() }));
  ws.on("error", () => {});
  return client;
}

// Handshakes that the server refuses outright (401 / 403) never become WebSockets; report their status.
function refusedStatus(code, who, origin, query = "") {
  return new Promise(resolve => {
    const headers = { ...(who && { Cookie: who.cookie }), ...(origin && { Origin: origin }) };
    const ws = new WebSocket(`${WS_URL}/games/${code}/ws${query}`, { headers });
    ws.on("unexpected-response", (req, res) => resolve(res.statusCode));
    ws.on("open", () => resolve("opened"));
    ws.on("error", () => {});
  });
}

// Waits until the match's clock starts (the `start` message carries the server's times).
const untilStart = start => sleep(Math.max(0, start.startAt - start.serverNow - (Date.now() - start.at)) + 80);
const untilTime = (start, offsetMs) => sleep(Math.max(0, start.endsAt + offsetMs - start.serverNow - (Date.now() - start.at)));
// Both players say they are ready (the race starts when the second one does).
const readyUp = (...clients) => clients.forEach(client => client.send({ type: "ready", ready: true }));
const answer = (client, n, correct) => client.send({ type: "answer", n, correct });

// ---------------------------------------------------------------- scenarios
async function checks() {
  const ok = scenario("Who may create and join");
  const [host, guest, third, other, french] = await Promise.all([player("host"), player("guest"), player("third"), player("other"), player("french")]);
  // (each host here has only one match open: starting a second one would cancel the first, see "One match per host")

  ok("creating without signing in: 401", (await post("/languages/fr/games", null, {})).status === 401);
  ok("creating from another site: 403", (await post("/languages/fr/games", host, {}, "https://evil.example")).status === 403);
  ok("a bad verb pool: 400", (await post("/languages/fr/games", host, { bands: [7] })).status === 400);
  ok("an unknown language: 404", (await post("/languages/xx/games", host, {})).status === 404);
  const code = await create(host, { bands: [100] }, "unplayed");
  ok("a match code is six safe characters", /^[A-HJKMNP-Z2-9]{6}$/.test(code), code);
  ok("a bad direction: 400", (await post("/languages/fr/games", host, { dir: "sideways" })).status === 400);
  const reversedCode = await create(other, { dir: "en-fr" });
  ok("the default pool works too", /^[A-HJKMNP-Z2-9]{6}$/.test(reversedCode));
  const reversed = connect(reversedCode, other);
  const reversedHello = await reversed.next("hello");
  ok("a match made English -> language says so in its settings", reversedHello.settings.dir === "en-fr", JSON.stringify(reversedHello.settings));
  reversed.close();

  ok("the socket without signing in: 401", (await refusedStatus(code, null, ORIGIN)) === 401);
  ok("the socket from another site: 403", (await refusedStatus(code, host, "https://evil.example")) === 403);
  ok("the socket with no Origin at all: 403", (await refusedStatus(code, host, null)) === 403);
  ok("a code that cannot exist: 404", (await refusedStatus("BAD", host, ORIGIN)) === 404);

  ok("a made-up language: 404", (await refusedStatus(code, host, ORIGIN, "?lang=xx")) === 404);

  // Someone on the wrong language's site is turned away without taking the guest seat.
  const frenchMatch = await create(french); // its own match: the guest seat gets taken below
  const wrongSite = connect(frenchMatch, guest, { lang: "es" });
  const wrongMsg = await wrongSite.next("error");
  ok("a visitor on another language's site is told which language it is, then closed", wrongMsg.lang === "fr" && (await wrongSite.untilClosed())?.code === 4003, JSON.stringify(wrongMsg));
  const rightSite = connect(frenchMatch, guest);
  ok("and they can still join from the right site afterwards (the seat was not taken)", (await rightSite.next("hello")).you === 2);
  rightSite.close();

  const nobody = connect("AAAAAA", host);
  const msg = await nobody.next("error");
  ok("a code nobody created: told so, then closed", /no such match/.test(msg.message) && (await nobody.untilClosed())?.code === 4003, JSON.stringify(msg));

  const first = connect(code.toLowerCase(), host); // codes are not case sensitive
  const hello = await first.next("hello");
  ok("the host is seat 1, waiting, with the settings and a default name", hello.you === 1 && hello.phase === "waiting" && JSON.stringify(hello.settings.bands) === "[100]" && hello.settings.dir === "fr-en" && hello.names[0] === "Player 1" && hello.names[1] === null, JSON.stringify(hello));
  first.close();

  const named = await player("named", "rob@private.example"); // the account name must never be shown
  const c2 = await create(named);
  const h2 = await connect(c2, named).next("hello");
  ok("the account name or email is never shown", h2.names[0] === "Player 1", JSON.stringify(h2.names));
}

async function leadWin() {
  const ok = scenario("A win by 5 ahead (also: too fast, too early, full match, reconnecting)");
  const [host, guest, third] = await Promise.all([player("lh"), player("lg"), player("lt")]);
  const code = await create(host, {}, "lead");
  const h = connect(code, host);
  await h.next("hello");
  const g = connect(code, guest);
  const gHello = await g.next("hello");
  ok("the guest is seat 2 and sees both names", gHello.you === 2 && gHello.names.join() === "Player 1,Player 2", JSON.stringify(gHello));
  ok("the host is told someone joined", (await h.next("joined")).names[1] === "Player 2");
  readyUp(h, g);
  const hs = await h.next("start");
  const gs = await g.next("start");
  ok("both get the same 120 cards and times", hs.cards.length === 120 && JSON.stringify(hs.cards) === JSON.stringify(gs.cards) && hs.startAt === gs.startAt && hs.endsAt - hs.startAt === 30000, `${hs.cards.length}`);
  ok("the countdown is about 3 seconds", hs.startAt - hs.serverNow >= 2900 && hs.startAt - hs.serverNow <= 3100, String(hs.startAt - hs.serverNow));

  answer(h, 0, true); // before the clock starts
  ok("an answer before the start is refused", /not started/.test((await h.next("error")).message));

  const third1 = connect(code, third);
  const turnedAway = await third1.next("error");
  ok("a third person is turned away, then closed", /full/.test(turnedAway.message) && (await third1.untilClosed())?.code === 4003, JSON.stringify(turnedAway));

  await untilStart(hs);
  answer(h, 0, true);
  answer(h, 1, true); // straight away
  const tooFast = await h.next("error");
  ok("a second answer inside 500 ms is refused, and says which card is next", /Too fast/.test(tooFast.message) && tooFast.next === 1, JSON.stringify(tooFast));
  const s1 = await h.next("score");
  ok("the first answer scored for the host (1-0), and the guest saw it as 0-1", s1.you === 1 && s1.them === 0 && (await g.next("score")).them === 1, JSON.stringify(s1));

  // the host refreshes: a second connection takes over the seat
  const h2 = connect(code, host);
  ok("the old tab is closed with 'opened somewhere else'", (await h.untilClosed())?.code === 4000);
  const back = await h2.next("hello");
  ok("the reconnect catches up: playing, on card 1, 1-0, the same times", back.phase === "playing" && back.next === 1 && back.scores.you === 1 && back.scores.them === 0 && back.startAt === hs.startAt && back.cards.length === 120, JSON.stringify({ ...back, cards: "..." }));

  for (let n = 1; n <= 4; n++) {
    await sleep(600);
    answer(h2, n, true);
    await h2.next("score");
  }
  const end = await h2.next("end");
  const gEnd = await g.next("end");
  ok("5 ahead ends it for the host: win by lead, 5-0", end.result === "win" && end.reason === "lead" && end.you === 5 && end.them === 0, JSON.stringify(end));
  ok("the guest sees the same result as a loss", gEnd.result === "lose" && gEnd.reason === "lead" && gEnd.you === 0 && gEnd.them === 5, JSON.stringify(gEnd));

  if (DUMP) dump = { host: [...h.log, ...h2.log], guest: g.log }; // real traffic, for checking the browser code against
  answer(g, 0, true);
  ok("answers after the end are refused", /not in progress/.test((await g.next("error")).message));
  const late = connect(code, guest);
  const lateHello = await late.next("hello");
  ok("coming back after the end shows the result", lateHello.phase === "finished" && lateHello.result === "lose" && lateHello.reason === "lead", JSON.stringify({ ...lateHello, cards: "..." }));
}

async function timeWin() {
  const ok = scenario("A win on time (host 1, guest 0, wrong answers cost nothing)");
  const [host, guest] = await Promise.all([player("th"), player("tg")]);
  const code = await create(host, {}, "time");
  const h = connect(code, host);
  await h.next("hello");
  const g = connect(code, guest);
  await g.next("hello");
  readyUp(h, g);
  const start = await h.next("start");
  await g.next("start");
  await untilStart(start);
  answer(h, 0, true);
  answer(g, 0, false);
  await sleep(600);
  answer(g, 1, false);
  const end = await h.next("end", 40000);
  ok("host wins on time, 1-0", end.result === "win" && end.reason === "time" && end.you === 1 && end.them === 0, JSON.stringify(end));
  ok("it ended about 30 seconds after the start, not before", Math.abs(end.at - (start.at - start.serverNow + start.endsAt)) < 1500, String(end.at - (start.at - start.serverNow + start.endsAt)));
  ok("the guest loses; their wrong answers changed nothing", (await g.next("end")).result === "lose");
}

async function suddenDeath() {
  const ok = scenario("Level at 30 seconds: sudden death, next correct answer wins");
  const [host, guest] = await Promise.all([player("sh"), player("sg")]);
  const code = await create(host, {}, "sudden");
  const h = connect(code, host);
  await h.next("hello");
  const g = connect(code, guest);
  await g.next("hello");
  readyUp(h, g);
  const start = await h.next("start");
  await g.next("start");
  await untilStart(start);
  answer(h, 0, true);
  answer(g, 0, true);
  await untilTime(start, 600);
  const over = await h.next("overtime", 5000);
  ok("both are told sudden death began, with its deadline 30 s later", over.endsAt === start.endsAt + 30000 && (await g.next("overtime")).endsAt === over.endsAt, JSON.stringify(over));
  answer(h, 1, false);
  await h.next("score");
  await sleep(700);
  answer(g, 1, true);
  const end = await g.next("end");
  ok("the guest wins by the first correct answer in sudden death", end.result === "win" && end.reason === "sudden_death", JSON.stringify(end));
  ok("and the host loses", (await h.next("end")).result === "lose");
}

async function drawByTimeOut() {
  const ok = scenario("Sudden death with nobody scoring is a draw (--long)");
  const [host, guest] = await Promise.all([player("dh"), player("dg")]);
  const code = await create(host, {}, "draw");
  const h = connect(code, host);
  await h.next("hello");
  const g = connect(code, guest);
  await g.next("hello");
  readyUp(h, g);
  const start = await h.next("start");
  await g.next("start");
  const end = await h.next("end", 70000);
  ok("a draw after 60 seconds in all", end.result === "draw" && end.reason === "sudden_death" && end.you === 0, JSON.stringify(end));
  ok("the guest sees a draw too", (await g.next("end")).result === "draw");
}

// Ready-up before the race, and the rematch after it (the same button, the same flags).
async function readyAndRematch() {
  const ok = scenario("Ready-up and rematch");
  const [host, guest] = await Promise.all([player("rh"), player("rg")]);
  const code = await create(host, {}, "rematch");
  const h = connect(code, host);
  const hHello = await h.next("hello");
  ok("hello says nobody is ready yet", hHello.ready.you === false && hHello.ready.them === false, JSON.stringify(hHello.ready));
  const g = connect(code, guest);
  await g.next("hello");
  await h.next("joined");
  const [hHist, gHist] = [await h.next("history"), await g.next("history")];
  ok("both are told their record against each other when the second arrives: 0-0 the first time",
    [hHist, gHist].every(m => m.you === 0 && m.them === 0 && m.draws === 0), JSON.stringify([hHist, gHist]));

  h.send({ type: "ready", ready: true });
  const hr = await h.next("ready");
  const gr = await g.next("ready");
  ok("one ready: each sees it from their own side", hr.you === true && hr.them === false && gr.you === false && gr.them === true, JSON.stringify([hr, gr]));
  await sleep(700);
  ok("and nothing starts with only one of them ready", !h.inbox.some(m => m.type === "start") && !g.inbox.some(m => m.type === "start"));

  h.send({ type: "ready", ready: false });
  ok("changing your mind is seen by the other", (await g.next("ready")).them === false);
  await h.next("ready");

  // a player who leaves is no longer ready
  g.send({ type: "ready", ready: true });
  await h.next("ready");
  g.close();
  const gone = await h.next("ready");
  ok("someone who disconnects is not ready any more", gone.them === false, JSON.stringify(gone));
  const g2 = connect(code, guest);
  const back = await g2.next("hello");
  ok("and is not ready when they come back", back.ready.you === false, JSON.stringify(back.ready));
  ok("and is told the record again, just them", (await g2.next("history")).you === 0);

  readyUp(h, g2);
  const first = await h.next("start");
  await g2.next("start");
  await untilStart(first);
  for (let n = 0; n < 5; n++) {
    answer(h, n, true);
    await h.next("score");
    await sleep(600);
  }
  const firstEnd = await h.next("end");
  ok("the first race ends as usual", firstEnd.result === "win");
  ok("the end carries each player's right/wrong per card (and nothing typed): the host got 5 right, the guest none",
    JSON.stringify(firstEnd.answers) === JSON.stringify({ you: [true, true, true, true, true], them: [] }), JSON.stringify(firstEnd.answers));
  await g2.next("end");
  const [hAfter, gAfter] = [await h.next("history"), await g2.next("history")];
  ok("once the result is written both see the new record, each from their own side: host 1-0",
    hAfter.you === 1 && hAfter.them === 0 && gAfter.you === 0 && gAfter.them === 1, JSON.stringify([hAfter, gAfter]));

  // the same button now means "rematch"
  h.send({ type: "ready", ready: true });
  const hw = await h.next("ready");
  const gw = await g2.next("ready");
  ok("a rematch request is shown to the other player", hw.you === true && gw.them === true, JSON.stringify([hw, gw]));
  await sleep(500);
  ok("nothing starts until both want it", !h.inbox.some(m => m.type === "start"));
  g2.send({ type: "ready", ready: true });
  const second = await h.next("start");
  await g2.next("start");
  ok("both wanting a rematch starts a new race: new times, 120 cards, in the same room",
    second.cards.length === 120 && second.startAt > first.startAt && second.startAt - second.serverNow >= 2900, JSON.stringify({ ...second, cards: "..." }));
  await untilStart(second);
  for (let n = 0; n < 5; n++) {
    answer(g2, n, true);
    await g2.next("score");
    await sleep(600);
  }
  const end = await g2.next("end");
  ok("the rematch has its own result: the scores started from 0 and the guest won", end.result === "win" && end.you === 5 && end.them === 0, JSON.stringify(end));
  await h.next("end");
  const [hFinal, gFinal] = [await h.next("history"), await g2.next("history")];
  ok("after the rematch the record is 1-1", hFinal.you === 1 && hFinal.them === 1 && gFinal.you === 1 && gFinal.them === 1, JSON.stringify([hFinal, gFinal]));
}

// Clicking Leave during a race forfeits it: the other player is told and wins.
async function leaving() {
  const ok = scenario("Leaving a race");
  const [host, guest] = await Promise.all([player("fh"), player("fg")]);
  const code = await create(host, {}, "forfeit");
  const h = connect(code, host);
  await h.next("hello");
  const g = connect(code, guest);
  await g.next("hello");
  await h.next("joined");
  h.send({ type: "leave" });
  await sleep(400);
  ok("leaving before the race has started changes nothing", !h.inbox.some(m => m.type === "end") && !g.inbox.some(m => m.type === "end"));
  readyUp(h, g);
  const start = await h.next("start");
  await g.next("start");
  await untilStart(start);
  answer(g, 0, true);
  await g.next("score");
  await h.next("score");
  g.send({ type: "leave" });
  const hEnd = await h.next("end");
  ok("the other player is told they won, by forfeit, with the scores as they were",
    hEnd.result === "win" && hEnd.reason === "forfeit" && hEnd.you === 0 && hEnd.them === 1, JSON.stringify(hEnd));
  const gEnd = await g.next("end");
  ok("and the leaver's own screen would say they lost", gEnd.result === "lose" && gEnd.reason === "forfeit", JSON.stringify(gEnd));
  ok("the room closes for both at once (no rematch), without an error message over the result",
    (await h.untilClosed())?.code === 1000 && (await g.untilClosed())?.code === 1000 && !h.inbox.some(m => m.type === "error") && !g.inbox.some(m => m.type === "error"));
  const again = connect(code, host);
  ok("and the match is gone", /no such match/.test((await again.next("error")).message));
}

// One unfinished match per host: starting a new one closes the old one for everybody in it.
async function onePerHost() {
  const ok = scenario("One match per host");
  const [host, guest, hostB, hostC] = await Promise.all([player("oh"), player("og"), player("ohb"), player("ohc")]);

  const first = await create(host, {}, "cancelled");
  const h1 = connect(first, host);
  await h1.next("hello");
  const g1 = connect(first, guest);
  await g1.next("hello");

  const second = await create(host, {}, "replacement");
  ok("a new match is created as usual", /^[A-HJKMNP-Z2-9]{6}$/.test(second) && second !== first, second);
  const told = await h1.next("error");
  const guestTold = await g1.next("error");
  ok("the host and the guest are both told it was cancelled", /cancelled/.test(told.message) && /cancelled/.test(guestTold.message), JSON.stringify([told, guestTold]));
  // The message is instant; the close frame can take about 10 s to be reported by the local dev server, so wait for both together.
  const [hostClosed, guestClosed] = await Promise.all([h1.untilClosed(20000), g1.untilClosed(20000)]);
  ok("and both connections are closed normally", hostClosed?.code === 1000 && guestClosed?.code === 1000, JSON.stringify([hostClosed, guestClosed]));
  const again = connect(first, host);
  ok("the old code is gone", /no such match/.test((await again.next("error")).message));
  const h2 = connect(second, host);
  ok("the new match works", (await h2.next("hello")).you === 1);
  h2.close();

  // Being a guest somewhere else does not count: hostB's match survives hostC (its guest) creating their own.
  const bMatch = await create(hostB, {}, "guest-elsewhere");
  const b = connect(bMatch, hostB);
  await b.next("hello");
  const c = connect(bMatch, hostC);
  ok("a guest takes seat 2", (await c.next("hello")).you === 2);
  await create(hostC);
  await sleep(500);
  const check = connect(bMatch, hostB);
  ok("creating a match while a guest elsewhere leaves that match alone", (await check.next("hello")).you === 1);
  ok("and the guest's seat is still open to them", (await connect(bMatch, hostC).next("hello")).you === 2);
}

// The host pressed Back to change the settings: the match is closed, unless a guest has already joined.
async function withdrawing() {
  const ok = scenario("The host closes a match before anyone joins");
  const [host, guest, other] = await Promise.all([player("wh"), player("wg"), player("wo")]);
  const drop = (code, who) =>
    fetch(`${API}/games/${code}`, { method: "DELETE", headers: { Origin: ORIGIN, ...(who && { Cookie: who.cookie }) } });

  const code = await create(host);
  const h = connect(code, host);
  await h.next("hello");
  ok("someone else cannot close it, but is not told whether it exists", (await drop(code, other)).status === 200);
  ok("so it is still there", (await fetch(`${API}/games/${code}`, { headers: { Origin: ORIGIN, Cookie: other.cookie } })).status === 200);
  ok("the host closes it", (await drop(code, host)).status === 200);
  ok("and the code leads nowhere", (await fetch(`${API}/games/${code}`, { headers: { Origin: ORIGIN, Cookie: other.cookie } })).status === 404);
  ok("closing it again is harmless", (await drop(code, host)).status === 200);
  ok("signed out: 401", (await drop(code, null)).status === 401);

  const joined = await create(host);
  const h2 = connect(joined, host);
  await h2.next("hello");
  const g2 = connect(joined, guest);
  await g2.next("hello");
  ok("once a guest has joined it cannot be closed this way: 409", (await drop(joined, host)).status === 409);
  ok("and the match is still there", (await fetch(`${API}/games/${joined}`, { headers: { Origin: ORIGIN, Cookie: other.cookie } })).status === 200);
}

// The join box checks a typed code before anyone leaves their screen.
async function findMatch() {
  const ok = scenario("Finding a match by its code");
  const who = await player("finder");
  const find = (code, user = who, origin = ORIGIN) =>
    fetch(`${API}/games/${code}`, { headers: { ...(origin && { Origin: origin }), ...(user && { Cookie: user.cookie }) } });
  const code = await create(await player("finder-host"), {}, "find");
  ok("an existing match is found", (await find(code)).status === 200);
  ok("in any letter case", (await find(code.toLowerCase())).status === 200);
  const missing = await find("ZZZZZZ");
  ok("a code nobody made: 404 Match not found", missing.status === 404 && (await missing.json()).error === "Match not found.");
  ok("a code that cannot be one: 404 too", (await find("nope")).status === 404);
  ok("signed out: 401", (await find(code, null)).status === 401);
}

// Reports of wrongly marked answers go through the real Worker and the real migration.
async function reports() {
  const ok = scenario("Answer reports");
  const who = await player("reporter");
  const body = { verb: "aller", mode: "meaning", dir: "fr-en", typed: "Travel" };
  ok("signed out: 401", (await post("/languages/fr/reports", null, body)).status === 401);
  ok("from another site: 403", (await post("/languages/fr/reports", who, body, "https://evil.example")).status === 403);
  ok("a bad body: 400", (await post("/languages/fr/reports", who, { ...body, dir: undefined })).status === 400);
  ok("a report is accepted", (await post("/languages/fr/reports", who, body)).status === 200);
  ok("and so is the same report again", (await post("/languages/fr/reports", who, { ...body, typed: " travel " })).status === 200);
  ok("a conjugation report is accepted", (await post("/languages/fr/reports", who, { verb: "être", mode: "conj", tense: "present", person: 1, typed: "tu es là" })).status === 200);
}

// What the matches left in the games table (read straight from the temporary database).
async function recordedResults() {
  const ok = scenario("Results are in the games table");
  await sleep(1000); // the last write follows the last message by a moment
  const query = spawnSync(
    process.execPath,
    [wranglerBin, "d1", "execute", "languages", "--local", "--persist-to", tmp, "--json", "--command",
      "SELECT code, status, host_sub, guest_sub, host_correct, guest_correct, winner, reason, ended_at FROM games"],
    { encoding: "utf8" },
  );
  if (query.status !== 0) return ok("could read the games table", false, query.stdout + query.stderr);
  const rows = Object.fromEntries(JSON.parse(query.stdout)[0].results.map(r => [r.code, r]));
  const game = tag => rows[codes[tag]] ?? {};
  const same = (actual, expected) => JSON.stringify(actual) === JSON.stringify(expected);

  const unplayed = game("unplayed");
  ok("a match nobody joined is still open, with no guest", unplayed.status === "open" && unplayed.guest_sub === null && unplayed.host_sub === "host", JSON.stringify(unplayed));
  const cancelled = game("cancelled");
  ok("the cancelled match is expired and keeps its guest", same([cancelled.status, cancelled.guest_sub, cancelled.winner], ["expired", "og", null]) && cancelled.ended_at > 0, JSON.stringify(cancelled));
  ok("its replacement is open", game("replacement").status === "open", JSON.stringify(game("replacement")));
  ok("a match its guest started elsewhere did not cancel it", game("guest-elsewhere").status === "open", JSON.stringify(game("guest-elsewhere")));
  const lead = game("lead");
  ok("win by 5 ahead: host, 5-0, reason lead", same([lead.status, lead.host_sub, lead.guest_sub, lead.host_correct, lead.guest_correct, lead.winner, lead.reason], ["finished", "lh", "lg", 5, 0, "host", "lead"]) && lead.ended_at > 0, JSON.stringify(lead));
  const time = game("time");
  ok("win on time: host, 1-0, reason time", same([time.status, time.host_correct, time.guest_correct, time.winner, time.reason], ["finished", 1, 0, "host", "time"]), JSON.stringify(time));
  const sudden = game("sudden");
  ok("sudden death: the guest wins on the first correct answer, 2-1", same([sudden.status, sudden.host_correct, sudden.guest_correct, sudden.winner, sudden.reason], ["finished", 1, 2, "guest", "sudden_death"]), JSON.stringify(sudden));
  const gamesQuery = spawnSync(
    process.execPath,
    [wranglerBin, "d1", "execute", "languages", "--local", "--persist-to", tmp, "--json", "--command",
      `SELECT status, host_correct, guest_correct, winner FROM games WHERE code = '${codes.rematch}' ORDER BY created_at`],
    { encoding: "utf8" },
  );
  const rematchRows = gamesQuery.status === 0 ? JSON.parse(gamesQuery.stdout)[0].results : null;
  ok("a rematch is its own game: two rows for the code, each with its own result", same(rematchRows, [
    { status: "finished", host_correct: 5, guest_correct: 0, winner: "host" },
    { status: "finished", host_correct: 0, guest_correct: 5, winner: "guest" },
  ]), JSON.stringify(rematchRows) + gamesQuery.stderr);
  const forfeited = game("forfeit");
  ok("a forfeit is recorded: guest led 1-0 but left, so the host wins by forfeit",
    same([forfeited.status, forfeited.host_correct, forfeited.guest_correct, forfeited.winner, forfeited.reason], ["finished", 0, 1, "host", "forfeit"]), JSON.stringify(forfeited));
  const reportQuery = spawnSync(
    process.execPath,
    [wranglerBin, "d1", "execute", "languages", "--local", "--persist-to", tmp, "--json", "--command",
      "SELECT verb, mode, dir, tense, person, typed, status FROM answer_reports ORDER BY id"],
    { encoding: "utf8" },
  );
  const reportRows = reportQuery.status === 0 ? JSON.parse(reportQuery.stdout)[0].results : null;
  ok("the reports are stored cleaned, once each", same(reportRows, [
    { verb: "aller", mode: "meaning", dir: "fr-en", tense: null, person: null, typed: "travel", status: "new" },
    { verb: "être", mode: "conj", dir: null, tense: "present", person: 1, typed: "tu es là", status: "new" },
  ]), JSON.stringify(reportRows) + reportQuery.stderr);
  if (LONG) {
    const draw = game("draw");
    ok("the draw: 0-0, winner draw", same([draw.status, draw.host_correct, draw.guest_correct, draw.winner, draw.reason], ["finished", 0, 0, "draw", "sudden_death"]), JSON.stringify(draw));
  }
}

// ---------------------------------------------------------------- run
let exitCode = 1;
try {
  await startApi();
  await checks();
  await onePerHost();
  await findMatch();
  await withdrawing();
  await reports();
  await Promise.all([leadWin(), timeWin(), suddenDeath(), readyAndRematch(), leaving(), ...(LONG ? [drawByTimeOut()] : [])]);
  await recordedResults();
} catch (err) {
  failures++;
  console.log("\nThe run stopped early:", err.message);
} finally {
  for (const { name, lines } of results) console.log(`\n${name}\n${lines.join("\n")}`);
  if (DUMP && dump) writeFileSync(DUMP, JSON.stringify(dump, null, 1));
  console.log(`\n${failures ? failures + " failed" : "all passed"}`);
  exitCode = failures ? 1 : 0;
  stopEverything();
}
process.exit(exitCode);
