'use strict';

const EventEmitter = require('events');
const path = require('path');
const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    makeCacheableSignalKeyStore,
    isJidGroup,
} = require('@whiskeysockets/baileys');
const { Boom } = require('@hapi/boom');
const pino = require('pino');

const { Events, MessageTypes } = require('./util/Constants');

/**
 * WhatsApp Client berbasis Baileys (tanpa browser/Puppeteer)
 * @extends {EventEmitter}
 *
 * @fires Client#qr
 * @fires Client#authenticated
 * @fires Client#ready
 * @fires Client#disconnected
 * @fires Client#message
 * @fires Client#message_create
 */
class Client extends EventEmitter {
    constructor(options = {}) {
        super();
        this.options = {
            authPath: './auth_info_baileys',
            printQRInTerminal: false,
            logLevel: 'silent',
            reconnectOnClose: true,
            ...options,
        };
        this.sock = null;
        this.info = null;
        this._reconnecting = false;
    }

    async initialize() {
        const { state, saveCreds } = await useMultiFileAuthState(
            path.resolve(this.options.authPath)
        );

        const { version } = await fetchLatestBaileysVersion();
        const logger = pino({ level: this.options.logLevel });

        this.sock = makeWASocket({
            version,
            auth: {
                creds: state.creds,
                keys: makeCacheableSignalKeyStore(state.keys, logger),
            },
            printQRInTerminal: this.options.printQRInTerminal,
            logger,
            browser: ['CS Bot', 'Chrome', '3.0'],
            ...(this.options.baileys || {}),
        });

        this.sock.ev.on('creds.update', saveCreds);

        this.sock.ev.on('connection.update', async (update) => {
            const { connection, lastDisconnect, qr } = update;

            if (qr) {
                /**
                 * Emitted when QR code is ready to be scanned
                 * @event Client#qr
                 * @param {string} qr - QR code string
                 */
                this.emit(Events.QR_RECEIVED, qr);
            }

            if (connection === 'close') {
                const statusCode = (lastDisconnect?.error)?.output?.statusCode;
                const loggedOut = statusCode === DisconnectReason.loggedOut;

                if (loggedOut) {
                    this.emit(Events.DISCONNECTED, 'logged_out');
                } else if (this.options.reconnectOnClose && !this._reconnecting) {
                    this._reconnecting = true;
                    setTimeout(() => {
                        this._reconnecting = false;
                        this.initialize();
                    }, 3000);
                } else {
                    this.emit(Events.DISCONNECTED, 'connection_closed');
                }
            } else if (connection === 'open') {
                this._reconnecting = false;
                this.info = this.sock.user;
                /**
                 * Emitted when authenticated (session restored or QR scanned)
                 * @event Client#authenticated
                 */
                this.emit(Events.AUTHENTICATED, this.info);
                /**
                 * Emitted when client is ready to receive messages
                 * @event Client#ready
                 */
                this.emit(Events.READY);
            }
        });

        this.sock.ev.on('messages.upsert', async ({ messages, type }) => {
            if (type !== 'notify') return;

            for (const rawMsg of messages) {
                if (!rawMsg.message) continue;
                if (rawMsg.key.fromMe) continue;

                const msg = this._buildMessage(rawMsg);

                /**
                 * Emitted for every new message (including own)
                 * @event Client#message_create
                 */
                this.emit(Events.MESSAGE_CREATE, msg);

                /**
                 * Emitted when a new message is received from someone else
                 * @event Client#message
                 */
                this.emit(Events.MESSAGE_RECEIVED, msg);
            }
        });
    }

    _buildMessage(rawMsg) {
        const content = rawMsg.message || {};
        let body = '';
        let type = MessageTypes.UNKNOWN;

        if (content.conversation) {
            body = content.conversation;
            type = MessageTypes.TEXT;
        } else if (content.extendedTextMessage?.text) {
            body = content.extendedTextMessage.text;
            type = MessageTypes.TEXT;
        } else if (content.imageMessage) {
            body = content.imageMessage.caption || '';
            type = MessageTypes.IMAGE;
        } else if (content.videoMessage) {
            body = content.videoMessage.caption || '';
            type = MessageTypes.VIDEO;
        } else if (content.audioMessage) {
            type = content.audioMessage.ptt ? MessageTypes.VOICE : MessageTypes.AUDIO;
        } else if (content.documentMessage) {
            type = MessageTypes.DOCUMENT;
        } else if (content.stickerMessage) {
            type = MessageTypes.STICKER;
        } else if (content.locationMessage) {
            type = MessageTypes.LOCATION;
        }

        const from = rawMsg.key.remoteJid;
        const sock = this.sock;

        return {
            id: rawMsg.key.id,
            from,
            body,
            type,
            timestamp: rawMsg.messageTimestamp,
            fromMe: rawMsg.key.fromMe || false,
            isGroup: isJidGroup(from),
            pushName: rawMsg.pushName || '',
            _raw: rawMsg,
            reply: async (text) => {
                await sock.sendMessage(from, { text }, { quoted: rawMsg });
            },
        };
    }

    _normalizeJid(id) {
        if (!id) throw new Error('chatId is required');
        if (id.includes('@')) return id;
        if (id.includes('-')) return `${id}@g.us`;
        return `${id}@s.whatsapp.net`;
    }

    /**
     * Kirim pesan teks ke chat tertentu
     * @param {string} chatId - nomor / JID tujuan
     * @param {string|object} content - teks atau objek Baileys content
     */
    async sendMessage(chatId, content) {
        const jid = this._normalizeJid(chatId);
        const payload = typeof content === 'string' ? { text: content } : content;
        await this.sock.sendMessage(jid, payload);
    }

    /**
     * Tandai chat sebagai sudah dibaca
     * @param {string} chatId
     */
    async sendSeen(chatId) {
        const jid = this._normalizeJid(chatId);
        await this.sock.sendPresenceUpdate('available', jid);
    }

    /**
     * Update status profil
     * @param {string} status
     */
    async setStatus(status) {
        await this.sock.updateProfileStatus(status);
    }

    /**
     * Logout dari WhatsApp
     */
    async logout() {
        await this.sock.logout();
    }

    /**
     * Tutup koneksi
     */
    async destroy() {
        this.sock?.end(undefined);
    }
}

module.exports = Client;
