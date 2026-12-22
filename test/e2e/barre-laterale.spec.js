const { test, expect } = require('../support/explora');

const item = (id, extra) => ({ id, preset: null, name: id, url: `https://${id}.test/`, enabled: true, width: 'medium', badge: true, icon: '', customIcon: false, ...extra });
const messengers = { railVisible: true, open: null, items: [item('chat'), item('forum')] };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const button = (rail, id) => rail.locator(`.messenger[data-id="${id}"]`);
// largeur de la page de l'onglet actif, réduite par la barre et le panneau
const width = (page) => page.evaluate(() => window.innerWidth);
const start = async (explora, options) => {
  const app = await explora({ messengers, ...options });
  return { app, rail: await app.page('messengers.html') };
};

test('WhatsApp et Discord par défaut, chacun dans sa session', async ({ explora }) => {
  const { app, rail } = await start(explora, { messengers: null });
  await expect(rail.locator('.messenger')).toHaveCount(2);
  await expect(button(rail, 'whatsapp')).toBeVisible();
  const whatsapp = await app.page('web.whatsapp.com');
  await whatsapp.evaluate(() => { document.cookie = 'compte=1; path=/'; });
  const tab = await app.goTo('https://web.whatsapp.com/onglet');
  expect(await tab.evaluate(() => document.cookie)).toBe('');
});

test('ouvrir, changer, fermer le panneau ; il rouvre au lancement', async ({ explora }) => {
  const { app, rail } = await start(explora);
  const page = await app.goTo('https://a.test/');
  const full = await width(page);
  await button(rail, 'chat').click();
  await expect(button(rail, 'chat')).toHaveClass(/open/);
  await expect.poll(() => width(page)).toBeLessThan(full);
  await button(rail, 'forum').click();
  await expect(button(rail, 'chat')).not.toHaveClass(/open/);
  await button(rail, 'forum').click();
  await expect.poll(() => width(page)).toBe(full);
  await button(rail, 'chat').click();
  await app.press('Control+W', 'chat.test'); // ferme le panneau, pas l'onglet
  await expect.poll(() => width(page)).toBe(full);
  expect((await app.state()).tabs).toHaveLength(1);
  await button(rail, 'forum').click();
  await expect(button(rail, 'forum')).toHaveClass(/open/);
  await app.close();
  const again = await explora({ dir: app.dir });
  await expect(button(await again.page('messengers.html'), 'forum')).toHaveClass(/open/);
});

test('badge de messages non lus d’après le titre', async ({ explora }) => {
  const { app, rail } = await start(explora, { messengers: { ...messengers, items: [item('chat'), item('forum'), item('musique', { badge: false })] } });
  const title = async (site, t) => (await app.page(`${site}.test`)).evaluate((v) => { document.title = v; }, t);
  await title('chat', '(3) Chat');
  await expect(button(rail, 'chat').locator('.badge')).toHaveText('3');
  await title('forum', '• Forum');
  await expect(button(rail, 'forum').locator('.badge')).toHaveClass(/dot/);
  await title('musique', 'Titre (2)');
  await title('chat', 'Chat');
  await expect(button(rail, 'chat').locator('.badge')).toBeHidden();
  await expect(button(rail, 'musique').locator('.badge')).toBeHidden();
});

test('les liens s’ouvrent dans un onglet', async ({ explora }) => {
  const { app, rail } = await start(explora);
  await button(rail, 'chat').click();
  await (await app.page('chat.test')).evaluate(() => { window.open('https://lien.test/'); });
  await app.expectActive('https://lien.test/');
});

test('clic droit : largeur, désactiver, se déconnecter, masquer', async ({ explora }) => {
  const { app, rail } = await start(explora);
  const page = await app.goTo('https://a.test/');
  const chat = await app.page('chat.test');
  await chat.evaluate(() => { localStorage.setItem('session', 'oui'); });
  const menu = (id, ...labels) => app.menu(() => button(rail, id).click({ button: 'right' }), ...labels);
  await button(rail, 'chat').click();
  await expect(button(rail, 'chat')).toHaveClass(/open/);
  await expect.poll(() => width(page)).toBeGreaterThan(0);
  const medium = await width(page);
  await menu('chat', 'Largeur du panneau', 'Étroit');
  await expect.poll(() => width(page)).toBeGreaterThan(medium);
  await app.answer({ response: 0 });
  await menu('chat', 'Se déconnecter');
  await expect.poll(() => chat.evaluate(() => localStorage.getItem('session')).catch(() => 'oui')).toBe(null);
  await menu('forum', 'Désactiver');
  await expect(button(rail, 'forum')).toHaveClass(/disabled/);
  await expect.poll(() => app.app.windows().some((w) => w.url().includes('forum.test'))).toBe(false);
  await menu('chat', 'Masquer');
  await expect.poll(() => app.json('messengers.json').railVisible).toBe(false);
  await app.press('Control+Shift+M');
  await expect.poll(() => app.json('messengers.json').railVisible).toBe(true);
});

test('réglages : ajouter, renommer, réordonner, retirer', async ({ explora, web }) => {
  web.routes['img.test/icone.png'] = (_e, send) => send('image/png', PNG);
  const { app, rail } = await start(explora);
  const page = await app.internal('settings');
  const names = () => rail.locator('.messenger').evaluateAll((l) => l.map((b) => b.title));
  await page.locator('#sidebar-catalog').getByText('Telegram').click();
  await expect.poll(names).toEqual(['chat', 'forum', 'Telegram']);

  await page.fill('#custom-url', 'pas une adresse');
  await page.locator('#sidebar-custom button').click();
  await expect(page.locator('#sidebar-add-status')).toContainText('invalide');
  await page.fill('#custom-name', 'Notes');
  await page.fill('#custom-url', 'notes.test');
  await page.fill('#custom-icon', 'https://img.test/icone.png');
  await page.locator('#sidebar-custom button').click();
  await expect(page.locator('#sidebar-add-status')).toContainText('ajouté');
  await expect.poll(names).toEqual(['chat', 'forum', 'Telegram', 'Notes']);
  await expect(rail.locator('.messenger').last().locator('img')).toHaveAttribute('src', /^data:image\/png/);
  await app.page('notes.test');

  const row = page.locator('.side-row').first();
  await row.locator('.move button').last().click();
  await expect.poll(names).toEqual(['forum', 'chat', 'Telegram', 'Notes']);
  await row.locator('input[type=text]').first().fill('Le forum');
  await row.locator('input[type=text]').first().press('Tab');
  await expect.poll(names).toEqual(['Le forum', 'chat', 'Telegram', 'Notes']);
  await row.locator('button.danger').click();
  await expect(page.locator('#sidebar-status')).toContainText('confirmer');
  await row.locator('button.danger').click();
  await expect.poll(names).toEqual(['chat', 'Telegram', 'Notes']);
  await page.locator('#sidebar-visible').uncheck();
  await expect.poll(() => app.json('messengers.json').railVisible).toBe(false);
});

test('notification d’une messagerie : le clic ouvre son panneau', async ({ explora }) => {
  const { app, rail } = await start(explora);
  const chat = await app.page('chat.test');
  expect(await chat.evaluate(() => Notification.requestPermission())).toBe('granted');
  await chat.evaluate(() => { new Notification('Alice', { body: 'Coucou' }).dispatchEvent(new Event('click')); });
  await expect(button(rail, 'chat')).toHaveClass(/open/);
});
