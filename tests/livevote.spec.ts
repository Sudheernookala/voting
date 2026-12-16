import { test, expect, devices, type Browser, type Page } from '@playwright/test';
import qrcode from 'qrcode-generator';

// End-to-end tests against the local Firebase emulator, using the real security rules.
// Run: npm run test:e2e

const phone = devices['iPhone 13'];

async function newPage(browser: Browser, mobile = false) {
  const ctx = await browser.newContext(mobile ? phone : { viewport: { width: 1280, height: 1000 } });
  return ctx.newPage();
}

/** Signs in as a Google user through the auth emulator (no real Google account needed). */
async function signInGoogle(page: Page, email: string) {
  await page.goto('/');
  await page.waitForFunction(() => (window as any).__livevote?.auth.currentUser);
  await page.evaluate(async email => {
    const { auth, authLib } = (window as any).__livevote;
    await authLib.signInWithCredential(auth, authLib.GoogleAuthProvider.credential(JSON.stringify({ sub: email, email, email_verified: true })));
  }, email);
  await page.reload();
}

/** Runs a raw database operation as the current user. Returns 'OK' or 'DENIED'. */
function tryDb(page: Page, fn: string, arg: unknown = null): Promise<string> {
  return page.evaluate(async ([fn, arg]) => {
    const { auth, db, dbLib: d } = (window as any).__livevote;
    const uid = auth.currentUser.uid;
    try { await new Function('d', 'db', 'uid', 'arg', `return (${fn})(d, db, uid, arg)`)(d, db, uid, arg); return 'OK'; }
    catch { return 'DENIED'; }
  }, [fn, arg] as const);
}

async function hostCreatesMeeting(browser: Browser, title: string, { allowAnon = false } = {}) {
  const host = await newPage(browser);
  await signInGoogle(host, 'host@example.com');
  await host.fill('#mtitle', title);
  if (allowAnon) await host.check('#mAllowAnon');
  await host.click('#createForm button');
  await host.waitForURL(/host=/);
  return { host, code: new URL(host.url()).searchParams.get('host')! };
}

async function addCategory(host: Page, title: string, options: string, multi = 1) {
  await host.fill('#ctitle', title);
  await host.fill('#opt', options);
  await host.click('#addOpt');
  await host.selectOption('#cmulti', String(multi));
  await host.click('[data-open="1"]');
  await expect(host.locator('h2', { hasText: title })).toBeVisible();
}

async function joinAs(browser: Browser, code: string, name: string | null) {
  const p = await newPage(browser, true);
  await p.goto(`/?join=${code}`);
  if (name) await p.fill('#vname', name); else await p.check('#vanon');
  await p.click('#nameForm button');
  await expect(p.getByText(/Hi/)).toBeVisible();
  return p;
}

const card = (p: Page, title: string) => p.locator('.card', { has: p.locator('h2', { hasText: title }) });

async function vote(p: Page, category: string, picks: string[]) {
  const c = card(p, category);
  for (const label of picks) await c.locator('.option', { hasText: label }).click();
  await c.locator('[data-submit]').click();
  await expect(c.getByText('is recorded')).toBeVisible();
}

test('only listed hosts can create meetings', async ({ browser }) => {
  const visitor = await newPage(browser);
  await visitor.goto('/');
  await expect(visitor.getByText('Join a vote')).toBeVisible();
  await expect(visitor.locator('#createForm')).toHaveCount(0);
  await visitor.waitForFunction(() => (window as any).__livevote?.auth.currentUser);
  const create = `(d, db) => d.update(d.ref(db, '/'), { 'hostSecrets/ZZZZZ2': 'k'.repeat(32), 'meetings/ZZZZZ2/info': { title: 'x', createdAt: 1 } })`;
  expect(await tryDb(visitor, create)).toBe('DENIED');
  expect(await tryDb(visitor, `(d, db) => d.set(d.ref(db, 'admins/me@x,com'), true)`)).toBe('DENIED');

  const outsider = await newPage(browser);
  await signInGoogle(outsider, 'stranger@example.com');
  await expect(outsider.getByText('Not allowed to host')).toBeVisible();
  expect(await tryDb(outsider, create)).toBe('DENIED');

  const { host } = await hostCreatesMeeting(browser, 'Access test');
  await expect(host.getByText('No voting categories yet')).toBeVisible();
});

test('voting: single, multiple choice and anonymous, then reveal the winner', async ({ browser }) => {
  const { host, code } = await hostCreatesMeeting(browser, 'Awards Night', { allowAnon: true });
  await addCategory(host, 'Best Speaker', 'Kiran, Priya, John');
  await addCategory(host, 'Best Team Players', 'Asha, Ravi, Meena, Tom', 2);
  await expect(host.getByText('Multiple choice: up to 2 per person')).toBeVisible();

  const asha = await joinAs(browser, code, 'Asha');
  const ravi = await joinAs(browser, code, 'Ravi');
  const anon = await joinAs(browser, code, null);
  await expect(anon.getByText('voting anonymously')).toBeVisible();

  await vote(asha, 'Best Speaker', ['Priya']);
  await vote(ravi, 'Best Speaker', ['Priya']);
  await vote(anon, 'Best Speaker', ['Kiran']);

  // multiple choice: a third pick is refused
  const c = card(asha, 'Best Team Players');
  await c.locator('.option', { hasText: 'Ravi' }).click();
  await c.locator('.option', { hasText: 'Meena' }).click();
  await c.locator('.option', { hasText: 'Tom' }).click();
  await expect(asha.getByText('You can choose up to 2')).toBeVisible();
  await c.locator('[data-submit]').click();
  await expect(c.getByText('Your vote for Ravi, Meena is recorded')).toBeVisible();

  // host results
  const speaker = card(host, 'Best Speaker');
  await expect(speaker.getByText('3 votes received out of 3 joined')).toBeVisible();
  await expect(speaker.getByText('Leading: Priya with 2 votes')).toBeVisible();
  await speaker.getByText('Verify: who voted for whom').click();
  const priyaRow = speaker.locator('.voter-list li', { hasText: 'Priya:' });
  await expect(priyaRow).toContainText('Asha');
  await expect(priyaRow).toContainText('Ravi');
  await expect(speaker.locator('.voter-list li', { hasText: 'Kiran:' })).toContainText('1 anonymous');

  // ----- attacks from a participant -----
  const catIds = await host.evaluate(() => [...document.querySelectorAll('[data-reveal]')].map(b => (b as HTMLElement).dataset.reveal));
  const speakerId = await speaker.locator('[data-reveal]').getAttribute('data-reveal');
  const base = `meetings/${code}`;
  expect(await tryDb(asha, `(d, db, uid, a) => d.set(d.ref(db, a + '/ballots/' + uid + '/' + '${speakerId}'), 'x')`, base)).toBe('DENIED'); // vote twice
  expect(await tryDb(asha, `(d, db, uid, a) => d.get(d.ref(db, a + '/ballots'))`, base)).toBe('DENIED'); // read everyone's votes
  expect(await tryDb(asha, `(d, db, uid, a) => d.update(d.ref(db, a + '/categories/${speakerId}'), { status: 'closed', reveal: { at: 1, winners: [], votes: 0, voters: 0 } })`, base)).toBe('DENIED'); // fake a reveal
  expect(catIds.length).toBe(2);
  await expect(asha.locator('main')).toBeVisible(); // a rejected fake reveal must not crash the page

  // ----- reveal the winner -----
  host.once('dialog', d => d.accept());
  await speaker.locator('[data-reveal]').click();
  const revealedAt = Date.now();
  // every screen shows the countdown at the same time, then the winner
  await Promise.all([host, asha, anon].map(p => expect(p.locator('.reveal').getByText('And the winner is…')).toBeVisible()));
  await Promise.all([host, asha, anon].map(p => expect(p.locator('.reveal .reveal-name')).toHaveText('Priya', { timeout: 8000 })));
  await expect(asha.locator('.reveal').getByText('2 votes · 3 voters took part')).toBeVisible();
  await asha.locator('.reveal').getByRole('button', { name: 'Close' }).click();
  await expect(asha.locator('.card', { hasText: 'Best Speaker' }).getByText('Winner: Priya')).toBeVisible(); // stays on the closed card
  await expect(speaker.getByText('Winner revealed')).toBeVisible();

  // a participant who opens the page later only sees the result, not the animation
  const late = await joinAs(browser, code, 'Late Larry');
  await late.waitForTimeout(1000);
  if (Date.now() - revealedAt > 30_000) await expect(late.locator('.reveal')).toHaveCount(0);
  await expect(late.locator('.card', { hasText: 'Best Speaker' }).getByText('Winner: Priya')).toBeVisible();
});

test('reveal shows a tie', async ({ browser }) => {
  const { host, code } = await hostCreatesMeeting(browser, 'Tie test');
  await addCategory(host, 'Best Idea', 'Alpha, Beta');
  const a = await joinAs(browser, code, 'A');
  const b = await joinAs(browser, code, 'B');
  await vote(a, 'Best Idea', ['Alpha']);
  await vote(b, 'Best Idea', ['Beta']);
  host.once('dialog', d => d.accept());
  await card(host, 'Best Idea').locator('[data-reveal]').click();
  await expect(a.locator('.reveal').getByText("It's a tie!")).toBeVisible({ timeout: 8000 });
  await expect(a.locator('.reveal .reveal-name')).toHaveText('Alpha & Beta');
});

test('feedback: answer, thank-you, host deletes', async ({ browser }) => {
  const { host, code } = await hostCreatesMeeting(browser, 'Feedback test');
  const p = await joinAs(browser, code, 'Asha');
  await host.fill('#fbQ', 'How was it?');
  await host.click('#fbOpen');
  await expect(p.locator('#fbOverlay')).toBeVisible();
  await p.click('[data-star="4"]');
  await p.fill('#fbText', 'Great session');
  await p.click('#fbSend');
  await expect(p.getByText('Thank you!')).toBeVisible();
  await expect(host.getByText('Great session')).toBeVisible();
  expect(await tryDb(p, `(d, db, uid, a) => d.get(d.ref(db, a + '/feedback/round')).then(s => d.remove(d.ref(db, a + '/responses/' + s.val())))`, `meetings/${code}`)).toBe('DENIED');
  host.once('dialog', d => d.accept());
  await host.locator('[data-del-vid]').click();
  await expect(host.getByText('No feedback yet.')).toBeVisible();
});

test('host sees past meetings and can delete them', async ({ browser }) => {
  const { host, code } = await hostCreatesMeeting(browser, 'Quarterly Review');
  await host.goto('/');
  const item = host.locator('#myMeetings li', { hasText: 'Quarterly Review' });
  await expect(item).toContainText('deletes in 30 days');
  host.once('dialog', d => d.accept());
  await item.locator(`[data-del="${code}"]`).click();
  await expect(item).toHaveCount(0);
});

test('top 2: host sees 1st and 2nd, reveal announces 2nd then 1st', async ({ browser }) => {
  const { host, code } = await hostCreatesMeeting(browser, 'Top two');
  await addCategory(host, 'Best Players', 'Asha, Ravi, Meena, Tom', 2);
  const v = [];
  for (const n of ['V1', 'V2', 'V3']) v.push(await joinAs(browser, code, n));
  await vote(v[0], 'Best Players', ['Asha', 'Ravi']);   // Asha 3, Ravi 2, Meena 1
  await vote(v[1], 'Best Players', ['Asha', 'Ravi']);
  await vote(v[2], 'Best Players', ['Asha', 'Meena']);

  const c = card(host, 'Best Players');
  await expect(c.locator('.podium-box')).toContainText('1st: Asha');
  await expect(c.locator('.podium-box')).toContainText('2nd: Ravi');
  await expect(c.locator('.podium-box')).not.toContainText('Meena');
  await expect(c.locator('[data-reveal]')).toHaveText(/Reveal top 2/);

  // a participant can't publish a fake ranking
  const id = await c.locator('[data-reveal]').getAttribute('data-reveal');
  expect(await tryDb(v[0], `(d, db, uid, a) => d.update(d.ref(db, a), { status: 'closed', reveal: { at: 1, winners: ['x'], votes: 9, voters: 9, places: [{ place: 1, ids: ['x'], votes: 9 }] } })`,
    `meetings/${code}/categories/${id}`)).toBe('DENIED');

  host.once('dialog', d => d.accept());
  await c.locator('[data-reveal]').click();
  const p = v[0];
  await expect(p.locator('.reveal')).toContainText('And the top 2 are…');
  await expect(p.locator('.reveal')).toContainText('2nd place', { timeout: 6000 });
  await expect(p.locator('.reveal .reveal-name')).toHaveText('Ravi');
  await expect(p.locator('.reveal .reveal-name')).toHaveText('Asha', { timeout: 6000 }); // winner comes last
  await expect(p.locator('.reveal .podium')).toContainText('2nd: Ravi');
  await p.locator('.reveal').getByRole('button', { name: 'Close' }).click();
  const closed = p.locator('.card', { hasText: 'Best Players' });
  await expect(closed).toContainText('1st: Asha');
  await expect(closed).toContainText('2nd: Ravi');
});

test('top 2 with a tie for 2nd shows both as 2nd', async ({ browser }) => {
  const { host, code } = await hostCreatesMeeting(browser, 'Tie for second');
  await addCategory(host, 'Best Ideas', 'Alpha, Beta, Gamma', 2);
  const a = await joinAs(browser, code, 'A');
  const b = await joinAs(browser, code, 'B');
  await vote(a, 'Best Ideas', ['Alpha', 'Beta']);   // Alpha 2, Beta 1, Gamma 1
  await vote(b, 'Best Ideas', ['Alpha', 'Gamma']);
  const box = card(host, 'Best Ideas').locator('.podium-box');
  await expect(box).toContainText('1st: Alpha');
  await expect(box).toContainText(/2nd: (Beta & Gamma|Gamma & Beta)/);
  await expect(box).toContainText('1 vote each (tie)');
});

test('install app: button on Android/desktop, instructions on iPhone', async ({ browser }) => {
  const desktop = await newPage(browser);
  await desktop.goto('/');
  await expect(desktop.getByText('Join a vote')).toBeVisible();
  await expect(desktop.locator('#installApp')).toHaveCount(0); // nothing until the browser says it's installable
  // simulate Chrome's "can be installed" event
  await desktop.evaluate(() => {
    const e = new Event('beforeinstallprompt') as Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
    e.prompt = async () => { (window as any).__prompted = true; };
    e.userChoice = Promise.resolve({ outcome: 'accepted' });
    window.dispatchEvent(e);
  });
  await desktop.click('#installApp');
  expect(await desktop.evaluate(() => (window as any).__prompted)).toBe(true);
  await expect(desktop.locator('#installApp')).toHaveCount(0);

  const iphone = await newPage(browser, true);
  await iphone.goto('/');
  await expect(iphone.getByText('Add to Home Screen')).toBeVisible();
});

// ---------- QR scanner ----------

/** Replaces the camera with a fake video that shows a QR code for `text` (or makes the camera fail). */
async function fakeCamera(page: Page, text: string | null) {
  let dataUrl = '';
  if (text) { const q = qrcode(0, 'M'); q.addData(text); q.make(); dataUrl = q.createDataURL(8, 4); }
  await page.addInitScript(([dataUrl]) => {
    navigator.mediaDevices.getUserMedia = async () => {
      if (!dataUrl) throw new DOMException('denied', 'NotAllowedError');
      const img = new Image(); img.src = dataUrl; await img.decode();
      const c = document.createElement('canvas'); c.width = 640; c.height = 480;
      const ctx = c.getContext('2d')!;
      const draw = () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 640, 480); ctx.drawImage(img, 170, 90, 300, 300); requestAnimationFrame(draw); };
      draw();
      return c.captureStream(15);
    };
  }, [dataUrl]);
}

test('scan QR code to join: valid code opens the meeting', async ({ browser }) => {
  const { code } = await hostCreatesMeeting(browser, 'Scan test');
  const p = await newPage(browser, true);
  await fakeCamera(p, `https://sudheernookala.github.io/voting/?join=${code}`);
  await p.goto('/');
  await p.click('#scanQr');
  await expect(p.locator('#vname')).toBeVisible({ timeout: 10000 }); // landed on the join screen
  expect(new URL(p.url()).searchParams.get('join')).toBe(code);
  await expect(p.getByText('Scan test')).toBeVisible();
});

test('scan QR code: other websites are refused, blocked camera explains itself', async ({ browser }) => {
  const p = await newPage(browser, true);
  await fakeCamera(p, 'https://evil.example.com/login');
  await p.goto('/');
  await p.click('#scanQr');
  await expect(p.locator('#scanHint')).toHaveText(/isn’t a LiveVote QR code/, { timeout: 10000 });
  expect(new URL(p.url()).hostname).toBe('127.0.0.1'); // stayed in the app
  await p.click('#scanClose');
  await expect(p.locator('.scanner')).toHaveCount(0);

  const q = await newPage(browser, true);
  await fakeCamera(q, null);
  await q.goto('/');
  await q.click('#scanQr');
  await expect(q.getByText('Camera access is blocked')).toBeVisible();
});

test('names are mandatory unless the host allows anonymous voting', async ({ browser }) => {
  const { host, code } = await hostCreatesMeeting(browser, 'Names required'); // anonymous off by default
  await expect(host.locator('#allowAnon')).not.toBeChecked();

  const p = await newPage(browser, true);
  await p.goto(`/?join=${code}`);
  await expect(p.locator('#vname')).toBeVisible();
  await expect(p.locator('#vanon')).toHaveCount(0);            // no anonymous option
  await p.click('#nameForm button');                           // empty name
  await expect(p.getByText('Please enter your name.')).toBeVisible();
  await p.fill('#vname', '    ');                              // spaces only
  await p.click('#nameForm button');
  await expect(p.getByText('Please enter your name.')).toBeVisible();
  await expect(p.getByText(/Hi/)).toHaveCount(0);              // still on the name screen

  // bypassing the screen doesn't work either
  const base = `meetings/${code}`;
  expect(await tryDb(p, `(d, db, uid, a) => d.set(d.ref(db, a + '/voters/' + uid), { name: 'Anonymous', anon: true, joinedAt: 1 })`, base)).toBe('DENIED');
  expect(await tryDb(p, `(d, db, uid, a) => d.set(d.ref(db, a + '/voters/' + uid), { name: '   ', joinedAt: 1 })`, base)).toBe('DENIED');
  expect(await tryDb(p, `(d, db, uid, a) => d.set(d.ref(db, a + '/settings/allowAnon'), true)`, base)).toBe('DENIED'); // only the host may change it

  // host switches anonymous on: the option appears live on the participant's screen
  await host.check('#allowAnon');
  await expect(p.locator('#vanon')).toBeVisible();
  await p.check('#vanon');
  await p.click('#nameForm button');
  await expect(p.getByText('voting anonymously')).toBeVisible();

  // host switches it off again: new participants must give a name
  await host.uncheck('#allowAnon');
  const q = await newPage(browser, true);
  await q.goto(`/?join=${code}`);
  await expect(q.locator('#vname')).toBeVisible();
  await expect(q.locator('#vanon')).toHaveCount(0);
  await q.fill('#vname', 'Ravi');
  await q.click('#nameForm button');
  await expect(q.getByText('Hi, Ravi')).toBeVisible();
});

test("announce (host's choice) is separate: own countdown, doesn't touch voting or the reveal", async ({ browser }) => {
  const { host, code } = await hostCreatesMeeting(browser, 'Jury awards');
  await addCategory(host, 'Best Speaker', 'Kiran, Priya, John');
  const a = await joinAs(browser, code, 'Asha');
  const b = await joinAs(browser, code, 'Ravi');
  await vote(a, 'Best Speaker', ['Priya']);
  await vote(b, 'Best Speaker', ['Priya']);

  const c = card(host, 'Best Speaker');
  await c.locator('[data-announce]').click();
  await c.locator('.announce-opt', { hasText: 'Kiran' }).click();
  let warning = '';
  host.once('dialog', d => { warning = d.message(); d.accept(); });
  await c.locator('[data-announce-go]').click();
  await expect.poll(() => warning).toContain('The voting leader is Priya');

  // countdown then the chosen name on every screen, no vote numbers
  await expect(a.locator('.reveal.announce')).toContainText('నా పేరు…');            // default text during the countdown
  await expect(a.locator('.reveal.announce .reveal-name')).toHaveText('Kiran', { timeout: 8000 });
  await expect(a.locator('.reveal.announce .announce-heading')).toHaveText('నా పేరు'); // shown at the top
  // order on screen: text, then picture, then the name
  expect(await a.locator('.reveal.announce .reveal-step > *').evaluateAll(els => els.slice(0, 3).map(e => e.className))).toEqual(
    ['reveal-lead announce-heading top', 'reveal-photo', 'reveal-name']);
  await expect(a.locator('.reveal.announce')).not.toContainText('Best Speaker');      // the category title isn't shown
  const photo = a.locator('.reveal.announce img.reveal-photo');
  await expect(photo).toBeVisible();                                         // baby girl picture instead of the cup
  expect(await photo.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true); // image actually loaded
  await expect(a.locator('.reveal.announce')).not.toContainText('vote');
  await a.locator('.reveal').getByRole('button', { name: 'Close' }).click();
  await expect(a.locator('#announcements')).toContainText('Best Speaker: Kiran');

  // nothing else changed: still live, same results, no "Winner revealed"
  await expect(c.locator('.badge.open')).toBeVisible();
  await expect(c.getByText('Leading: Priya with 2 votes')).toBeVisible();
  await expect(c.getByText('Winner revealed')).toHaveCount(0);
  await expect(c.locator('.winner.announced')).toContainText('Announced: Kiran');

  // the normal reveal still works exactly as before and shows the vote winner
  await host.locator('.reveal').getByRole('button', { name: 'Close' }).click({ timeout: 8000 });
  host.once('dialog', d => d.accept());
  await c.locator('[data-reveal]').click();
  await expect(a.locator('.reveal:not(.announce) .reveal-name')).toHaveText('Priya', { timeout: 8000 });
  await expect(a.locator('.reveal:not(.announce)')).toContainText('2 votes · 2 voters took part');
  await expect(a.locator('.reveal:not(.announce) .reveal-trophy')).toHaveText('🏆'); // the normal reveal keeps its cup

  // a participant can't announce
  const id = await c.locator('[data-announce]').getAttribute('data-announce');
  expect(await tryDb(b, `(d, db, uid, a) => d.set(d.ref(db, a), { at: 1, winner: 'x' })`, `meetings/${code}/categories/${id}/announce`)).toBe('DENIED');
});

test('announce works for a category that was never opened for voting', async ({ browser }) => {
  const { host, code } = await hostCreatesMeeting(browser, 'Special mention');
  await host.fill('#ctitle', 'Lifetime Achievement');
  await host.fill('#opt', 'Meena, Tom');
  await host.click('#addOpt');
  await host.click('[data-open="0"]');                      // draft
  const p = await joinAs(browser, code, 'Asha');
  const c = card(host, 'Lifetime Achievement');
  await c.locator('[data-announce]').click();
  await c.locator('.announce-opt', { hasText: 'Meena' }).click();
  await c.locator('.ann-heading').fill('Our little princess is');                   // host's own text
  host.once('dialog', d => d.accept());
  await c.locator('[data-announce-go]').click();
  await expect(p.locator('.reveal.announce')).toContainText('Our little princess is…');
  await expect(p.locator('.reveal.announce .reveal-name')).toHaveText('Meena', { timeout: 8000 });
  await expect(p.locator('.reveal.announce .announce-heading')).toHaveText('Our little princess is');
  await p.locator('.reveal').getByRole('button', { name: 'Close' }).click();
  await expect(p.locator('#announcements')).toContainText('Lifetime Achievement: Meena');
  await expect(c.locator('.badge.draft')).toBeVisible();   // still a draft: voting untouched
});
