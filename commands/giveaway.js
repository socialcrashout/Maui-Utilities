/**
 * /giveaway  —  advanced, fully configurable giveaway system (Components V2, no accent color)
 *
 * Subcommands:
 *   /giveaway create       modal (prize, duration, winners, title, description) + ping picker
 *   /giveaway edit         edit title / prize / duration / winners / description of a live giveaway
 *   /giveaway end          end a giveaway now
 *   /giveaway reroll       pick new winners for an ended giveaway
 *   /giveaway cancel       cancel a giveaway (no winners)
 *   /giveaway list         all active giveaways
 *   /giveaway participants everyone who entered
 *   /giveaway settings     in-Discord settings panel (log channel, manager roles, ping role, emojis, texts, banner...)
 *
 * Everything in CONFIG below is only a DEFAULT. Whatever you change in /giveaway settings
 * is saved per-server in MongoDB and overrides these values.
 */

const {
    SlashCommandBuilder,
    ChannelType,
    PermissionFlagsBits,
    MessageFlags,
    ContainerBuilder,
    TextDisplayBuilder,
    SeparatorBuilder,
    SeparatorSpacingSize,
    MediaGalleryBuilder,
    MediaGalleryItemBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ChannelSelectMenuBuilder,
    RoleSelectMenuBuilder,
    AttachmentBuilder,
} = require('discord.js');
const mongoose = require('mongoose');
const path = require('path');

/* ════════════════════════════════════════════════════════════════════════════
 *  CONFIG  (defaults — editable here, or live through /giveaway settings)
 * ════════════════════════════════════════════════════════════════════════════ */
const CONFIG = {
    logChannelId: '1538641855267209236',          // channel where every giveaway action is logged
    lockRoleId: '1471629811221794827', // ONLY members with this role can use /giveaway (leave '' to disable the lock)
    adminsBypassLock: false,   // true = Administrators can use /giveaway even without the lock role
    managerRoleIds: [],        // extra roles that can manage giveaways (only used when lockRoleId is empty)
    pingRoleId: '',            // the role used by the "Giveaway role" ping option
    bannerUrl: 'attachment://footer.png',             // footer image at the bottom (local file or https:// URL)
    dmWinners: true,           // DM the winners when a giveaway ends
    logJoins: false,           // log every join / leave (noisy)
    publicParticipants: true,  // let anyone press the entries button to see who entered
    recheckRequirementOnEnd: true, // re-verify the required role + server membership when picking winners

    // Bonus entries: { 'ROLE_ID': 2 } → members with that role count as 2 entries when picking winners
    bonusEntries: {},

    limits: {
        minDurationSec: 5,
        maxDurationDays: 90,
        maxWinners: 25,
    },

    pollIntervalMs: 5000,      // how often the bot checks for giveaways that should end

    // Use unicode emojis or custom ones like <:name:123456789012345678> / <a:name:123456789012345678>
    emojis: {
        party: '<:confetti:1588285976923607221>',
        gift: '<:gift:1588285973463306381>',          // giveaway title emoji
        dropdown: '<:gw_DropDown:1588285998687715519>',  // before "Giveaway ID"
        prize: '<:money:1588285980186509403>',
        clock: '<:clock:1588285992849117349>',
        entries: '<:person:1588285966953750570>',     // "Entries" line + entries button
        winners: '<:Member:1588285963707355381>',
        host: '<:Save:1588285970271309904>',          // "Hosted by" line
        lock: '<:Lock:1588285960418893979>',
        join: '<:Star:1588285988830978079>',          // Join button
        ended: '<:Lock:1588285960418893979>',
        success: '<:Checkmark:1588285953984692415>',
        error: '<:Cross:1588285957189144677>',
        edit: '<:EditIcon:1588286005343953146>',
        reroll: '<a:Loading:1588285995676213392>',
        cancel: '<:bin:1588286001313353833>',
        log: '<:paper:1588285986092220588>',
        // emojis used only by the log messages
        logGift: '<:gift:1588285973463306381>',
        logDropdown: '<:gw_DropDown:1588285998687715519>',
        logPrize: '<:money:1588285980186509403>',
        logChannel: '<:Plane:1588285982938234971>',
        logBy: '<:clock:1588285992849117349>',
        logWinners: '<:Member:1588285963707355381>',
        logEntries: '<:person:1588285966953750570>',
    },

    // Placeholders: {winners} {prize} {id} {host} {party} {success} {guild} {link}
    texts: {
        joinLabel: 'Join',
        endedLabel: 'Ended',
        cancelledLabel: 'Cancelled',
        prizeLabel: 'Prize',
        durationLabel: 'Duration',
        entriesLabel: 'Entries',
        winnersLabel: 'Winners',
        hostedByLabel: 'Hosted by',
        requirementLabel: 'Requirement',
        noWinnersValue: 'No valid entries',
        winMessage: '{party} Congratulations {winners} on winning **{prize}**!',
        noWinnersMessage: '{party} No valid entries for **{prize}**, so no winner was chosen.',
        rerollMessage: '{success} Giveaway {id} was rerolled. New winner(s): {winners}',
        dmMessage: '{party} You won **{prize}** in **{guild}**! {link}',
    },
};

/* ════════════════════════════════════════════════════════════════════════════
 *  DATABASE MODELS
 * ════════════════════════════════════════════════════════════════════════════ */
const giveawaySchema = new mongoose.Schema({
    giveawayId: { type: String, unique: true, index: true },
    guildId: { type: String, index: true },
    channelId: String,
    endChannelId: { type: String, default: '' },   // channel for the winner announcement ('' = same channel)
    messageId: String,
    hostId: String,
    title: { type: String, default: '' },
    prize: String,
    description: { type: String, default: '' },
    winnersCount: { type: Number, default: 1 },
    endsAt: Date,
    ping: { type: String, default: '' },        // '', 'everyone', 'here', 'role'
    pingRoleId: { type: String, default: '' },
    requiredRoleId: { type: String, default: '' },
    entries: { type: [String], default: [] },
    winners: { type: [String], default: [] },
    ended: { type: Boolean, default: false },
    cancelled: { type: Boolean, default: false },
    endedAt: Date,
    endedBy: { type: String, default: null },
    createdAt: { type: Date, default: Date.now },
});
giveawaySchema.index({ ended: 1, endsAt: 1 });

const settingsSchema = new mongoose.Schema({
    guildId: { type: String, unique: true, index: true },
    logChannelId: String,
    managerRoleIds: { type: [String], default: undefined },
    pingRoleId: String,
    bannerUrl: String,
    dmWinners: Boolean,
    logJoins: Boolean,
    publicParticipants: Boolean,
    emojis: mongoose.Schema.Types.Mixed,
    texts: mongoose.Schema.Types.Mixed,
});

const Giveaway = mongoose.models.Giveaway || mongoose.model('Giveaway', giveawaySchema);
const GiveawaySettings = mongoose.models.GiveawaySettings || mongoose.model('GiveawaySettings', settingsSchema);

/* ════════════════════════════════════════════════════════════════════════════
 *  SETTINGS (CONFIG defaults + per-server overrides)
 * ════════════════════════════════════════════════════════════════════════════ */
const settingsCache = new Map();
const FOOTER_ATTACHMENT = 'attachment://footer.png';
const FOOTER_FILE = path.join(__dirname, '..', 'assets', 'giveaway-footer.png');
const OLD_BANNER_URL = 'https://yumi.onl/api/files/6aec07b6f106695b324a879c/raw';

function footerFiles(bannerUrl) {
    return bannerUrl === FOOTER_ATTACHMENT
        ? [new AttachmentBuilder(FOOTER_FILE, { name: 'footer.png' })]
        : [];
}

async function getSettings(guildId) {
    const cached = settingsCache.get(guildId);
    if (cached && Date.now() - cached.at < 30_000) return cached.value;

    const doc = await GiveawaySettings.findOne({ guildId }).lean().catch(() => null);
    const value = {
        logChannelId: doc?.logChannelId ?? CONFIG.logChannelId,
        managerRoleIds: doc?.managerRoleIds ?? CONFIG.managerRoleIds,
        pingRoleId: doc?.pingRoleId ?? CONFIG.pingRoleId,
        bannerUrl: doc?.bannerUrl === OLD_BANNER_URL ? FOOTER_ATTACHMENT : (doc?.bannerUrl ?? CONFIG.bannerUrl),
        dmWinners: doc?.dmWinners ?? CONFIG.dmWinners,
        logJoins: doc?.logJoins ?? CONFIG.logJoins,
        publicParticipants: doc?.publicParticipants ?? CONFIG.publicParticipants,
        emojis: { ...CONFIG.emojis, ...(doc?.emojis || {}) },
        texts: { ...CONFIG.texts, ...(doc?.texts || {}) },
    };
    settingsCache.set(guildId, { at: Date.now(), value });
    return value;
}

async function saveSettings(guildId, patch) {
    await GiveawaySettings.updateOne({ guildId }, { $set: patch }, { upsert: true });
    settingsCache.delete(guildId);
}

/* ════════════════════════════════════════════════════════════════════════════
 *  SMALL HELPERS
 * ════════════════════════════════════════════════════════════════════════════ */
const td = (content) => new TextDisplayBuilder().setContent(content);
const sep = () => new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small);
const ephemeral = (content, extra = {}) => ({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] }, ...extra });
const v2 = (container, extraFlags = 0) => ({ components: [container], flags: MessageFlags.IsComponentsV2 | extraFlags, allowedMentions: { parse: [] } });

function fill(template, vars) {
    return String(template).replace(/\{(\w+)\}/g, (m, key) => (vars[key] !== undefined ? vars[key] : m));
}

function parseEmoji(str) {
    if (!str) return undefined;
    const m = String(str).match(/^<(a?):(\w+):(\d+)>$/);
    if (m) return { animated: !!m[1], name: m[2], id: m[3] };
    return { name: String(str) };
}

function isValidEmoji(str) {
    return /^<a?:\w+:\d+>$/.test(str) || (str.length <= 24 && /\p{Extended_Pictographic}/u.test(str));
}

function canManage(member, s) {
    if (!member) return false;
    const perms = member.permissions;
    if (CONFIG.lockRoleId) {
        if (member.roles?.cache?.has(CONFIG.lockRoleId)) return true;
        return !!(CONFIG.adminsBypassLock && perms?.has(PermissionFlagsBits.Administrator));
    }
    if (perms?.has(PermissionFlagsBits.Administrator) || perms?.has(PermissionFlagsBits.ManageGuild)) return true;
    return (s.managerRoleIds || []).some((id) => member.roles?.cache?.has(id));
}

function canEditSettings(interaction) {
    // Locked to the same role as the rest of /giveaway (Leadership Team).
    if (CONFIG.lockRoleId) return !!interaction.member?.roles?.cache?.has(CONFIG.lockRoleId);
    const perms = interaction.memberPermissions;
    return !!(perms?.has(PermissionFlagsBits.Administrator) || perms?.has(PermissionFlagsBits.ManageGuild));
}

function parseDuration(input) {
    if (!input) return null;
    const str = String(input).trim().toLowerCase();
    const re = /(\d+(?:\.\d+)?)\s*(weeks?|w|days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b/g;
    const units = { w: 604_800_000, d: 86_400_000, h: 3_600_000, m: 60_000, s: 1000 };
    let total = 0;
    let matches = 0;
    for (const m of str.matchAll(re)) {
        total += parseFloat(m[1]) * units[m[2][0]];
        matches++;
    }
    const leftover = str.replace(re, '').replace(/\band\b/g, '').replace(/[\s,]+/g, '');
    if (!matches || leftover) return null;
    return Math.round(total);
}

function formatDurationLimit(sec) {
    return sec >= 60 ? `${Math.round(sec / 60)} minute(s)` : `${sec} seconds`;
}

const ID_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
async function generateId() {
    for (let attempt = 0; attempt < 20; attempt++) {
        let id = '';
        for (let i = 0; i < 4; i++) id += ID_CHARS[Math.floor(Math.random() * ID_CHARS.length)];
        if (!(await Giveaway.exists({ giveawayId: id }))) return id;
    }
    return Math.random().toString(36).slice(2, 8).toUpperCase();
}

function pingText(g) {
    // Ping only when the host picked @everyone or @here at creation.
    if (g.ping === 'everyone') return '@everyone';
    if (g.ping === 'here') return '@here';
    return '';
}

function mentionsFor(g) {
    // Discord uses the 'everyone' parse type for @here too.
    // User-written text is neutralized so only our own ping line can trigger a ping.
    return g.ping === 'everyone' || g.ping === 'here'
        ? { parse: ['everyone'], roles: [] }
        : { parse: [], roles: [] };
}

// Stops user-written text from ever triggering a ping in the giveaway card.
function neutralizeMentions(value) {
    return String(value ?? '').replace(/@(everyone|here)/gi, '@\u200b$1');
}

const jumpLink = (g) => `https://discord.com/channels/${g.guildId}/${g.channelId}/${g.messageId}`;

function winnersText(g, s) {
    return g.winners?.length ? g.winners.map((id) => `<@${id}>`).join(', ') : s.texts.noWinnersValue;
}

/* ════════════════════════════════════════════════════════════════════════════
 *  GIVEAWAY MESSAGE
 * ════════════════════════════════════════════════════════════════════════════ */
function buildGiveaway(g, s) {
    const e = s.emojis;
    const t = s.texts;
    const finished = g.ended || g.cancelled;
    const ts = Math.floor(new Date(g.endsAt).getTime() / 1000);

    const container = new ContainerBuilder();
    const safeTitle = neutralizeMentions(g.title);
    const safePrize = neutralizeMentions(g.prize);
    const safeDescription = neutralizeMentions(g.description);

    const head = [`## ${e.gift} ${safeTitle || safePrize}`];
    const ping = pingText(g);
    if (ping) head.push(ping);
    head.push(`-# ${e.dropdown} Giveaway ID: ${g.giveawayId}`);
    container.addTextDisplayComponents(td(head.join('\n')));

    if (g.description) container.addTextDisplayComponents(td(safeDescription));

    container.addSeparatorComponents(sep());

    const info = [];
    if (g.title) info.push(`${e.prize} **${t.prizeLabel}:** ${safePrize}`);
    info.push(
        `${e.clock} **${t.durationLabel}:** ${
            g.cancelled ? t.cancelledLabel : g.ended ? t.endedLabel : `<t:${ts}:R>`
        }`
    );
    info.push(`${e.entries} **${t.entriesLabel}:** ${g.entries?.length ?? 0}`);
    info.push(
        `${e.winners} **${t.winnersLabel}:** ${
            g.cancelled ? '—' : g.ended ? winnersText(g, s) : g.winnersCount
        }`
    );
    info.push(`${e.host} **${t.hostedByLabel}:** <@${g.hostId}>`);
    if (g.requiredRoleId) info.push(`${e.lock} **${t.requirementLabel}:** <@&${g.requiredRoleId}>`);
    container.addTextDisplayComponents(td(info.join('\n')));

    const joinBtn = new ButtonBuilder()
        .setCustomId(`gw:join:${g.giveawayId}`)
        .setLabel(g.cancelled ? t.cancelledLabel : g.ended ? t.endedLabel : t.joinLabel)
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(finished);
    const joinEmoji = parseEmoji(finished ? e.ended : e.join);
    if (joinEmoji) joinBtn.setEmoji(joinEmoji);

    const countBtn = new ButtonBuilder()
        .setCustomId(`gw:list:${g.giveawayId}`)
        .setLabel(String(g.entries?.length ?? 0))
        .setStyle(ButtonStyle.Secondary);
    const countEmoji = parseEmoji(e.entries);
    if (countEmoji) countBtn.setEmoji(countEmoji);

    container.addActionRowComponents(new ActionRowBuilder().addComponents(joinBtn, countBtn));

    if (s.bannerUrl) {
        container.addSeparatorComponents(sep());
        container.addMediaGalleryComponents(
            new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(s.bannerUrl))
        );
    }

    return v2(container);
}

async function fetchGiveawayMessage(client, g) {
    const channel = await client.channels.fetch(g.channelId).catch(() => null);
    if (!channel?.isTextBased()) return null;
    return channel.messages.fetch(g.messageId).catch(() => null);
}

async function refreshMessage(client, g) {
    const s = await getSettings(g.guildId);
    const msg = await fetchGiveawayMessage(client, g);
    if (!msg) return null;
    const files = footerFiles(s.bannerUrl);
    await msg
        .edit({ ...buildGiveaway(g, s), ...(files.length ? { files } : {}), allowedMentions: { parse: [] } })
        .catch((err) => console.error(`[giveaway] failed to edit message for ${g.giveawayId}:`, err.message));
    return msg;
}

// Debounced refresh so a busy giveaway doesn't hit Discord's edit rate limit on every join
const refreshTimers = new Map();
function scheduleRefresh(client, giveawayId) {
    if (refreshTimers.has(giveawayId)) return;
    refreshTimers.set(
        giveawayId,
        setTimeout(async () => {
            refreshTimers.delete(giveawayId);
            const g = await Giveaway.findOne({ giveawayId }).lean().catch(() => null);
            if (g && !g.ended && !g.cancelled) await refreshMessage(client, g);
        }, 2500)
    );
}

/* ════════════════════════════════════════════════════════════════════════════
 *  LOGGING
 * ════════════════════════════════════════════════════════════════════════════ */
async function logEvent(client, g, type, extra = {}) {
    try {
        const s = await getSettings(g.guildId);
        if (!s.logChannelId) return;
        if ((type === 'joined' || type === 'left') && !s.logJoins) return;

        const channel = await client.channels.fetch(s.logChannelId).catch(() => null);
        if (!channel?.isTextBased()) return;

        const e = s.emojis;
        const titles = {
            created: 'Giveaway Created',
            edited: 'Giveaway Edited',
            ended: 'Giveaway Ended',
            rerolled: 'Giveaway Rerolled',
            cancelled: 'Giveaway Cancelled',
            joined: 'Entry Added',
            left: 'Entry Removed',
        };
        const title = titles[type] || 'Giveaway Update';

        let winnersValue;
        if (type === 'cancelled') winnersValue = '—';
        else if (type === 'ended' || type === 'rerolled') winnersValue = winnersText(g, s);
        else winnersValue = String(g.winnersCount);

        const lines = [
            `## ${e.logGift}  ${title}`,
            `-# ${e.logDropdown} Giveaway ID: ${g.giveawayId}`,
            '',
            `**${e.logPrize}  Prize:** ${g.prize}`,
            `**${e.logChannel}  Channel:** <#${g.channelId}>`,
            `**${e.logBy}  By:** ${extra.by ? `<@${extra.by}>` : 'Automatic (timer)'}`,
            `**${e.logWinners}  Winners:** ${winnersValue}`,
            `**${e.logEntries}  Entries:** ${g.entries?.length ?? 0}`,
        ];
        if (extra.lines?.length) lines.push('', ...extra.lines);

        const container = new ContainerBuilder().addTextDisplayComponents(td(lines.join('\n')));

        await channel.send({ ...v2(container), allowedMentions: { parse: [] } });
    } catch (err) {
        console.error('[giveaway] log failed:', err.message);
    }
}

/* ════════════════════════════════════════════════════════════════════════════
 *  WINNER SELECTION
 * ════════════════════════════════════════════════════════════════════════════ */
async function pickWinners(guild, g, s, count, exclude = []) {
    const excluded = new Set(exclude);
    const candidates = (g.entries || []).filter((id) => !excluded.has(id));
    if (!candidates.length) return [];

    const members = new Map();
    const unverified = new Set();
    for (let i = 0; i < candidates.length; i += 100) {
        const chunk = candidates.slice(i, i + 100);
        const fetched = await guild.members.fetch({ user: chunk }).catch(() => null);
        if (fetched) for (const [id, m] of fetched) members.set(id, m);
        else chunk.forEach((id) => unverified.add(id)); // could not verify → assume still valid
    }

    const ranked = [];
    for (const id of candidates) {
        const member = members.get(id);
        if (!member && !unverified.has(id)) continue; // left the server
        if (member?.user?.bot) continue;
        if (member && CONFIG.recheckRequirementOnEnd && g.requiredRoleId && !member.roles.cache.has(g.requiredRoleId)) continue;

        let weight = 1;
        if (member) {
            for (const [roleId, mult] of Object.entries(CONFIG.bonusEntries || {})) {
                if (member.roles.cache.has(roleId)) weight = Math.max(weight, Number(mult) || 1);
            }
        }
        // weighted random sampling without replacement (Efraimidis–Spirakis)
        ranked.push({ id, key: Math.random() ** (1 / weight) });
    }

    ranked.sort((a, b) => b.key - a.key);
    return ranked.slice(0, count).map((r) => r.id);
}

async function announceWinners(client, g, s, winners, { reroll = false } = {}) {
    const targetChannelId = g.endChannelId || g.channelId;
    const channel = await client.channels.fetch(targetChannelId).catch(() => null);
    if (!channel?.isTextBased()) return;

    const vars = {
        winners: winners.map((id) => `<@${id}>`).join(', '),
        prize: g.prize,
        id: g.giveawayId,
        host: `<@${g.hostId}>`,
        party: s.emojis.party,
        success: s.emojis.success,
    };
    const content = winners.length
        ? fill(reroll ? s.texts.rerollMessage : s.texts.winMessage, vars)
        : fill(s.texts.noWinnersMessage, vars);

    const payload = {
        content,
        allowedMentions: { users: winners, parse: [] },
    };
    // Reply only when the announcement goes to the same channel as the giveaway card.
    if (targetChannelId === g.channelId) payload.reply = { messageReference: g.messageId, failIfNotExists: false };

    await channel
        .send(payload)
        .catch((err) => console.error('[giveaway] announce failed:', err.message));
}

async function dmWinners(client, g, s, winners, guild) {
    if (!s.dmWinners) return;
    for (const id of winners) {
        const user = await client.users.fetch(id).catch(() => null);
        if (!user) continue;
        await user
            .send({
                content: fill(s.texts.dmMessage, {
                    prize: g.prize,
                    guild: guild?.name || 'the server',
                    link: jumpLink(g),
                    party: s.emojis.party,
                    id: g.giveawayId,
                }),
                allowedMentions: { parse: [] },
            })
            .catch(() => {});
    }
}

/* ════════════════════════════════════════════════════════════════════════════
 *  END / REROLL / CANCEL
 * ════════════════════════════════════════════════════════════════════════════ */
async function endGiveaway(client, giveawayId, { endedBy = null } = {}) {
    // atomic claim so the timer and a manual /giveaway end can never both end it
    let g = await Giveaway.findOneAndUpdate(
        { giveawayId, ended: false, cancelled: false },
        { $set: { ended: true, endedAt: new Date(), endedBy } },
        { new: true }
    ).lean();
    if (!g) return null;

    const guild = client.guilds.cache.get(g.guildId) || (await client.guilds.fetch(g.guildId).catch(() => null));
    if (!guild) return g;

    const s = await getSettings(g.guildId);
    const winners = await pickWinners(guild, g, s, g.winnersCount);
    g = await Giveaway.findOneAndUpdate({ giveawayId }, { $set: { winners } }, { new: true }).lean();

    await refreshMessage(client, g);
    await announceWinners(client, g, s, winners);
    await dmWinners(client, g, s, winners, guild);
    await logEvent(client, g, 'ended', {
        by: endedBy,
    });
    return g;
}

async function cancelGiveaway(client, giveawayId, cancelledBy) {
    const g = await Giveaway.findOneAndUpdate(
        { giveawayId, ended: false, cancelled: false },
        { $set: { ended: true, cancelled: true, endedAt: new Date(), endedBy: cancelledBy } },
        { new: true }
    ).lean();
    if (!g) return null;
    await refreshMessage(client, g);
    await logEvent(client, g, 'cancelled', { by: cancelledBy });
    return g;
}

/* ════════════════════════════════════════════════════════════════════════════
 *  MODAL BUILDERS
 * ════════════════════════════════════════════════════════════════════════════ */
function textRow(customId, label, { style = TextInputStyle.Short, required = true, value, placeholder, max } = {}) {
    const input = new TextInputBuilder().setCustomId(customId).setLabel(label).setStyle(style).setRequired(required);
    if (placeholder) input.setPlaceholder(placeholder);
    if (value) input.setValue(String(value).slice(0, max || 4000));
    if (max) input.setMaxLength(max);
    return new ActionRowBuilder().addComponents(input);
}

function createModal(customId) {
    return new ModalBuilder()
        .setCustomId(customId)
        .setTitle('Create Giveaway')
        .addComponents(
            textRow('prize', 'Prize', { placeholder: 'Example: 500 R$', max: 100 }),
            textRow('duration', 'Duration', { placeholder: 'Example: 30s, 10m, 2h, 1d, 1w', max: 30 }),
            textRow('winners', 'Winners', { placeholder: 'Example: 1', max: 3 }),
            textRow('title', 'Custom title (optional)', { required: false, placeholder: 'Leave blank to use the prize as the title', max: 100 }),
            textRow('description', 'Description (optional)', { required: false, style: TextInputStyle.Paragraph, max: 1000 })
        );
}

function editModal(g) {
    return new ModalBuilder()
        .setCustomId(`gw:edit:${g.giveawayId}`)
        .setTitle(`Edit Giveaway ${g.giveawayId}`)
        .addComponents(
            textRow('prize', 'Prize', { value: g.prize, max: 100 }),
            textRow('duration', 'New duration (blank = keep)', {
                required: false,
                placeholder: '2h = ends in 2h from now · +30m = extend by 30m',
                max: 30,
            }),
            textRow('winners', 'Winners', { value: String(g.winnersCount), max: 3 }),
            textRow('title', 'Custom title (optional)', { required: false, value: g.title, max: 100 }),
            textRow('description', 'Description (optional)', { required: false, style: TextInputStyle.Paragraph, value: g.description, max: 1000 })
        );
}

/* ════════════════════════════════════════════════════════════════════════════
 *  PANELS
 * ════════════════════════════════════════════════════════════════════════════ */
function participantsPanel(g, s) {
    const e = s.emojis;
    const shown = (g.entries || []).slice(0, 100).map((id) => `<@${id}>`).join(', ');
    const more = g.entries.length > 100 ? `\n-# …and ${g.entries.length - 100} more` : '';
    const container = new ContainerBuilder()
        .addTextDisplayComponents(td(`## ${e.entries} Entries — ${g.prize}\n-# Giveaway ID: ${g.giveawayId} · ${g.entries.length} total`))
        .addSeparatorComponents(sep())
        .addTextDisplayComponents(td((shown || 'No entries yet.') + more));
    return v2(container, MessageFlags.Ephemeral);
}

async function buildSettingsPanel(guildId) {
    const s = await getSettings(guildId);
    const e = s.emojis;
    const on = (v) => (v ? `${e.success} On` : `${e.error} Off`);

    const container = new ContainerBuilder()
        .addTextDisplayComponents(
            td(`## ${e.log} Giveaway Settings\n-# Saved per server — these override the defaults in the CONFIG block of giveaway.js`)
        )
        .addSeparatorComponents(sep())
        .addTextDisplayComponents(
            td(
                [
                    `**Log channel:** ${s.logChannelId ? `<#${s.logChannelId}>` : 'Not set'}`,
                    `**Manager roles:** ${s.managerRoleIds.length ? s.managerRoleIds.map((r) => `<@&${r}>`).join(', ') : 'None (Manage Server / Admin only)'}`,
                    `**Giveaway ping role:** ${s.pingRoleId ? `<@&${s.pingRoleId}>` : 'Not set'}`,
                    `**DM winners:** ${on(s.dmWinners)}`,
                    `**Log joins & leaves:** ${on(s.logJoins)}`,
                    `**Public entries list:** ${on(s.publicParticipants)}`,
                    `**Banner:** ${s.bannerUrl === FOOTER_ATTACHMENT ? 'Default footer image' : s.bannerUrl ? `[image](${s.bannerUrl})` : 'None'}`,
                ].join('\n')
            )
        );

    const logSelect = new ChannelSelectMenuBuilder()
        .setCustomId('gw:set:log')
        .setPlaceholder('Select the log channel')
        .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setMinValues(0)
        .setMaxValues(1);
    if (s.logChannelId) logSelect.setDefaultChannels(s.logChannelId);

    const managerSelect = new RoleSelectMenuBuilder()
        .setCustomId('gw:set:managers')
        .setPlaceholder('Select giveaway manager roles')
        .setMinValues(0)
        .setMaxValues(10);
    if (s.managerRoleIds.length) managerSelect.setDefaultRoles(...s.managerRoleIds.slice(0, 10));

    const pingSelect = new RoleSelectMenuBuilder()
        .setCustomId('gw:set:pingrole')
        .setPlaceholder('Select the giveaway ping role')
        .setMinValues(0)
        .setMaxValues(1);
    if (s.pingRoleId) pingSelect.setDefaultRoles(s.pingRoleId);

    const toggle = (id, label, value) =>
        new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(value ? ButtonStyle.Success : ButtonStyle.Secondary);

    container
        .addSeparatorComponents(sep())
        .addActionRowComponents(new ActionRowBuilder().addComponents(logSelect))
        .addActionRowComponents(new ActionRowBuilder().addComponents(managerSelect))
        .addActionRowComponents(new ActionRowBuilder().addComponents(pingSelect))
        .addActionRowComponents(
            new ActionRowBuilder().addComponents(
                toggle('gw:set:toggle:dm', 'DM Winners', s.dmWinners),
                toggle('gw:set:toggle:logjoins', 'Log Joins', s.logJoins),
                toggle('gw:set:toggle:public', 'Public Entries', s.publicParticipants)
            )
        )
        .addActionRowComponents(
            new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('gw:set:appearance').setLabel('Edit Emojis / Texts / Banner').setStyle(ButtonStyle.Primary),
                new ButtonBuilder().setCustomId('gw:set:reset').setLabel('Reset to Defaults').setStyle(ButtonStyle.Danger)
            )
        );

    return v2(container, MessageFlags.Ephemeral);
}

async function appearanceModal(guildId) {
    const s = await getSettings(guildId);
    return new ModalBuilder()
        .setCustomId('gw:set:appearance')
        .setTitle('Giveaway Appearance')
        .addComponents(
            textRow('emojis', 'Emojis (key=value, one per line)', {
                style: TextInputStyle.Paragraph,
                value: Object.entries(s.emojis).map(([k, v]) => `${k}=${v}`).join('\n'),
            }),
            textRow('texts', 'Texts (key=value, one per line)', {
                style: TextInputStyle.Paragraph,
                value: Object.entries(s.texts).map(([k, v]) => `${k}=${v}`).join('\n'),
            }),
            textRow('banner', 'Banner image URL (or leave default footer)', { required: false, value: s.bannerUrl, max: 500 })
        );
}

function parseKeyValues(raw, allowedKeys) {
    const out = {};
    const errors = [];
    for (const line of String(raw).split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const i = trimmed.indexOf('=');
        if (i < 1) {
            errors.push(`Bad line: \`${trimmed.slice(0, 40)}\``);
            continue;
        }
        const key = trimmed.slice(0, i).trim();
        const value = trimmed.slice(i + 1).trim();
        if (!allowedKeys.includes(key)) {
            errors.push(`Unknown key: \`${key}\``);
            continue;
        }
        out[key] = value;
    }
    return { out, errors };
}

/* ════════════════════════════════════════════════════════════════════════════
 *  SUBCOMMAND + COMPONENT HANDLERS
 * ════════════════════════════════════════════════════════════════════════════ */
async function findGiveaway(interaction, id) {
    return Giveaway.findOne({ giveawayId: String(id).trim().toUpperCase(), guildId: interaction.guildId }).lean();
}

async function handleCreateCommand(interaction) {
    const rawPing = interaction.options.getString('ping') || 'none';
    const ping = ['none', 'everyone', 'here'].includes(rawPing) ? rawPing : 'none';
    const channel = interaction.options.getChannel('channel');
    const endChannel = interaction.options.getChannel('end_channel');
    const role = interaction.options.getRole('required_role');
    return interaction.showModal(createModal(`gw:create:${ping}:${channel?.id || '0'}:${role?.id || '0'}:${endChannel?.id || '0'}`));
}

async function submitCreate(interaction, client, parts) {
    const [pingKey, channelId, roleId, endChannelId] = parts;
    const s = await getSettings(interaction.guildId);
    const e = s.emojis;

    if (!canManage(interaction.member, s)) {
        return interaction.reply(ephemeral(`${e.error} You don't have permission to manage giveaways.`));
    }

    const prize = interaction.fields.getTextInputValue('prize').trim();
    const durationRaw = interaction.fields.getTextInputValue('duration');
    const winnersRaw = interaction.fields.getTextInputValue('winners').trim();
    const title = interaction.fields.getTextInputValue('title').trim();
    const description = interaction.fields.getTextInputValue('description').trim();

    const ms = parseDuration(durationRaw);
    const { minDurationSec, maxDurationDays, maxWinners } = CONFIG.limits;
    if (ms === null) {
        return interaction.reply(ephemeral(`${e.error} Invalid duration. Use something like \`30s\`, \`10m\`, \`2h\`, \`1d\` or \`1d 12h\`.`));
    }
    if (ms < minDurationSec * 1000) {
        return interaction.reply(ephemeral(`${e.error} The duration must be at least ${formatDurationLimit(minDurationSec)}.`));
    }
    if (ms > maxDurationDays * 86_400_000) {
        return interaction.reply(ephemeral(`${e.error} The duration can't be longer than ${maxDurationDays} days.`));
    }
    const winnersCount = Number(winnersRaw);
    if (!Number.isInteger(winnersCount) || winnersCount < 1 || winnersCount > maxWinners) {
        return interaction.reply(ephemeral(`${e.error} Winners must be a whole number between 1 and ${maxWinners}.`));
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const channel = channelId !== '0' ? await interaction.guild.channels.fetch(channelId).catch(() => null) : interaction.channel;
    const botPerms = channel?.permissionsFor?.(interaction.guild.members.me);
    if (!channel?.isTextBased() || !botPerms?.has(PermissionFlagsBits.ViewChannel) || !botPerms?.has(PermissionFlagsBits.SendMessages)) {
        return interaction.editReply(`${e.error} I can't send messages in that channel.`);
    }

    let endChannel = null;
    if (endChannelId && endChannelId !== '0') {
        endChannel = await interaction.guild.channels.fetch(endChannelId).catch(() => null);
        const endPerms = endChannel?.permissionsFor?.(interaction.guild.members.me);
        if (!endChannel?.isTextBased() || !endPerms?.has(PermissionFlagsBits.ViewChannel) || !endPerms?.has(PermissionFlagsBits.SendMessages)) {
            return interaction.editReply(`${e.error} I can't send messages in the winner announcement channel.`);
        }
    }

    const giveawayId = await generateId();
    const doc = {
        giveawayId,
        guildId: interaction.guildId,
        channelId: channel.id,
        endChannelId: endChannel ? endChannel.id : '',
        hostId: interaction.user.id,
        title,
        prize,
        description,
        winnersCount,
        endsAt: new Date(Date.now() + ms),
        ping: pingKey === 'none' ? '' : pingKey,
        pingRoleId: pingKey === 'role' ? s.pingRoleId : '',
        requiredRoleId: roleId === '0' ? '' : roleId,
        entries: [],
        winners: [],
        ended: false,
        cancelled: false,
    };

    const files = footerFiles(s.bannerUrl);
    const msg = await channel.send({ ...buildGiveaway(doc, s), ...(files.length ? { files } : {}), allowedMentions: mentionsFor(doc) });
    doc.messageId = msg.id;
    try {
        await Giveaway.create(doc);
    } catch (err) {
        await msg.delete().catch(() => {});
        throw err;
    }

    await logEvent(client, doc, 'created', {
        by: interaction.user.id,
        lines: [
            `${e.clock} **Ends:** <t:${Math.floor(doc.endsAt.getTime() / 1000)}:F> (<t:${Math.floor(doc.endsAt.getTime() / 1000)}:R>)`,
            pingText(doc) ? `📣 **Ping:** ${pingText(doc)}` : null,
            doc.requiredRoleId ? `${e.lock} **Requirement:** <@&${doc.requiredRoleId}>` : null,
        ].filter(Boolean),
    });

    let note = '';
    if ((doc.ping === 'everyone' || doc.ping === 'here') && !botPerms.has(PermissionFlagsBits.MentionEveryone)) {
        note = `\n⚠️ I don't have the **Mention Everyone** permission in that channel, so the ping won't notify anyone.`;
    }
    return interaction.editReply(`${e.success} Successfully created giveaway. ${msg.url}${note}`);
}

async function handleEditCommand(interaction) {
    const s = await getSettings(interaction.guildId);
    const g = await findGiveaway(interaction, interaction.options.getString('id'));
    if (!g) return interaction.reply(ephemeral(`${s.emojis.error} No giveaway found with ID ${interaction.options.getString('id').toUpperCase()}.`));
    if (g.ended) return interaction.reply(ephemeral(`${s.emojis.error} That giveaway has already ended, so it can't be edited.`));
    return interaction.showModal(editModal(g));
}

async function submitEdit(interaction, client, [giveawayId]) {
    const s = await getSettings(interaction.guildId);
    const e = s.emojis;
    if (!canManage(interaction.member, s)) {
        return interaction.reply(ephemeral(`${e.error} You don't have permission to manage giveaways.`));
    }

    const g = await findGiveaway(interaction, giveawayId);
    if (!g) return interaction.reply(ephemeral(`${e.error} No giveaway found with ID ${giveawayId}.`));
    if (g.ended) return interaction.reply(ephemeral(`${e.error} That giveaway has already ended, so it can't be edited.`));

    const prize = interaction.fields.getTextInputValue('prize').trim();
    const durationRaw = interaction.fields.getTextInputValue('duration').trim();
    const winnersCount = Number(interaction.fields.getTextInputValue('winners').trim());
    const title = interaction.fields.getTextInputValue('title').trim();
    const description = interaction.fields.getTextInputValue('description').trim();

    const { minDurationSec, maxDurationDays, maxWinners } = CONFIG.limits;
    if (!Number.isInteger(winnersCount) || winnersCount < 1 || winnersCount > maxWinners) {
        return interaction.reply(ephemeral(`${e.error} Winners must be a whole number between 1 and ${maxWinners}.`));
    }

    let endsAt = new Date(g.endsAt);
    if (durationRaw) {
        const extend = durationRaw.startsWith('+');
        const ms = parseDuration(durationRaw.replace(/^\+/, ''));
        if (ms === null) return interaction.reply(ephemeral(`${e.error} Invalid duration. Use \`2h\` (from now) or \`+30m\` (extend).`));
        endsAt = new Date((extend ? endsAt.getTime() : Date.now()) + ms);
        if (endsAt.getTime() - Date.now() < minDurationSec * 1000) {
            return interaction.reply(ephemeral(`${e.error} The giveaway must end at least ${formatDurationLimit(minDurationSec)} from now.`));
        }
        if (endsAt.getTime() - Date.now() > maxDurationDays * 86_400_000) {
            return interaction.reply(ephemeral(`${e.error} The duration can't be longer than ${maxDurationDays} days.`));
        }
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const updated = await Giveaway.findOneAndUpdate(
        { giveawayId, ended: false },
        { $set: { prize, title, description, winnersCount, endsAt } },
        { new: true }
    ).lean();
    if (!updated) return interaction.editReply(`${e.error} That giveaway has just ended, so it can't be edited.`);

    const changes = [];
    if (g.prize !== prize) changes.push(`${e.prize} **Prize:** \`${g.prize}\` → \`${prize}\``);
    if ((g.title || '') !== title) changes.push(`✏️ **Title:** \`${g.title || 'none'}\` → \`${title || 'none'}\``);
    if (g.winnersCount !== winnersCount) changes.push(`${e.winners} **Winners:** \`${g.winnersCount}\` → \`${winnersCount}\``);
    if (new Date(g.endsAt).getTime() !== endsAt.getTime()) {
        changes.push(
            `${e.clock} **Ends:** <t:${Math.floor(new Date(g.endsAt).getTime() / 1000)}:f> → <t:${Math.floor(endsAt.getTime() / 1000)}:f>`
        );
    }
    if ((g.description || '') !== description) changes.push(`📝 **Description** changed`);

    await refreshMessage(client, updated);
    if (changes.length) await logEvent(client, updated, 'edited', { by: interaction.user.id, lines: changes });

    return interaction.editReply({
        content: changes.length
            ? `${e.success} Giveaway ${giveawayId} updated.\n${changes.join('\n')}`
            : `${e.success} Nothing was changed on giveaway ${giveawayId}.`,
        allowedMentions: { parse: [] },
    });
}

async function handleEnd(interaction, client) {
    const s = await getSettings(interaction.guildId);
    const id = interaction.options.getString('id').trim().toUpperCase();
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const g = await findGiveaway(interaction, id);
    if (!g) return interaction.editReply(`${s.emojis.error} No giveaway found with ID ${id}.`);
    if (g.ended) return interaction.editReply(`${s.emojis.error} Giveaway ${id} has already ended.`);

    await endGiveaway(client, id, { endedBy: interaction.user.id });
    return interaction.editReply(`${s.emojis.success} Giveaway ${id} has been ended.`);
}

async function handleReroll(interaction, client) {
    const s = await getSettings(interaction.guildId);
    const e = s.emojis;
    const id = interaction.options.getString('id').trim().toUpperCase();
    const countOpt = interaction.options.getInteger('winners');
    await interaction.deferReply();

    const g = await findGiveaway(interaction, id);
    if (!g) return interaction.editReply(`${e.error} No giveaway found with ID ${id}.`);
    if (!g.ended || g.cancelled) return interaction.editReply(`${e.error} Giveaway ${id} hasn't ended yet (or was cancelled).`);

    const count = countOpt || g.winnersCount;
    const winners = await pickWinners(interaction.guild, g, s, count, g.winners || []);
    if (!winners.length) return interaction.editReply(`${e.error} There are no other valid entries to reroll for giveaway ${id}.`);

    const updated = await Giveaway.findOneAndUpdate({ giveawayId: id }, { $set: { winners } }, { new: true }).lean();
    await refreshMessage(client, updated);
    await dmWinners(client, updated, s, winners, interaction.guild);
    await logEvent(client, updated, 'rerolled', { by: interaction.user.id });

    const list = winners.map((w) => `<@${w}>`).join(', ');
    const endChannelId = g.endChannelId || g.channelId;
    if (interaction.channelId !== endChannelId) await announceWinners(client, updated, s, winners, { reroll: true });
    return interaction.editReply({
        content: fill(s.texts.rerollMessage, { id, winners: list, prize: g.prize, party: e.party, success: e.success }),
        allowedMentions: { users: winners, parse: [] },
    });
}

async function handleCancel(interaction, client) {
    const s = await getSettings(interaction.guildId);
    const id = interaction.options.getString('id').trim().toUpperCase();
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const g = await findGiveaway(interaction, id);
    if (!g) return interaction.editReply(`${s.emojis.error} No giveaway found with ID ${id}.`);
    if (g.ended) return interaction.editReply(`${s.emojis.error} Giveaway ${id} has already ended.`);

    await cancelGiveaway(client, id, interaction.user.id);
    return interaction.editReply(`${s.emojis.success} Giveaway ${id} was cancelled. No winners were picked.`);
}

async function handleList(interaction) {
    const s = await getSettings(interaction.guildId);
    const e = s.emojis;
    const active = await Giveaway.find({ guildId: interaction.guildId, ended: false }).sort({ endsAt: 1 }).limit(15).lean();

    const container = new ContainerBuilder().addTextDisplayComponents(td(`## ${e.party} Active Giveaways`)).addSeparatorComponents(sep());
    if (!active.length) {
        container.addTextDisplayComponents(td('There are no active giveaways right now.'));
    } else {
        const lines = active.map(
            (g) =>
                `**${g.giveawayId}** — ${e.prize} ${g.prize}\n` +
                `${e.clock} <t:${Math.floor(new Date(g.endsAt).getTime() / 1000)}:R> · ${e.entries} ${g.entries.length} · ${e.winners} ${g.winnersCount} · <#${g.channelId}> · [Jump](${jumpLink(g)})`
        );
        container.addTextDisplayComponents(td(lines.join('\n\n')));
    }
    return interaction.reply(v2(container, MessageFlags.Ephemeral));
}

async function handleParticipants(interaction) {
    const s = await getSettings(interaction.guildId);
    const id = interaction.options.getString('id').trim().toUpperCase();
    const g = await findGiveaway(interaction, id);
    if (!g) return interaction.reply(ephemeral(`${s.emojis.error} No giveaway found with ID ${id}.`));
    return interaction.reply(participantsPanel(g, s));
}

async function handleJoin(interaction, client, giveawayId) {
    const s = await getSettings(interaction.guildId);
    const e = s.emojis;
    const g = await Giveaway.findOne({ giveawayId }).lean();

    if (!g || g.ended || g.cancelled) return interaction.reply(ephemeral(`${e.error} This giveaway has already ended.`));
    if (g.requiredRoleId && !interaction.member.roles.cache.has(g.requiredRoleId)) {
        return interaction.reply(ephemeral(`${e.lock} You need the <@&${g.requiredRoleId}> role to enter this giveaway.`, { allowedMentions: { parse: [] } }));
    }

    if (g.entries.includes(interaction.user.id)) {
        const leave = new ButtonBuilder().setCustomId(`gw:leave:${giveawayId}`).setLabel('Leave Giveaway').setStyle(ButtonStyle.Danger);
        return interaction.reply(
            ephemeral(`${e.success} You're already entered in this giveaway.`, {
                components: [new ActionRowBuilder().addComponents(leave)],
            })
        );
    }

    await Giveaway.updateOne({ giveawayId, ended: false, cancelled: false }, { $addToSet: { entries: interaction.user.id } });
    await interaction.reply(ephemeral(`${e.success} You have entered the giveaway for **${g.prize}**. Good luck!`));

    scheduleRefresh(client, giveawayId);
    logEvent(client, g, 'joined', { by: interaction.user.id });
}

async function handleLeave(interaction, client, giveawayId) {
    const s = await getSettings(interaction.guildId);
    const g = await Giveaway.findOne({ giveawayId }).lean();
    if (!g || g.ended || g.cancelled) {
        return interaction.update({ content: `${s.emojis.error} This giveaway has already ended.`, components: [], allowedMentions: { parse: [] } });
    }
    await Giveaway.updateOne({ giveawayId, ended: false }, { $pull: { entries: interaction.user.id } });
    await interaction.update({ content: `${s.emojis.success} You left the giveaway.`, components: [], allowedMentions: { parse: [] } });
    scheduleRefresh(client, giveawayId);
    logEvent(client, g, 'left', { by: interaction.user.id });
}

async function handleEntriesButton(interaction, giveawayId) {
    const s = await getSettings(interaction.guildId);
    const g = await Giveaway.findOne({ giveawayId }).lean();
    if (!g) return interaction.reply(ephemeral(`${s.emojis.error} That giveaway no longer exists.`));
    if (!s.publicParticipants && !canManage(interaction.member, s)) {
        return interaction.reply(ephemeral(`${s.emojis.error} The entries list is hidden.`));
    }
    return interaction.reply(participantsPanel(g, s));
}

/* ── Settings ─────────────────────────────────────────────────────────────── */
async function handleSettingsComponent(interaction, client, parts) {
    const s0 = await getSettings(interaction.guildId);
    if (!canEditSettings(interaction)) {
        return interaction.reply(ephemeral(`${s0.emojis.error} You do not have permission to manage giveaways.`));
    }

    const [kind, arg] = parts;
    const gid = interaction.guildId;

    if (kind === 'log') {
        await saveSettings(gid, { logChannelId: interaction.values[0] || '' });
        return interaction.update(await buildSettingsPanel(gid));
    }
    if (kind === 'managers') {
        await saveSettings(gid, { managerRoleIds: interaction.values });
        return interaction.update(await buildSettingsPanel(gid));
    }
    if (kind === 'pingrole') {
        await saveSettings(gid, { pingRoleId: interaction.values[0] || '' });
        return interaction.update(await buildSettingsPanel(gid));
    }
    if (kind === 'toggle') {
        const map = { dm: 'dmWinners', logjoins: 'logJoins', public: 'publicParticipants' };
        const key = map[arg];
        if (key) await saveSettings(gid, { [key]: !s0[key] });
        return interaction.update(await buildSettingsPanel(gid));
    }
    if (kind === 'reset') {
        await GiveawaySettings.deleteOne({ guildId: gid });
        settingsCache.delete(gid);
        return interaction.update(await buildSettingsPanel(gid));
    }
    if (kind === 'appearance') {
        if (interaction.isModalSubmit()) {
            const emojiParsed = parseKeyValues(interaction.fields.getTextInputValue('emojis'), Object.keys(CONFIG.emojis));
            const textParsed = parseKeyValues(interaction.fields.getTextInputValue('texts'), Object.keys(CONFIG.texts));
            const banner = interaction.fields.getTextInputValue('banner').trim();

            const errors = [...emojiParsed.errors, ...textParsed.errors];
            for (const [k, v] of Object.entries(emojiParsed.out)) {
                if (!isValidEmoji(v)) errors.push(`Invalid emoji for \`${k}\`: ${v || '(empty)'}`);
            }
            if (banner && banner !== FOOTER_ATTACHMENT && !/^https?:\/\/\S+$/i.test(banner)) errors.push('The banner must be a valid https:// image link.');
            if (errors.length) {
                return interaction.reply(ephemeral(`${s0.emojis.error} Nothing was saved:\n${errors.slice(0, 8).map((x) => `• ${x}`).join('\n')}`));
            }

            await saveSettings(gid, {
                emojis: { ...s0.emojis, ...emojiParsed.out },
                texts: { ...s0.texts, ...textParsed.out },
                bannerUrl: banner,
            });
            const panel = await buildSettingsPanel(gid);
            return interaction.isFromMessage() ? interaction.update(panel) : interaction.reply(panel);
        }
        return interaction.showModal(await appearanceModal(gid));
    }
    return false;
}

/* ════════════════════════════════════════════════════════════════════════════
 *  TIMER (ends giveaways on schedule, survives restarts)
 * ════════════════════════════════════════════════════════════════════════════ */
let pollerStarted = false;
function initializeGiveaways(client) {
    if (pollerStarted) return;
    pollerStarted = true;

    let busy = false;
    const tick = async () => {
        if (busy) return;
        busy = true;
        try {
            const due = await Giveaway.find({ ended: false, cancelled: false, endsAt: { $lte: new Date() } })
                .select('giveawayId')
                .lean();
            for (const d of due) {
                await endGiveaway(client, d.giveawayId).catch((err) =>
                    console.error(`[giveaway] failed to end ${d.giveawayId}:`, err)
                );
            }
        } catch (err) {
            console.error('[giveaway] timer error:', err);
        } finally {
            busy = false;
        }
    };

    setInterval(tick, CONFIG.pollIntervalMs);
    tick();
    console.log('[giveaway] timer started.');
}

/* ════════════════════════════════════════════════════════════════════════════
 *  SLASH COMMAND DEFINITION
 * ════════════════════════════════════════════════════════════════════════════ */
const idOption = (o, desc = 'The giveaway ID') =>
    o.setName('id').setDescription(desc).setRequired(true).setAutocomplete(true);

const data = new SlashCommandBuilder()
    .setName('giveaway')
    .setDescription('Manage giveaways')
    .setDMPermission(false)
    .addSubcommand((sc) =>
        sc
            .setName('create')
            .setDescription('Create a giveaway')
            .addStringOption((o) =>
                o
                    .setName('ping')
                    .setDescription('Who should be pinged when the giveaway starts?')
                    .addChoices(
                        { name: 'No ping', value: 'none' },
                        { name: '@everyone', value: 'everyone' },
                        { name: '@here', value: 'here' }
                    )
            )
            .addChannelOption((o) =>
                o
                    .setName('channel')
                    .setDescription('Channel to post the giveaway in (default: this channel)')
                    .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
            )
            .addChannelOption((o) =>
                o
                    .setName('end_channel')
                    .setDescription('Channel for the winner announcement when the giveaway ends (default: same channel)')
                    .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
            )
            .addRoleOption((o) => o.setName('required_role').setDescription('Only members with this role can enter'))
    )
    .addSubcommand((sc) => sc.setName('edit').setDescription('Edit an active giveaway (title, prize, duration, winners...)').addStringOption((o) => idOption(o)))
    .addSubcommand((sc) => sc.setName('end').setDescription('End a giveaway now').addStringOption((o) => idOption(o)))
    .addSubcommand((sc) =>
        sc
            .setName('reroll')
            .setDescription('Reroll the winners of an ended giveaway')
            .addStringOption((o) => idOption(o))
            .addIntegerOption((o) =>
                o.setName('winners').setDescription('How many new winners to pick (default: original amount)').setMinValue(1).setMaxValue(CONFIG.limits.maxWinners)
            )
    )
    .addSubcommand((sc) => sc.setName('cancel').setDescription('Cancel a giveaway without picking winners').addStringOption((o) => idOption(o)))
    .addSubcommand((sc) => sc.setName('list').setDescription('List all active giveaways'))
    .addSubcommand((sc) => sc.setName('participants').setDescription('Show everyone who entered a giveaway').addStringOption((o) => idOption(o)))
    .addSubcommand((sc) => sc.setName('settings').setDescription('Configure the giveaway system (log channel, emojis, roles...)'));

/* ════════════════════════════════════════════════════════════════════════════
 *  EXPORTS (index.js reads: data, execute, handleComponent, autocomplete, initializeGiveaways)
 * ════════════════════════════════════════════════════════════════════════════ */
module.exports = {
    data,

    async execute(interaction, client) {
        const s = await getSettings(interaction.guildId);
        if (!canManage(interaction.member, s)) {
            return interaction.reply(ephemeral(`${s.emojis.error} You don't have permission to manage giveaways.`));
        }

        switch (interaction.options.getSubcommand()) {
            case 'create': return handleCreateCommand(interaction);
            case 'edit': return handleEditCommand(interaction);
            case 'end': return handleEnd(interaction, client);
            case 'reroll': return handleReroll(interaction, client);
            case 'cancel': return handleCancel(interaction, client);
            case 'list': return handleList(interaction);
            case 'participants': return handleParticipants(interaction);
            case 'settings':
                if (!canEditSettings(interaction)) {
                    return interaction.reply(ephemeral(`${s.emojis.error} You do not have permission to manage giveaways.`));
                }
                return interaction.reply(await buildSettingsPanel(interaction.guildId));
        }
    },

    async autocomplete(interaction) {
        const s = await getSettings(interaction.guildId);
        if (!canManage(interaction.member, s)) return interaction.respond([]);

        const focused = interaction.options.getFocused().toLowerCase();
        const docs = await Giveaway.find({ guildId: interaction.guildId }).sort({ createdAt: -1 }).limit(50).lean();
        const choices = docs
            .filter((g) => g.giveawayId.toLowerCase().includes(focused) || g.prize.toLowerCase().includes(focused))
            .slice(0, 25)
            .map((g) => ({
                name: `${g.giveawayId} • ${g.prize} (${g.cancelled ? 'cancelled' : g.ended ? 'ended' : 'active'})`.slice(0, 100),
                value: g.giveawayId,
            }));
        return interaction.respond(choices);
    },

    // Called by index.js for every button / select menu / modal. Returns true when the interaction was ours.
    async handleComponent(interaction, client) {
        const customId = interaction.customId;
        if (typeof customId !== 'string' || !customId.startsWith('gw:')) return false;

        const [, action, ...rest] = customId.split(':');
        try {
            switch (action) {
                case 'join': await handleJoin(interaction, client, rest[0]); break;
                case 'leave': await handleLeave(interaction, client, rest[0]); break;
                case 'list': await handleEntriesButton(interaction, rest[0]); break;
                case 'create': await submitCreate(interaction, client, rest); break;
                case 'edit': await submitEdit(interaction, client, rest); break;
                case 'set': await handleSettingsComponent(interaction, client, rest); break;
                default: return false;
            }
        } catch (err) {
            console.error(`[giveaway] error in "${customId}":`, err);
            const msg = ephemeral('Something went wrong while handling that giveaway action.');
            if (interaction.deferred) await interaction.editReply({ content: msg.content }).catch(() => {});
            else if (!interaction.replied) await interaction.reply(msg).catch(() => {});
        }
        return true;
    },

    initializeGiveaways,

    // exposed for testing / other modules
    _internal: { CONFIG, parseDuration, buildGiveaway, parseEmoji, endGiveaway, logEvent },
};