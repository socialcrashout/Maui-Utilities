const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    MessageFlags,
} = require('discord.js');
const Giveaway = require('../utils/Giveaway');
const { parseDuration, formatDuration } = require('../utils/duration');
const { buildModContainer, containerPayload } = require('../utils/modcontainer');
const giveawayManager = require('../utils/giveawayManager');

function privatePayload(heading, description) {
    return containerPayload(buildModContainer({ heading, description }), {
        flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2,
    });
}

function parseMessageId(input) {
    if (!input) return null;
    const trimmed = input.trim();
    const linkMatch = trimmed.match(/\/channels\/\d+\/\d+\/(\d{17,20})/);
    if (linkMatch) return linkMatch[1];
    if (/^\d{17,20}$/.test(trimmed)) return trimmed;
    return null;
}

const GIVEAWAY_TZ = 'America/New_York';

function zonedTimeToDate(year, month, day, hour, minute) {
    const fmt = new Intl.DateTimeFormat('en-US', {
        timeZone: GIVEAWAY_TZ,
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    });
    const guess = Date.UTC(year, month - 1, day, hour, minute);
    const parts = Object.fromEntries(fmt.formatToParts(new Date(guess)).map(p => [p.type, p.value]));
    const asUTC = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
    return new Date(guess - (asUTC - guess));
}

function parseEndDate(input) {
    if (!input) return null;
    const t = input.trim();

    if (/^\d{10,13}$/.test(t)) {
        const ms = t.length === 10 ? Number(t) * 1000 : Number(t);
        const d = new Date(ms);
        return Number.isNaN(d.getTime()) ? null : d;
    }

    // ISO with timezone, or <t:unix:...> mention, or Discord snowflake-like timestamps
    if (/^<t:\d{10,13}(?::[a-zA-Z])?>$/.test(t)) {
        const unix = Number(t.replace(/[^0-9]/g, ''));
        return new Date(unix < 1e12 ? unix * 1000 : unix);
    }
    if (/T/.test(t) && /(Z|[+-]\d{2}:?\d{2})$/i.test(t)) {
        const d = new Date(t);
        return Number.isNaN(d.getTime()) ? null : d;
    }

    const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2})(?::(\d{2}))?)?$/.exec(t);
    if (m) {
        const year = +m[1], month = +m[2], day = +m[3], hour = +(m[4] ?? 0), minute = +(m[5] ?? 0);
        if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
        const d = zonedTimeToDate(year, month, day, hour, minute);
        // Reject dates that rolled over (like Feb 30).
        const check = new Intl.DateTimeFormat('en-CA', { timeZone: GIVEAWAY_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
        if (check !== `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`) return null;
        return d;
    }

    const d = new Date(t);
    return Number.isNaN(d.getTime()) ? null : d;
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('giveaway')
        .setDescription('Start, end, or reroll giveaways')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
        .addSubcommand(sub =>
            sub
                .setName('start')
                .setDescription('Start a new giveaway in this channel')
                .addStringOption(option =>
                    option.setName('prize').setDescription('What the winner gets').setRequired(true).setMaxLength(200))
                .addStringOption(option =>
                    option.setName('duration').setDescription('How long it runs, like 10m, 2h, 1d, 1w').setRequired(true))
                .addIntegerOption(option =>
                    option.setName('winners').setDescription('How many winners (default 1)').setMinValue(1).setMaxValue(20))
                .addStringOption(option =>
                    option.setName('ping')
                        .setDescription('Who to ping when the giveaway starts (default: no ping)')
                        .setRequired(false)
                        .addChoices(
                            { name: 'Everyone', value: 'everyone' },
                            { name: 'Here', value: 'here' },
                        ))
        )
        .addSubcommand(sub =>
            sub
                .setName('end')
                .setDescription('End a giveaway early and pick winners')
                .addStringOption(option =>
                    option.setName('message_id').setDescription('Giveaway message ID or link').setRequired(true))
        )
        .addSubcommand(sub =>
            sub
                .setName('reroll')
                .setDescription('Pick new winners for an ended giveaway')
                .addStringOption(option =>
                    option.setName('message_id').setDescription('Giveaway message ID or link').setRequired(true))
        )
        .addSubcommand(sub =>
            sub
                .setName('edit')
                .setDescription('Edit an active giveaway')
                .addStringOption(option =>
                    option.setName('message_id').setDescription('Giveaway message ID or link').setRequired(true))
                .addStringOption(option =>
                    option.setName('prize').setDescription('New prize').setMaxLength(200))
                .addStringOption(option =>
                    option.setName('duration').setDescription('New length from now, like 10m, 2h, 1d').setRequired(false))
                .addStringOption(option =>
                    option.setName('end_date').setDescription('Exact end date/time, like 2026-12-31 18:00 (Eastern) or unix').setRequired(false))
                .addIntegerOption(option =>
                    option.setName('winners').setDescription('New number of winners').setMinValue(1).setMaxValue(20))
        )
        .addSubcommand(sub =>
            sub
                .setName('list')
                .setDescription('List all active giveaways')
        ),

    async execute(interaction) {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)) {
            return interaction.reply(privatePayload('❌ Missing permission', 'You need the Manage Messages permission to use this command.'));
        }

        const subcommand = interaction.options.getSubcommand();

        if (subcommand === 'start') {
            const prize = interaction.options.getString('prize').trim();
            const durationInput = interaction.options.getString('duration');
            const winners = interaction.options.getInteger('winners') ?? 1;
            const ping = interaction.options.getString('ping') || null;
            const durationMs = parseDuration(durationInput, { cap: false });

            if (!durationMs) {
                return interaction.reply(privatePayload('❌ Invalid duration', 'Use a format like `10m`, `2h`, `1d`, or `1w`.'));
            }

            await interaction.deferReply({ flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2 });

            try {
                const channel = interaction.channel;
                if (!channel?.isTextBased?.()) {
                    return interaction.editReply(privatePayload('❌ Invalid channel', 'Use this command in a text channel.'));
                }

                const gw = await giveawayManager.startGiveaway({
                    client: interaction.client,
                    guildId: interaction.guildId,
                    channel,
                    hostId: interaction.user.id,
                    prize,
                    winners,
                    durationMs,
                    ping,
                });

                return interaction.editReply(privatePayload(
                    '🎉 Giveaway started',
                    `**Prize:** ${gw.prize}\n**Winners:** ${gw.winners}\n**Length:** ${formatDuration(durationMs)}\n**Ping:** ${gw.ping ? (gw.ping === 'everyone' ? '@everyone' : '@here') : 'None'}\n**Message:** https://discord.com/channels/${gw.guildId}/${gw.channelId}/${gw.messageId}`
                ));
            } catch (err) {
                console.error('Failed to start giveaway:', err);
                return interaction.editReply(privatePayload('❌ Could not start giveaway', 'Please try again in a moment.'));
            }
        }

        if (subcommand === 'list') {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2 });
            const active = await Giveaway.find({ guildId: interaction.guildId, ended: false }).sort({ endsAt: 1 }).catch(() => []);
            if (!active.length) {
                return interaction.editReply(privatePayload('🎉 Active Giveaways', 'No active giveaways right now.'));
            }
            const lines = active.slice(0, 20).map(gw => {
                const unix = Math.floor(new Date(gw.endsAt).getTime() / 1000);
                const link = gw.messageId
                    ? `https://discord.com/channels/${gw.guildId}/${gw.channelId}/${gw.messageId}`
                    : null;
                return `**${gw.prize}**\nWinners: ${gw.winners} • Entries: ${gw.entries.length} • Ends: <t:${unix}:R>${link ? ` • [Jump](${link})` : ''}`;
            });
            if (active.length > 20) lines.push(`…and ${active.length - 20} more.`);
            return interaction.editReply(containerPayload(buildModContainer({
                heading: '🎉 Active Giveaways',
                description: lines.join('\n\n'),
            }), {
                flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2,
                allowedMentions: { parse: [] },
            }));
        }

        const messageId = parseMessageId(interaction.options.getString('message_id'));
        if (!messageId) {
            return interaction.reply(privatePayload('❌ Invalid message', 'Give a message ID or a link to the giveaway message.'));
        }

        const gw = await Giveaway.findOne({ messageId }).catch(() => null);
        if (!gw) {
            return interaction.reply(privatePayload('❌ Giveaway not found', 'No giveaway exists for that message.'));
        }

        if (subcommand === 'edit') {
            if (gw.ended) {
                return interaction.reply(privatePayload('❌ Giveaway ended', 'Ended giveaways cannot be edited. Start a new giveaway instead.'));
            }
            const newPrize = interaction.options.getString('prize');
            const newDurationInput = interaction.options.getString('duration');
            const newEndDateInput = interaction.options.getString('end_date');
            const newWinners = interaction.options.getInteger('winners');

            if (newPrize == null && newDurationInput == null && newEndDateInput == null && newWinners == null) {
                return interaction.reply(privatePayload('❌ Nothing to edit', 'Give at least one of: `prize`, `duration`, `end_date`, or `winners`.'));
            }

            if (newDurationInput != null && newEndDateInput != null) {
                return interaction.reply(privatePayload('❌ Pick one time option', 'Give either `duration` or `end_date`, not both.'));
            }

            let newEndsAt = null;
            if (newDurationInput != null) {
                const newDurationMs = parseDuration(newDurationInput, { cap: false });
                if (!newDurationMs) {
                    return interaction.reply(privatePayload('❌ Invalid duration', 'Use a format like `10m`, `2h`, `1d`, or `1w`.'));
                }
                newEndsAt = new Date(Date.now() + newDurationMs);
            }
            if (newEndDateInput != null) {
                newEndsAt = parseEndDate(newEndDateInput);
                if (!newEndsAt) {
                    return interaction.reply(privatePayload('❌ Invalid end date', 'Use a format like `2026-12-31 18:00`, `2026-12-31T18:00:00Z`, or a unix timestamp in seconds.'));
                }
                if (newEndsAt.getTime() <= Date.now()) {
                    return interaction.reply(privatePayload('❌ End date is in the past', 'Give a date and time in the future.'));
                }
            }

            await interaction.deferReply({ flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2 });
            try {
                const changes = [];
                if (newPrize != null) {
                    const trimmed = newPrize.trim();
                    if (!trimmed) {
                        return interaction.editReply(privatePayload('❌ Invalid prize', 'The prize cannot be empty.'));
                    }
                    gw.prize = trimmed;
                    changes.push(`**Prize:** ${trimmed}`);
                }
                if (newWinners != null) {
                    gw.winners = newWinners;
                    changes.push(`**Winners:** ${newWinners}`);
                }
                if (newEndsAt != null) {
                    gw.endsAt = newEndsAt;
                    const unix = Math.floor(gw.endsAt.getTime() / 1000);
                    changes.push(`**Ends:** <t:${unix}:R> (<t:${unix}:f>)`);
                }
                await gw.save();
                await giveawayManager.refreshGiveawayMessage(interaction.client, gw);
                if (newEndsAt != null) giveawayManager.scheduleTimer(interaction.client, gw);
                return interaction.editReply(privatePayload('✏️ Giveaway updated', changes.join('\n')));
            } catch (err) {
                console.error('Failed to edit giveaway:', err);
                return interaction.editReply(privatePayload('❌ Could not update giveaway', 'Please try again in a moment.'));
            }
        }

        if (subcommand === 'end') {
            if (gw.ended) {
                return interaction.reply(privatePayload('ℹ️ Already ended', 'This giveaway has already ended. Use `/giveaway reroll` to pick new winners.'));
            }
            await interaction.deferReply({ flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2 });
            const ended = await giveawayManager.endGiveaway(interaction.client, gw._id);
            if (!ended) {
                return interaction.editReply(privatePayload('ℹ️ Already ended', 'This giveaway has already ended.'));
            }
            const winnerText = ended.winnerIds.length
                ? ended.winnerIds.map(id => `<@${id}>`).join(', ')
                : 'No valid entries';
            return interaction.editReply(privatePayload('🏁 Giveaway ended', `**Prize:** ${ended.prize}\n**Winners:** ${winnerText}`));
        }

        // reroll
        if (!gw.ended) {
            return interaction.reply(privatePayload('⚠️ Giveaway still active', 'End the giveaway first with `/giveaway end`.'));
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2 });
        const rerolled = await giveawayManager.rerollGiveaway(interaction.client, gw);
        const winnerText = rerolled.winnerIds.length
            ? rerolled.winnerIds.map(id => `<@${id}>`).join(', ')
            : 'No valid entries';
        return interaction.editReply(privatePayload('🔄 Winners rerolled', `**Prize:** ${rerolled.prize}\n**New winners:** ${winnerText}`));
    },
};
