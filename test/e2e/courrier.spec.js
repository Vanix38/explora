const fs = require('fs');
const { test: base, expect } = require('../support/explora');
const { startMail, USER, PASSWORD } = require('../support/mail-server');

const alice = { name: 'Alice', address: 'alice@ami.test' };
const MESSAGES = [
  { from: alice, subject: 'Vacances', text: 'On part quand ?\nVoir https://plage.test/', cc: { name: '', address: 'bob@ami.test' } },
  { from: { name: 'Boutique', address: 'pub@boutique.test' }, subject: 'Promo', html: '<p>Soldes</p><img src="https://traceur.test/pixel.png"><script>document.title="pirate"</script>' },
  { from: alice, subject: 'Facture', text: 'Ci-joint.', attachment: { filename: 'facture.txt', content: 'total 42' } },
];

const test = base.extend({
  mail: async ({}, use) => {
    const mail = await startMail(MESSAGES);
    await use(mail);
    mail.close();
  },
  // Page Courrier avec le compte déjà ajouté par le formulaire
  courrier: async ({ explora, mail }, use) => {
    const app = await explora();
    const page = await app.internal('mail');
    await addAccount(page, mail);
    await expect(page.locator('#account-form')).toBeHidden();
    await expect(page.locator('.msg')).toHaveCount(3);
    await use({ app, page });
  },
});

async function addAccount(page, mail, password = PASSWORD) {
  await page.fill('#a-name', 'Vanix');
  await page.fill('#a-email', USER);
  await page.fill('#a-password', password);
  await expect(page.locator('#a-imap-host')).toHaveValue('imap.exemple.test'); // serveurs devinés
  for (const [kind, port] of [['imap', mail.imapPort], ['smtp', mail.smtpPort]]) {
    await page.fill(`#a-${kind}-host`, '127.0.0.1');
    await page.fill(`#a-${kind}-port`, String(port));
    await page.selectOption(`#a-${kind}-sec`, 'starttls');
  }
  await page.fill('#a-signature', 'Vanix, Explora');
  await page.click('#a-save');
}
const open = async (page, subject) => {
  await page.locator('.msg', { hasText: subject }).click();
  await expect(page.locator('#msg-subject')).toHaveText(subject);
};
const body = (page) => page.frameLocator('#msg-body').locator('body');

test('mot de passe refusé : message clair, compte non enregistré', async ({ explora, mail }) => {
  const app = await explora();
  const page = await app.internal('mail');
  await addAccount(page, mail, 'faux');
  await expect(page.locator('#a-status')).toContainText('refusé');
  expect(fs.existsSync(app.file('mail-accounts.json'))).toBe(false);
});

test('compte ajouté : dossiers, non-lus, mot de passe chiffré', async ({ courrier: { app, page } }) => {
  await expect(page.locator('.folder .fname')).toHaveText(['Boîte de réception', 'Envoyes', 'Corbeille', 'Projets']);
  await expect(page.locator('.msg .subject')).toHaveText(['Facture', 'Promo', 'Vacances']);
  await expect(page).toHaveTitle('(3) Courrier');
  expect(await app.appMenu()).toContain('Courrier (3 non lus)');
  const saved = fs.readFileSync(app.file('mail-accounts.json'), 'utf8');
  expect(saved).toContain(USER);
  expect(saved).not.toContain(PASSWORD);
  expect(JSON.stringify(await page.evaluate(() => window.customNav.mail.call('accounts')))).not.toMatch(/motdepasse|secret/);
});

test('le compte est retrouvé au lancement suivant', async ({ courrier, explora }) => {
  await courrier.app.close();
  const app = await explora({ dir: courrier.app.dir });
  await expect((await app.page('explora://mail/')).locator('.msg')).toHaveCount(3);
});

test('lire un message le marque lu, ses liens s’ouvrent dans un onglet', async ({ courrier: { app, page }, mail }) => {
  await open(page, 'Vacances');
  await expect(body(page)).toContainText('On part quand ?');
  await expect(page.locator('.msg.unseen')).toHaveCount(2);
  await expect.poll(() => mail.boxes.INBOX.messages[0].flags.has('\\Seen')).toBe(true);
  await body(page).locator('a').click();
  await app.expectActive('https://plage.test/');
});

test('message HTML : aucun script, images distantes bloquées jusqu’au clic', async ({ courrier: { page }, web }) => {
  const tracked = () => web.requests.filter((r) => r.host === 'traceur.test').length;
  await open(page, 'Promo');
  await expect(body(page)).toContainText('Soldes');
  await expect(page.locator('#remote-bar')).toBeVisible();
  await expect(page.frameLocator('#msg-body').locator('script')).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(tracked()).toBe(0);
  await page.click('#show-remote');
  await expect.poll(tracked).toBe(1);
  await expect(page).not.toHaveTitle('pirate');
});

test('pièces jointes : ouvrir, enregistrer', async ({ courrier: { app, page } }, info) => {
  await open(page, 'Facture');
  const att = page.locator('#attachments .att');
  await expect(att).toContainText('facture.txt');
  await att.getByRole('button', { name: 'Ouvrir' }).click();
  await expect.poll(() => app.app.evaluate(() => global.__test.opened.length)).toBe(1);
  const [opened] = await app.app.evaluate(() => global.__test.opened);
  expect(fs.readFileSync(opened, 'utf8')).toBe('total 42');
  const filePath = info.outputPath('copie.txt');
  await app.answer({ canceled: false, filePath });
  await att.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.locator('#toast')).toContainText('Enregistré');
  expect(fs.readFileSync(filePath, 'utf8')).toBe('total 42');
});

test('écrire un message avec pièce jointe', async ({ courrier: { app, page }, mail }, info) => {
  const file = info.outputPath('note.txt');
  fs.writeFileSync(file, 'bonjour');
  await page.click('#compose');
  await expect(page.locator('#c-body')).toHaveValue(/Vanix, Explora/);
  await page.fill('#c-subject', 'Salut');
  await page.click('#c-send');
  await expect(page.locator('#c-status')).toContainText('destinataire');
  await page.fill('#c-to', 'pas-une-adresse');
  await page.click('#c-send');
  await expect(page.locator('#c-status')).toContainText('invalide');
  await page.fill('#c-to', 'Alice <alice@ami.test>');
  await page.click('#c-show-cc');
  await page.fill('#c-bcc', 'cache@ami.test');
  await app.answer({ canceled: false, filePaths: [file] });
  await page.click('#c-attach');
  await expect(page.locator('#c-attachments')).toContainText('note.txt');
  await page.locator('#c-body').press('Control+Enter');
  await expect(page.locator('#toast')).toHaveText('Message envoyé.');
  expect(mail.sent).toHaveLength(1);
  expect(mail.sent[0].to).toEqual(['alice@ami.test', 'cache@ami.test']);
  expect(mail.sent[0].raw).toContain('Subject: Salut');
  expect(mail.sent[0].raw).toContain('note.txt');
  expect(mail.sent[0].raw).not.toContain('cache@ami.test'); // Cci invisible
  expect(mail.subjects('Envoyes')).toEqual(['Salut']);
});

test('répondre, répondre à tous, transférer', async ({ courrier: { page }, mail }) => {
  await open(page, 'Vacances');
  await page.click('#reply-all');
  await expect(page.locator('#c-to')).toHaveValue('Alice <alice@ami.test>');
  await expect(page.locator('#c-cc')).toHaveValue('bob@ami.test');
  await page.click('#compose-close');
  await page.click('#reply');
  await expect(page.locator('#c-subject')).toHaveValue('Re : Vacances');
  await expect(page.locator('#c-body')).toHaveValue(/> On part quand \?/);
  await page.click('#c-send');
  await expect(page.locator('#toast')).toHaveText('Message envoyé.');
  expect(mail.sent[0].raw).toContain('In-Reply-To: <m0@exemple.test>');
  expect(mail.boxes.INBOX.messages[0].flags.has('\\Answered')).toBe(true);
  await open(page, 'Facture');
  await page.click('#forward');
  await expect(page.locator('#c-attachments')).toContainText('facture.txt');
});

test('étoile, non lu, déplacer, supprimer, rechercher', async ({ courrier: { page }, mail }) => {
  const flags = () => [...mail.boxes.INBOX.messages[0].flags];
  await page.fill('#search', 'promo');
  await expect(page.locator('.msg .subject')).toHaveText(['Promo']);
  await page.press('#search', 'Escape');
  await expect(page.locator('.msg')).toHaveCount(3);
  await open(page, 'Vacances');
  await page.click('#toggle-star');
  await expect.poll(flags).toContain('\\Flagged');
  await page.click('#toggle-read');
  await expect.poll(flags).not.toContain('\\Seen');
  await page.selectOption('#move-to', 'Projets');
  await expect.poll(() => mail.subjects('Projets')).toEqual(['Vacances']);
  await open(page, 'Facture');
  await page.click('#delete');
  await expect.poll(() => mail.subjects('Corbeille')).toEqual(['Facture']);
  await expect(page.locator('.msg')).toHaveCount(1);
});

test('nouveau message : notification, clic = ouvre le message', async ({ courrier: { app, page }, mail }) => {
  await expect(page).toHaveTitle('(3) Courrier');
  await page.waitForTimeout(1500); // premier relevé fait
  await app.ui.locator('.tab').first().click();
  mail.deliver({ from: alice, subject: 'Urgent', text: 'Rappelle-moi' });
  const count = () => app.app.evaluate(() => global.__test.notifications.length);
  await expect.poll(count).toBe(1);
  expect(await app.app.evaluate(() => [global.__test.notifications[0].title, global.__test.notifications[0].body])).toEqual(['Alice', 'Urgent']);
  await app.app.evaluate(() => { global.__test.notifications[0].emit('click'); });
  await app.expectActive('explora://mail/');
  await expect(page.locator('#msg-subject')).toHaveText('Urgent');
});

test('supprimer le compte', async ({ courrier: { app, page } }) => {
  page.on('dialog', (d) => d.accept());
  await page.click('#manage-accounts');
  await page.locator('#account-list .danger').click();
  await expect(page.locator('#account-list li')).toHaveCount(0);
  expect(app.json('mail-accounts.json').accounts).toEqual([]);
});
