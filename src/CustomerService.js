'use strict';

const EventEmitter = require('events');
const { Events } = require('./util/Constants');

/**
 * Module Customer Service untuk WhatsApp Bot
 * Fitur: Menu interaktif, auto-reply keyword, handoff ke agen manusia
 *
 * @extends {EventEmitter}
 * @fires CustomerService#agent_requested   - user minta agen
 * @fires CustomerService#user_connected    - user terhubung ke agen
 * @fires CustomerService#user_disconnected - sesi agen berakhir
 */
class CustomerService extends EventEmitter {
    /**
     * @param {import('./Client')} client
     * @param {object} options
     * @param {string}   options.welcomeMessage
     * @param {string}   options.menuHeader
     * @param {Array}    options.menu                 - array item menu utama
     * @param {object}   options.keywords             - { kata: 'balasan', ... }
     * @param {boolean}  options.agentHandoff         - aktifkan opsi hubungi agen
     * @param {string}   options.agentHandoffLabel
     * @param {string}   options.agentHandoffMessage
     * @param {string}   options.noAgentMessage
     * @param {string[]} options.menuTriggers         - kata untuk tampilkan menu
     * @param {string}   options.unknownInputMessage
     * @param {number}   options.sessionTimeout       - ms, default 30 menit
     */
    constructor(client, options = {}) {
        super();
        this.client = client;

        this.options = {
            welcomeMessage: 'Selamat datang di layanan Customer Service kami! 👋',
            menuHeader: '*📋 MENU UTAMA*',
            menu: [],
            keywords: {},
            agentHandoff: false,
            agentHandoffLabel: '👨‍💼 Hubungi Agen CS',
            agentHandoffMessage:
                '⏳ Anda akan segera dihubungkan dengan agen CS.\nMohon tunggu sebentar...',
            noAgentMessage:
                '😔 Maaf, belum ada agen yang tersedia. Coba lagi nanti atau ketik *menu*.',
            menuTriggers: ['menu', '0'],
            unknownInputMessage:
                '❓ Pilihan tidak valid. Ketik *menu* untuk melihat pilihan.',
            sessionTimeout: 30 * 60 * 1000,
            ...options,
        };

        // userId -> { currentMenu, menuPath, connectedAgent, lastActivity }
        this._sessions = new Map();

        // agentJid -> Set<userJid> — agen yang terdaftar & user aktifnya
        this._agents = new Map();

        this._setupListeners();
        this._startSessionCleaner();
    }

    _setupListeners() {
        this.client.on(Events.MESSAGE_RECEIVED, (msg) => this._handleMessage(msg));
    }

    _startSessionCleaner() {
        setInterval(() => {
            const now = Date.now();
            for (const [userId, session] of this._sessions) {
                if (now - session.lastActivity > this.options.sessionTimeout) {
                    this._sessions.delete(userId);
                }
            }
        }, 5 * 60 * 1000);
    }

    // ─── Internal helpers ─────────────────────────────────────────────────────

    _getSession(userId) {
        if (!this._sessions.has(userId)) {
            this._sessions.set(userId, {
                currentMenu: null,
                menuPath: [],
                connectedAgent: null,
                lastActivity: Date.now(),
            });
        }
        return this._sessions.get(userId);
    }

    _checkKeywords(text) {
        const lower = text.toLowerCase();
        for (const [kw, reply] of Object.entries(this.options.keywords)) {
            if (lower.includes(kw.toLowerCase())) return reply;
        }
        return null;
    }

    _isMenuTrigger(text) {
        return this.options.menuTriggers.some(
            (t) => text.toLowerCase() === t.toLowerCase()
        );
    }

    _isAgent(jid) {
        return this._agents.has(jid);
    }

    // ─── Message router ───────────────────────────────────────────────────────

    async _handleMessage(msg) {
        const { from, body, isGroup } = msg;
        if (isGroup || !from) return;

        const text = body.trim();
        const session = this._getSession(from);
        session.lastActivity = Date.now();

        // Agen mengirim pesan ke usernya
        if (this._isAgent(from)) {
            await this._handleAgentMessage(from, text);
            return;
        }

        // User sedang terhubung dengan agen → teruskan ke agen
        if (session.connectedAgent) {
            await this._forwardUserToAgent(session.connectedAgent, from, msg);
            return;
        }

        // Trigger reset menu
        if (this._isMenuTrigger(text)) {
            session.currentMenu = null;
            session.menuPath = [];
            await this._showMenu(from, this.options.menu, null);
            return;
        }

        // Auto-reply keyword (hanya saat belum di menu)
        if (!session.currentMenu) {
            const kwReply = this._checkKeywords(text);
            if (kwReply) {
                await this.client.sendMessage(from, kwReply);
                await this.client.sendMessage(
                    from,
                    '💬 Ketik *menu* untuk melihat menu lengkap.'
                );
                return;
            }
            // Percakapan baru
            await this.client.sendMessage(from, this.options.welcomeMessage);
            await this._showMenu(from, this.options.menu, null);
            return;
        }

        // Dalam menu
        await this._handleMenuInput(from, session, text);
    }

    // ─── Menu ─────────────────────────────────────────────────────────────────

    async _showMenu(userId, menuItems, parentLabel) {
        const session = this._getSession(userId);
        session.currentMenu = menuItems;

        let text = '';
        if (!parentLabel) {
            text += this.options.menuHeader + '\n\n';
        } else {
            text += `*📂 ${parentLabel.toUpperCase()}*\n\n`;
        }

        menuItems.forEach((item, i) => {
            text += `${i + 1}. ${item.label}\n`;
        });

        if (this.options.agentHandoff && !parentLabel) {
            text += `${menuItems.length + 1}. ${this.options.agentHandoffLabel}\n`;
        }

        if (session.menuPath.length > 0) {
            text += `0. ↩ Kembali\n`;
        }

        text += '\nKetik nomor pilihan:';
        await this.client.sendMessage(userId, text);
    }

    async _handleMenuInput(userId, session, input) {
        const currentMenu = session.currentMenu;
        const choice = parseInt(input);

        // Kembali ke menu induk
        if (input === '0' && session.menuPath.length > 0) {
            session.menuPath.pop();
            if (session.menuPath.length === 0) {
                await this._showMenu(userId, this.options.menu, null);
            } else {
                const parent = session.menuPath[session.menuPath.length - 1];
                await this._showMenu(userId, parent.subMenu, parent.label);
            }
            return;
        }

        // Opsi hubungi agen
        if (
            this.options.agentHandoff &&
            session.menuPath.length === 0 &&
            choice === currentMenu.length + 1
        ) {
            await this._requestAgent(userId, session);
            return;
        }

        if (isNaN(choice) || choice < 1 || choice > currentMenu.length) {
            const kwReply = this._checkKeywords(input);
            if (kwReply) {
                await this.client.sendMessage(userId, kwReply);
            } else {
                await this.client.sendMessage(userId, this.options.unknownInputMessage);
            }
            return;
        }

        const item = currentMenu[choice - 1];

        if (item.subMenu?.length > 0) {
            session.menuPath.push(item);
            await this._showMenu(userId, item.subMenu, item.label);
        } else if (item.response) {
            await this.client.sendMessage(userId, item.response);
            await this.client.sendMessage(
                userId,
                '💬 Ketik *menu* untuk kembali ke menu utama.'
            );
            session.currentMenu = null;
            session.menuPath = [];
        } else if (typeof item.handler === 'function') {
            await item.handler(userId, session, this.client);
            session.currentMenu = null;
            session.menuPath = [];
        }
    }

    // ─── Agent handoff ─────────────────────────────────────────────────────────

    async _requestAgent(userId, session) {
        session.currentMenu = null;

        const availableAgent = Array.from(this._agents.keys())[0];

        if (!availableAgent) {
            await this.client.sendMessage(userId, this.options.noAgentMessage);
            this.emit('agent_requested', { userId, session });
            return;
        }

        await this.client.sendMessage(userId, this.options.agentHandoffMessage);
        await this.connectUserToAgent(userId, availableAgent);
    }

    /**
     * Hubungkan user ke agen tertentu
     * @param {string} userId  - JID pengguna
     * @param {string} agentJid - JID agen
     */
    async connectUserToAgent(userId, agentJid) {
        const session = this._getSession(userId);
        session.connectedAgent = agentJid;
        session.currentMenu = null;

        const userSet = this._agents.get(agentJid);
        if (userSet) userSet.add(userId);

        const userNum = userId.replace('@s.whatsapp.net', '');
        await this.client.sendMessage(
            userId,
            '✅ Anda terhubung dengan agen CS. Silakan sampaikan pertanyaan Anda.\nKetik *#selesai* untuk mengakhiri sesi.'
        );
        await this.client.sendMessage(
            agentJid,
            `🔔 *[CS] Pengguna Baru*\nNomor: ${userNum}\n\nKetik *!info* untuk panduan agen.`
        );

        this.emit('user_connected', { userId, agentJid });
    }

    /**
     * Akhiri sesi agen untuk user tertentu
     * @param {string} userId
     */
    async disconnectUserFromAgent(userId) {
        const session = this._getSession(userId);
        const agentJid = session.connectedAgent;
        if (!agentJid) return;

        const userSet = this._agents.get(agentJid);
        if (userSet) userSet.delete(userId);

        session.connectedAgent = null;

        const userNum = userId.replace('@s.whatsapp.net', '');
        await this.client.sendMessage(
            userId,
            '👋 Sesi CS Anda telah berakhir. Terima kasih!\nKetik *menu* untuk kembali ke menu utama.'
        );
        await this.client.sendMessage(
            agentJid,
            `ℹ️ *[CS]* Sesi dengan ${userNum} telah berakhir.`
        );

        this.emit('user_disconnected', { userId, agentJid });
    }

    async _forwardUserToAgent(agentJid, userId, msg) {
        // Perintah khusus user: akhiri sesi
        if (msg.body.trim().toLowerCase() === '#selesai') {
            await this.disconnectUserFromAgent(userId);
            return;
        }

        const name = msg.pushName || userId.replace('@s.whatsapp.net', '');
        await this.client.sendMessage(agentJid, `💬 *[${name}]*: ${msg.body}`);
    }

    async _handleAgentMessage(agentJid, text) {
        const userSet = this._agents.get(agentJid);

        // Perintah agen
        if (text.startsWith('!')) {
            await this._handleAgentCommand(agentJid, text, userSet);
            return;
        }

        if (!userSet || userSet.size === 0) {
            await this.client.sendMessage(
                agentJid,
                'ℹ️ Belum ada pengguna yang terhubung ke Anda. Ketik *!info* untuk bantuan.'
            );
            return;
        }

        // Format: @62xxx pesan → kirim ke user spesifik
        const targeted = text.match(/^@(\d+)\s+([\s\S]+)$/);
        if (targeted) {
            const targetJid = `${targeted[1]}@s.whatsapp.net`;
            const message = targeted[2];
            if (userSet.has(targetJid)) {
                await this.client.sendMessage(targetJid, `👨‍💼 *Agen CS*: ${message}`);
            } else {
                await this.client.sendMessage(
                    agentJid,
                    `❌ Pengguna @${targeted[1]} tidak ada dalam sesi aktif Anda.`
                );
            }
            return;
        }

        // Satu pengguna → langsung teruskan
        if (userSet.size === 1) {
            const userJid = Array.from(userSet)[0];
            await this.client.sendMessage(userJid, `👨‍💼 *Agen CS*: ${text}`);
            return;
        }

        // Banyak pengguna → minta spesifik
        await this.client.sendMessage(
            agentJid,
            `ℹ️ Ada ${userSet.size} pengguna aktif. Gunakan format: *@nomor pesan* untuk mengirim ke pengguna tertentu.\n` +
                `Ketik *!info* untuk melihat daftar pengguna.`
        );
    }

    async _handleAgentCommand(agentJid, command, userSet) {
        const cmd = command.toLowerCase().trim();

        if (cmd === '!info') {
            const users =
                userSet && userSet.size > 0
                    ? Array.from(userSet)
                          .map((u) => u.replace('@s.whatsapp.net', ''))
                          .map((n) => `  • @${n}`)
                          .join('\n')
                    : '  (tidak ada)';

            await this.client.sendMessage(
                agentJid,
                `📋 *Panduan Agen CS*\n\n` +
                    `*Pengguna aktif:*\n${users}\n\n` +
                    `*Perintah:*\n` +
                    `• !info — daftar pengguna & panduan\n` +
                    `• !end @nomor — akhiri sesi pengguna\n` +
                    `• !endall — akhiri semua sesi\n` +
                    `• @nomor pesan — kirim ke pengguna tertentu`
            );
            return;
        }

        if (cmd.startsWith('!end ')) {
            const raw = command.slice(5).replace('@', '').trim();
            const targetJid = `${raw}@s.whatsapp.net`;
            if (userSet && userSet.has(targetJid)) {
                await this.disconnectUserFromAgent(targetJid);
            } else {
                await this.client.sendMessage(agentJid, `❌ Pengguna @${raw} tidak ditemukan.`);
            }
            return;
        }

        if (cmd === '!endall') {
            if (!userSet || userSet.size === 0) {
                await this.client.sendMessage(agentJid, 'ℹ️ Tidak ada pengguna aktif.');
                return;
            }
            for (const userJid of Array.from(userSet)) {
                await this.disconnectUserFromAgent(userJid);
            }
            return;
        }

        await this.client.sendMessage(agentJid, `❓ Perintah tidak dikenal. Ketik *!info* untuk bantuan.`);
    }

    // ─── Public API ───────────────────────────────────────────────────────────

    /**
     * Daftarkan nomor WhatsApp sebagai agen CS
     * @param {string} jid - nomor (628xx...) atau JID lengkap
     * @returns {this}
     */
    registerAgent(jid) {
        const agentJid = jid.includes('@') ? jid : `${jid}@s.whatsapp.net`;
        if (!this._agents.has(agentJid)) {
            this._agents.set(agentJid, new Set());
        }
        return this;
    }

    /**
     * Hapus agen dari daftar
     * @param {string} jid
     */
    unregisterAgent(jid) {
        const agentJid = jid.includes('@') ? jid : `${jid}@s.whatsapp.net`;
        this._agents.delete(agentJid);
    }

    /**
     * Reset sesi pengguna (kembali ke awal)
     * @param {string} userId
     */
    resetSession(userId) {
        this._sessions.delete(userId);
    }

    /** Jumlah sesi pengguna aktif */
    get activeSessionCount() {
        return this._sessions.size;
    }
}

module.exports = CustomerService;
