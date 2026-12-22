const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { fresh, FakeWindow } = require('../support/electron-stub');

let tabs;
let win;
beforeEach(() => {
  const { TabManager } = fresh('tabs');
  win = new FakeWindow([1200, 800]);
  tabs = new TabManager(win, { topOffset: 80, getHomeUrl: () => 'explora://home/' });
});
const open = (n) => Array.from({ length: n }, (_, i) => tabs.create(`https://site${i + 1}.fr/`));

test('fermer un onglet active son voisin, fermer le dernier en rouvre un', () => {
  const [a, b, c] = open(3);
  tabs.activate(b);
  tabs.close(b);
  assert.equal(tabs.activeId, c);
  tabs.close(c);
  assert.equal(tabs.activeId, a);
  tabs.close(a);
  assert.equal(tabs.order.length, 1);
  assert.equal(tabs.active().url, 'explora://home/');
});

test('un site ne peut pas ouvrir une page interne', () => {
  tabs.create('https://a.fr/');
  const wc = tabs.active().view.webContents;
  assert.deepEqual(wc.windowOpenHandler({ url: 'explora://settings/' }), { action: 'deny' });
  assert.equal(tabs.order.length, 1);
  let blocked = false;
  wc.emit('will-frame-navigate', { url: 'explora://settings/', isMainFrame: true, preventDefault: () => { blocked = true; } });
  assert.ok(blocked);
  wc.windowOpenHandler({ url: 'https://b.fr/' });
  assert.equal(tabs.order.length, 2);
});

test('les onglets d’un groupe restent côte à côte', () => {
  const [a, b, c, d] = open(4);
  const g = tabs.createGroup([a, c], { title: 'Travail' });
  assert.deepEqual(tabs.order, [a, c, b, d]);
  tabs.addToGroup([d], g);
  assert.deepEqual(tabs.order, [a, c, d, b]);
  tabs.removeFromGroup([a]);
  assert.deepEqual(tabs.order, [c, d, a, b]);
  tabs.updateGroup(g, { title: '  Perso ', color: 'fluo' });
  assert.equal(tabs.groups.get(g).title, 'Perso');
  assert.equal(tabs.groups.get(g).color, 'grey');
  tabs.closeGroup(g);
  assert.deepEqual(tabs.order, [a, b]);
  assert.equal(tabs.groups.size, 0);
});

test('replier un groupe quitte ses onglets, en activer un le déplie', () => {
  const [a, b, c] = open(3);
  const g = tabs.createGroup([a, b]);
  tabs.activate(a);
  tabs.toggleGroupCollapsed(g);
  assert.equal(tabs.activeId, c);
  assert.equal(tabs.isVisible(a), false);
  tabs.activate(b);
  assert.equal(tabs.groups.get(g).collapsed, false);
});

test('dissocier un groupe garde les onglets', () => {
  const [a, b] = open(2);
  tabs.ungroup(tabs.createGroup([a, b]));
  assert.equal(tabs.order.length, 2);
  assert.equal(tabs.tabs.get(a).groupId, null);
});

test('écran partagé : 4 panneaux au plus, répartis sur la largeur', () => {
  const ids = open(5);
  tabs.activate(ids[0]);
  assert.ok(tabs.splitWith(ids[1]));
  assert.ok(tabs.splitWith(ids[2]));
  assert.ok(tabs.splitWith(ids[3]));
  assert.equal(tabs.canSplitWith(ids[4]), false);
  assert.equal(tabs.splitWith(ids[4]), false);
  const { panes, dividers } = tabs.splitLayout;
  assert.equal(panes.length, 4);
  assert.equal(dividers.length, 3);
  assert.equal(panes[3].x + panes[3].width, 1198);
  assert.ok(panes.every((p) => Math.abs(p.width - panes[0].width) <= 2));
  tabs.unsplit();
  assert.equal(tabs.splitLayout, null);
  assert.equal(tabs.order.length, 5);
});

test('écran partagé : redimensionner, égaliser, inverser, retirer', () => {
  const [a, b] = open(2);
  tabs.activate(a);
  tabs.splitWith(b);
  const drag = (x, type = 'mouseMove') => tabs.onResizeMouse({ preventDefault() {} }, { type, x, button: 'left' }, 0);
  tabs.startResize(0);
  drag(300);
  assert.ok(Math.abs(tabs.splitLayout.panes[0].width - 294) <= 1);
  drag(5);
  assert.equal(tabs.splitLayout.panes[0].width, 200, 'largeur minimale');
  drag(5, 'mouseUp');
  drag(600);
  assert.equal(tabs.splitLayout.panes[0].width, 200, 'le glissement est terminé');
  tabs.resetSplitSizes();
  assert.ok(Math.abs(tabs.splitLayout.panes[0].width - tabs.splitLayout.panes[1].width) <= 1);
  tabs.swapSplit();
  assert.deepEqual(tabs.order, [b, a]);
  tabs.close(b);
  assert.equal(tabs.activeId, a);
  assert.equal(tabs.splits.length, 0);
});

test('un écran partagé change de groupe en entier', () => {
  const [a, b, c] = open(3);
  tabs.splitWith(b, a);
  const g = tabs.createGroup([a]);
  assert.equal(tabs.tabs.get(b).groupId, g);
  assert.equal(tabs.tabs.get(c).groupId, null);
});

test('session enregistrée : onglets, groupes et écrans partagés', () => {
  const [a, b, c] = open(3);
  tabs.createGroup([c], { title: 'G', color: 'red' });
  tabs.splitWith(b, a);
  assert.deepEqual(tabs.snapshot(), {
    tabs: [{ url: 'https://site1.fr/', query: null }, { url: 'https://site2.fr/', query: null }, { url: 'https://site3.fr/', query: null, group: 0 }],
    groups: [{ title: 'G', color: 'red', collapsed: false }],
    active: 1,
    splits: [{ tabs: [0, 1], sizes: [0.5, 0.5] }],
  });
});
