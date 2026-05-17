'use strict';

const qrcode = require('qrcode-terminal');
const { Client, CustomerService, Events } = require('.');

// ─── Inisialisasi Client ──────────────────────────────────────────────────────

const client = new Client({
    authPath: './auth_info_baileys',   // folder penyimpanan sesi
    printQRInTerminal: false,          // kita handle QR sendiri di bawah
});

client.on(Events.QR_RECEIVED, (qr) => {
    console.log('\n📱 Scan QR code berikut dengan WhatsApp Anda:\n');
    qrcode.generate(qr, { small: true });
});

client.on(Events.READY, () => {
    console.log('✅ WhatsApp CS Bot siap!');
    if (client.info) {
        console.log(`   Terhubung sebagai: ${client.info.name} (${client.info.id?.user})`);
    }
});

client.on(Events.DISCONNECTED, (reason) => {
    console.log('❌ Terputus:', reason);
});

// ─── Inisialisasi Customer Service ───────────────────────────────────────────

const cs = new CustomerService(client, {
    welcomeMessage:
        '👋 Selamat datang di *Toko Online Saya*!\nBagaimana saya bisa membantu Anda?',
    menuHeader: '*🛍 MENU LAYANAN*',

    // ── Keyword auto-reply ──────────────────────────────────────────────────
    keywords: {
        harga:
            '💰 Untuk info harga, silakan pilih menu *Produk & Katalog* atau hubungi agen kami.',
        'jam buka':
            '⏰ Jam operasional: *Senin–Sabtu pukul 08.00–17.00 WIB*.',
        ongkir:
            '🚚 Ongkos kirim dihitung otomatis saat checkout berdasarkan lokasi pengiriman.',
        rekening:
            '🏦 Rekening pembayaran:\n• BCA: *1234567890* a.n Toko Saya\n• Mandiri: *0987654321* a.n Toko Saya',
        lokasi:
            '📍 Toko kami beralamat di:\nJl. Contoh No. 123, Jakarta Selatan\n(Dekat Stasiun XYZ)',
    },

    // ── Menu ─────────────────────────────────────────────────────────────────
    menu: [
        {
            label: '🛍 Produk & Katalog',
            subMenu: [
                {
                    label: 'Lihat Katalog',
                    response:
                        '📖 Katalog lengkap tersedia di:\nhttps://tokoonline.com/katalog\n\nAtau minta daftar produk ke agen kami.',
                },
                {
                    label: 'Cara Pemesanan',
                    response:
                        '📝 *Cara Memesan:*\n1. Pilih produk dari katalog\n2. Kirim nama produk + jumlah ke CS\n3. Konfirmasi alamat pengiriman\n4. Bayar ke rekening yang tertera\n5. Pesanan diproses dalam 1×24 jam',
                },
                {
                    label: 'Cek Stok',
                    response:
                        '📦 Untuk cek stok produk tertentu, hubungi agen CS dan sebutkan nama produk.',
                },
            ],
        },
        {
            label: '🚚 Pengiriman & Tracking',
            subMenu: [
                {
                    label: 'Info Layanan Pengiriman',
                    response:
                        '🚚 *Ekspedisi tersedia:*\n• JNE Reguler  — 2–4 hari kerja\n• J&T Express — 1–3 hari kerja\n• SiCepat      — 1–2 hari kerja\n• Gosend/Grab  — same day (Jabodetabek)',
                },
                {
                    label: 'Lacak Pesanan',
                    response:
                        '🔍 Lacak pesanan Anda di:\n• JNE   : https://cekresi.com\n• J&T   : https://jet.co.id\n• SiCepat: https://sicepat.com\n\nAtau kirim nomor resi ke agen CS kami.',
                },
            ],
        },
        {
            label: '💳 Cara Pembayaran',
            response:
                '💳 *Metode Pembayaran:*\n\n🏦 Transfer Bank:\n• BCA    : 1234567890\n• Mandiri: 0987654321\n• BNI    : 1122334455\n\n📱 E-Wallet:\n• GoPay : 08123456789\n• OVO   : 08123456789\n• Dana  : 08123456789\n\nSetelah transfer, kirim bukti ke CS.',
        },
        {
            label: '🔄 Pengembalian & Refund',
            response:
                '🔄 *Kebijakan Pengembalian:*\n• Pengembalian diterima dalam 7 hari setelah barang tiba\n• Barang harus masih original (belum dipakai)\n• Sertakan foto kondisi barang\n• Refund diproses 3–5 hari kerja\n\nUntuk proses, hubungi agen CS kami.',
        },
        {
            label: '❓ FAQ',
            subMenu: [
                {
                    label: 'Apakah ada garansi?',
                    response:
                        '🛡 Semua produk bergaransi resmi dari produsen (1 tahun untuk kerusakan pabrik).',
                },
                {
                    label: 'Bisa COD?',
                    response:
                        '🏠 COD tersedia untuk: Jabodetabek, Bandung, Surabaya.\nBiaya tambahan: Rp 5.000.',
                },
                {
                    label: 'Minimum pembelian?',
                    response:
                        '💵 Tidak ada minimum. Gratis ongkir untuk pembelian ≥ Rp 150.000.',
                },
            ],
        },
    ],

    // ── Handoff ke agen ──────────────────────────────────────────────────────
    agentHandoff: true,
    agentHandoffLabel: '👨‍💼 Hubungi Agen CS',
    agentHandoffMessage:
        '⏳ Menghubungkan Anda dengan agen CS...\nMohon tunggu sebentar.',
    noAgentMessage:
        '😔 Saat ini agen CS sedang tidak tersedia.\nSilakan coba lagi atau ketik *menu* untuk pilihan lain.',
});

// Daftarkan nomor agen CS (ganti dengan nomor WhatsApp agen Anda)
// Format: kode negara + nomor tanpa '+' atau '0' di depan
// cs.registerAgent('628123456789');

// ─── Event listener CS ───────────────────────────────────────────────────────

cs.on('agent_requested', ({ userId }) => {
    const num = userId.replace('@s.whatsapp.net', '');
    console.log(`[CS] Pengguna ${num} meminta agen (tidak ada agen tersedia)`);
});

cs.on('user_connected', ({ userId, agentJid }) => {
    const uNum = userId.replace('@s.whatsapp.net', '');
    const aNum = agentJid.replace('@s.whatsapp.net', '');
    console.log(`[CS] ${uNum} terhubung ke agen ${aNum}`);
});

cs.on('user_disconnected', ({ userId, agentJid }) => {
    const uNum = userId.replace('@s.whatsapp.net', '');
    console.log(`[CS] Sesi ${uNum} berakhir`);
});

// ─── Jalankan ────────────────────────────────────────────────────────────────

client.initialize();
