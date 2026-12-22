// Petit serveur de messagerie local : juste assez d'IMAP pour Explora (dossiers,
// liste, lecture, drapeaux, déplacement, recherche, IDLE) et un vrai SMTP
// (smtp-server). Les sujets et noms doivent rester en ASCII.
const net = require('net');
const { SMTPServer } = require('smtp-server');
const { listen } = require('./web');

const USER = 'vanix@exemple.test';
const PASSWORD = 'motdepasse42';
const q = (s) => (s ? `"${s}"` : 'NIL');
const person = ({ name, address }) => { const [box, host] = address.split('@'); return `((${q(name)} NIL ${q(box)} ${q(host)}))`; };

function buildMessage({ from, subject, text, html, attachment, cc }, n) {
  const date = new Date(Date.UTC(2026, 0, 1, 10, n)).toUTCString().replace('GMT', '+0000');
  const me = { name: '', address: USER };
  const id = `<m${n}@exemple.test>`;
  const head = [`From: ${from.name} <${from.address}>`, `To: ${USER}`, ...(cc ? [`Cc: ${cc.address}`] : []), `Subject: ${subject}`, `Date: ${date}`, `Message-ID: ${id}`, 'MIME-Version: 1.0'];
  const type = html ? 'html' : 'plain';
  const content = html || text;
  const part = [`Content-Type: text/${type}; charset=utf-8`, '', content];
  const structure = `("TEXT" "${type.toUpperCase()}" ("CHARSET" "utf-8") NIL NIL "8BIT" ${Buffer.byteLength(content)} 1 NIL NIL NIL NIL)`;
  let raw = [...head, ...part].join('\r\n');
  let body = structure;
  if (attachment) {
    const data = Buffer.from(attachment.content).toString('base64');
    raw = [...head, 'Content-Type: multipart/mixed; boundary=X', '', '--X', ...part, '--X',
      `Content-Type: application/octet-stream; name="${attachment.filename}"`, 'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename="${attachment.filename}"`, '', data, '--X--', ''].join('\r\n');
    body = `(${structure}("APPLICATION" "OCTET-STREAM" ("NAME" ${q(attachment.filename)}) NIL NIL "BASE64" ${data.length} NIL ("ATTACHMENT" ("FILENAME" ${q(attachment.filename)})) NIL NIL) "MIXED" ("BOUNDARY" "X") NIL NIL NIL)`;
  }
  const f = person(from);
  const envelope = `(${q(date)} ${q(subject)} ${f} ${f} ${f} ${person(me)} ${cc ? person(cc) : 'NIL'} NIL NIL ${q(id)})`;
  return { subject, from: from.address, raw, envelope, body, flags: new Set() };
}

async function startMail(messages) {
  let uid = 0;
  const folder = (use, list = []) => ({ use, messages: list, uidNext: 1000 });
  const boxes = {
    INBOX: folder(''), Envoyes: folder('\\Sent'), Corbeille: folder('\\Trash'), Projets: folder(''),
  };
  const add = (box, msg) => { msg.uid = ++uid; boxes[box].messages.push(msg); for (const b of Object.values(boxes)) b.uidNext = uid + 1; };
  messages.forEach((m, i) => add('INBOX', buildMessage(m, i)));

  const connections = new Set();
  const imap = net.createServer((socket) => {
    const conn = { socket, box: null };
    connections.add(conn);
    socket.on('close', () => connections.delete(conn));
    socket.on('error', () => {});
    const send = (line) => socket.write(`${line}\r\n`);
    const caps = 'IMAP4rev1 IDLE MOVE UIDPLUS SPECIAL-USE';
    const unquote = (s) => s.replace(/^"|"$/g, '');
    const inRange = (range, n, max) => range.split(',').some((r) => {
      const [a, b = a] = r.split(':').map((x) => (x === '*' ? max : Number(x)));
      return n >= Math.min(a, b) && n <= Math.max(a, b);
    });

    function command(line, literal) {
      if (conn.idle) { // DONE
        send(`${conn.idle} OK fini`);
        conn.idle = null;
        return;
      }
      let [, tag, name, args] = /^(\S+) (\S+) ?(.*)$/s.exec(line);
      name = name.toUpperCase();
      const byUid = name === 'UID';
      if (byUid) {
        [, name, args] = /^(\S+) ?(.*)$/s.exec(args);
        name = name.toUpperCase();
      }
      const box = boxes[conn.box];
      const list = box?.messages || [];
      // messages visés par le premier argument
      const pick = () => {
        const range = args.split(' ')[0];
        const max = byUid ? Math.max(0, ...list.map((m) => m.uid)) : list.length;
        return list.map((m, i) => ({ m, seq: i + 1 })).filter(({ m, seq }) => inRange(range, byUid ? m.uid : seq, max));
      };
      const remove = (picked) => {
        for (const { seq } of [...picked].reverse()) {
          send(`* ${seq} EXPUNGE`);
          list.splice(seq - 1, 1);
        }
      };
      const ok = (extra = '') => send(`${tag} OK ${extra}fait`);
      switch (name) {
        case 'CAPABILITY': send(`* CAPABILITY ${caps}`); return ok();
        case 'LOGIN': {
          const good = args.split(' ').map(unquote).join(' ') === `${USER} ${PASSWORD}`;
          return good ? ok(`[CAPABILITY ${caps}] `) : send(`${tag} NO [AUTHENTICATIONFAILED] refuse`);
        }
        case 'LIST':
          if (args === '"" ""') { send('* LIST (\\Noselect) "/" ""'); return ok(); } // préfixe des dossiers
          for (const [n, b] of Object.entries(boxes)) send(`* LIST (${['\\HasNoChildren', b.use].filter(Boolean).join(' ')}) "/" "${n}"`);
          return ok();
        case 'LSUB':
          for (const n of Object.keys(boxes)) send(`* LSUB () "/" "${n}"`);
          return ok();
        case 'STATUS': {
          const n = unquote(args.split(' ')[0]);
          const b = boxes[n];
          send(`* STATUS "${n}" (MESSAGES ${b.messages.length} UNSEEN ${b.messages.filter((m) => !m.flags.has('\\Seen')).length} UIDNEXT ${b.uidNext} UIDVALIDITY 1)`);
          return ok();
        }
        case 'SELECT': case 'EXAMINE': {
          conn.box = unquote(args.split(' ')[0]);
          const b = boxes[conn.box];
          send('* FLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft)');
          send('* OK [PERMANENTFLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft \\*)] ok');
          send(`* ${b.messages.length} EXISTS`);
          send('* 0 RECENT');
          send('* OK [UIDVALIDITY 1] ok');
          send(`* OK [UIDNEXT ${b.uidNext}] ok`);
          return ok('[READ-WRITE] ');
        }
        case 'FETCH': {
          const want = args.toUpperCase();
          for (const { m, seq } of pick()) {
            const parts = [`UID ${m.uid}`, `FLAGS (${[...m.flags].join(' ')})`];
            if (want.includes('ENVELOPE')) parts.push(`ENVELOPE ${m.envelope}`);
            if (want.includes('BODYSTRUCTURE')) parts.push(`BODYSTRUCTURE ${m.body}`);
            if (want.includes('INTERNALDATE')) parts.push('INTERNALDATE "01-Jan-2026 10:00:00 +0000"');
            if (want.includes('RFC822.SIZE')) parts.push(`RFC822.SIZE ${Buffer.byteLength(m.raw)}`);
            if (want.includes('BODY.PEEK[')) parts.push(`BODY[] {${Buffer.byteLength(m.raw)}}\r\n${m.raw}`);
            send(`* ${seq} FETCH (${parts.join(' ')})`);
          }
          return ok();
        }
        case 'STORE': {
          const flags = /\(([^)]*)\)/.exec(args)[1].split(' ');
          for (const { m, seq } of pick()) {
            for (const f of flags) args.includes('-FLAGS') ? m.flags.delete(f) : m.flags.add(f);
            send(`* ${seq} FETCH (UID ${m.uid} FLAGS (${[...m.flags].join(' ')}))`);
          }
          return ok();
        }
        case 'MOVE': {
          const picked = pick();
          const dest = unquote(args.slice(args.indexOf(' ') + 1));
          remove(picked);
          for (const { m } of picked) add(dest, m);
          return ok();
        }
        case 'EXPUNGE':
          remove(list.map((m, i) => ({ m, seq: i + 1 })).filter(({ m }) => m.flags.has('\\Deleted')));
          return ok();
        case 'SEARCH': {
          const word = unquote(/SUBJECT ("[^"]*"|\S+)/i.exec(args)?.[1] || '').toLowerCase();
          const found = list.filter((m) => `${m.subject} ${m.from}`.toLowerCase().includes(word));
          send(`* SEARCH ${found.map((m) => m.uid).join(' ')}`.trim());
          return ok();
        }
        case 'APPEND': {
          const b = unquote(args.split(' ')[0]);
          const subject = /^Subject: (.*)$/m.exec(literal)[1].trim();
          const msg = buildMessage({ from: { name: 'Moi', address: USER }, subject, text: '' }, 0);
          msg.raw = literal;
          add(b, msg);
          return ok();
        }
        case 'IDLE': conn.idle = tag; return send('+ en attente');
        case 'LOGOUT': send('* BYE au revoir'); ok(); return socket.end();
        case 'NOOP': case 'CLOSE': case 'UNSELECT': case 'SUBSCRIBE': case 'CHECK': return ok();
        default: return send(`${tag} BAD ${name} inconnu`);
      }
    }

    let buffer = '';
    let line = '';
    let need = 0; // octets de littéral attendus
    let literal = '';
    socket.setEncoding('latin1');
    socket.on('data', (data) => {
      buffer += data;
      for (;;) {
        if (need) {
          if (buffer.length < need) return;
          literal = buffer.slice(0, need);
          buffer = buffer.slice(need);
          need = 0;
        }
        const i = buffer.indexOf('\r\n');
        if (i < 0) return;
        line += buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        const m = /\{(\d+)\}$/.exec(line);
        if (m) {
          need = Number(m[1]);
          line = line.slice(0, -m[0].length);
          send('+ suite');
          continue;
        }
        const full = line;
        const lit = literal;
        line = '';
        literal = '';
        command(full, lit);
      }
    });
    send(`* OK [CAPABILITY ${caps}] pret`);
  });

  const sent = [];
  const smtp = new SMTPServer({
    disabledCommands: ['STARTTLS'],
    allowInsecureAuth: true,
    onAuth: (auth, _s, cb) => (auth.username === USER && auth.password === PASSWORD ? cb(null, { user: USER }) : cb(new Error('refuse'))),
    onData(stream, session, cb) {
      let raw = '';
      stream.on('data', (c) => { raw += c; });
      stream.on('end', () => { sent.push({ raw, to: session.envelope.rcptTo.map((r) => r.address) }); cb(); });
    },
  });
  smtp.on('error', () => {});
  const imapPort = await listen(imap);
  const smtpPort = await listen(smtp.server);

  return {
    imapPort, smtpPort, boxes, sent,
    subjects: (box) => boxes[box].messages.map((m) => m.subject),
    // nouveau message reçu : annoncé aux connexions ouvertes sur la réception
    deliver(msg) {
      add('INBOX', buildMessage(msg, uid));
      for (const c of connections) if (c.box === 'INBOX') c.socket.write(`* ${boxes.INBOX.messages.length} EXISTS\r\n`);
    },
    close() {
      for (const c of connections) c.socket.destroy();
      imap.close();
      smtp.close();
    },
  };
}

module.exports = { startMail, USER, PASSWORD };
