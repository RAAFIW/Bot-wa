const { default: makeWASocket, useMultiFileAuthState, DisconnectReason } = require('@whiskeysockets/baileys');
const { Boom } = require('@hapi/boom');
const pino = require('pino');
const http = require('http');
const qrcode = require('qrcode');

// ==============================
// KONFIGURASI - EDIT DI SINI
// ==============================
const GROUP_ID = 'GANTI_DENGAN_ID_GRUP@g.us';
const OWNER_NUMBER = '628xxxxxxxxxx'; // Nomor kamu (tanpa +)
const PORT = process.env.PORT || 3000;
// ==============================

let latestQR = null;
let isConnected = false;

// HTTP server untuk tampilkan QR di browser
const server = http.createServer(async (req, res) => {
    if (req.url === '/') {
        if (isConnected) {
            res.writeHead(200, { 'Content-Type': 'text/html' });
            res.end(`
                <html><head><meta charset="utf-8">
                <style>body{background:#0e1117;color:#25d366;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;flex-direction:column;}</style>
                </head><body>
                <h2>✅ Bot WhatsApp Aktif!</h2>
                <p style="color:#7d8da1">Bot sudah terkoneksi dan siap menerima perintah.</p>
                </body></html>
            `);
        } else if (latestQR) {
            const qrImage = await qrcode.toDataURL(latestQR);
            res.writeHead(200, { 'Content-Type': 'text/html' });
            res.end(`
                <html><head><meta charset="utf-8">
                <meta http-equiv="refresh" content="30">
                <style>body{background:#0e1117;color:#e6edf3;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;flex-direction:column;gap:16px;}
                img{border-radius:12px;border:4px solid #25d366;}
                p{color:#7d8da1;font-size:13px;}</style>
                </head><body>
                <h2 style="color:#25d366">📱 Scan QR Code</h2>
                <img src="${qrImage}" width="260" height="260"/>
                <p>Buka WhatsApp → Linked Devices → Link a Device → Scan QR ini</p>
                <p>Halaman otomatis refresh setiap 30 detik</p>
                </body></html>
            `);
        } else {
            res.writeHead(200, { 'Content-Type': 'text/html' });
            res.end(`
                <html><head><meta charset="utf-8"><meta http-equiv="refresh" content="5">
                <style>body{background:#0e1117;color:#e6edf3;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;}</style>
                </head><body><p>⏳ Menunggu QR Code... (refresh otomatis)</p></body></html>
            `);
        }
    } else {
        res.writeHead(404);
        res.end('Not found');
    }
});

server.listen(PORT, () => {
    console.log(`🌐 Buka browser untuk scan QR`);
});

async function connectToWhatsApp() {
    const { state, saveCreds } = await useMultiFileAuthState('auth_info');

    const sock = makeWASocket({
        auth: state,
        logger: pino({ level: 'silent' }),
        printQRInTerminal: true,
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
        if (qr) {
            latestQR = qr;
            isConnected = false;
            console.log('📱 QR Code tersedia — buka URL Railway kamu untuk scan');
        }

        if (connection === 'close') {
            isConnected = false;
            const shouldReconnect =
                new Boom(lastDisconnect?.error)?.output?.statusCode !== DisconnectReason.loggedOut;
            console.log('Koneksi terputus. Reconnect:', shouldReconnect);
            if (shouldReconnect) connectToWhatsApp();
        } else if (connection === 'open') {
            isConnected = true;
            latestQR = null;
            console.log('✅ Bot WhatsApp aktif!');
        }
    });

    sock.ev.on('messages.upsert', async ({ messages }) => {
        const msg = messages[0];
        if (!msg.message || msg.key.fromMe) return;

        const sender = msg.key.remoteJid;
        const senderNumber = sender.replace('@s.whatsapp.net', '');

        if (senderNumber !== OWNER_NUMBER) {
            await sock.sendMessage(sender, { text: '❌ Kamu tidak memiliki akses ke bot ini.' });
            return;
        }

        const text =
            msg.message.conversation ||
            msg.message.extendedTextMessage?.text ||
            '';

        if (!text.trim()) return;

        const rawNumbers = text
            .split(/[\n,\s]+/)
            .map(n => n.trim().replace(/\D/g, ''))
            .filter(n => n.length >= 8);

        if (rawNumbers.length === 0) {
            await sock.sendMessage(sender, {
                text: '⚠️ Format tidak valid. Kirim nomor seperti:\n\n628123456789\n628987654321',
            });
            return;
        }

        await sock.sendMessage(sender, {
            text: `⏳ Memproses ${rawNumbers.length} nomor...`,
        });

        const results = { berhasil: [], gagal: [] };

        for (const number of rawNumbers) {
            const jid = `${number}@s.whatsapp.net`;
            try {
                await sock.groupParticipantsUpdate(GROUP_ID, [jid], 'add');
                results.berhasil.push(number);
                console.log(`✅ Berhasil tambah: ${number}`);
            } catch (err) {
                results.gagal.push(number);
                console.log(`❌ Gagal tambah: ${number} - ${err.message}`);
            }
            await new Promise(r => setTimeout(r, 1000));
        }

        let reply = `✅ Selesai!\n\n`;
        if (results.berhasil.length > 0) {
            reply += `✔️ Berhasil (${results.berhasil.length}):\n`;
            reply += results.berhasil.map(n => `• ${n}`).join('\n');
        }
        if (results.gagal.length > 0) {
            reply += `\n\n❌ Gagal (${results.gagal.length}):\n`;
            reply += results.gagal.map(n => `• ${n}`).join('\n');
            reply += '\n\n_Kemungkinan: bukan pengguna WA, sudah di grup, atau bot bukan admin._';
        }

        await sock.sendMessage(sender, { text: reply });
    });
}

connectToWhatsApp();
