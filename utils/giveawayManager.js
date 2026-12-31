const crypto = require('crypto');
const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    SeparatorBuilder,
    SeparatorSpacingSize,
    TextDisplayBuilder,
    MessageFlags,
} = require('discord.js');
const Giveaway = require('./Giveaway');
const { buildModContainer, containerPayload } = require('./modcontainer');

const MAX_TIMEOUT_MS = 2_147_483_647; // setTimeout limit (~24.8 days)
const timers = new Map();

function buildGiveawayContainer(gw) {
    const container = new ContainerBuilder();
    const endUnix = Math.floor(new Date(gw.endsAt).getTime() / 1000);

    const heading = gw.ended
        ? '## <:mdecorated:1585139746705907723>  GIVEAWAY ENDED'
        : '## <:mdecorated:1585139746705907723>  GIVEAWAY';
    const pingLine = !gw.ended && (gw.ping === 'everyone' || gw.ping === 'here')
        ? (gw.ping === 'everyone' ? '@everyone' : '@here')
        : null;
    container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(pingLine ? `${pingLine}\n${heading}` : heading)
    );
    container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`### ${gw.prize}`)
    );
    container.addSeparatorComponents(
        new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small)
    );

    const lines = [];
    if (gw.ended) {
        const winners = gw.winnerIds.length
            ? gw.winnerIds.map(id => `<@${id}>`).join(', ')
            : 'No valid entries';
        lines.push(`> **Winners:** ${winners}`);
    } else {
        lines.push(`> **Winners:** ${gw.winners}`);
        lines.push(`> **Ends:** <t:${endUnix}:R> (<t:${endUnix}:f>)`);
    }
    lines.push(`> **Hosted by:** <@${gw.hostId}>`);
    lines.push(`> **Entries:** ${gw.entries.length}`);
    if (gw.ended && gw.endedAt) {
        lines.push(`> **Ended:** <t:${Math.floor(new Date(gw.endedAt).getTime() / 1000)}:f>`);
    }

    container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(lines.join('\n'))
    );

    if (!gw.ended) {
        container.addSeparatorComponents(
            new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Small)
        );
        container.addTextDisplayComponents(
            new TextDisplayBuilder().setContent('-# Click the button below to enter or leave the giveaway.')
        );
    }

    return container;
}

function buildGiveawayRow(gw) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`giveaway:enter:${gw._id}`)
            .setLabel('Enter Giveaway')
            .setEmoji('<:cookie1:1487679307819122860>')
            .setStyle(ButtonStyle.Success)
    );
}

function buildGiveawayPayload(gw) {
    const components = [buildGiveawayContainer(gw)];
    if (!gw.ended) components.push(buildGiveawayRow(gw));
    const payload = {
        components,
        flags: MessageFlags.IsComponentsV2,
        allowedMentions: { parse: [], users: gw.ended ? gw.winnerIds : [gw.hostId] },
    };
    if (!gw.ended && (gw.ping === 'everyone' || gw.ping === 'here')) {
        payload.allowedMentions.parse = ['everyone'];
    }
    return payload;
}

function pickWinners(entries, count) {
    const pool = [...new Set(entries)];
    const winners = [];
    while (winners.length < count && pool.length) {
        const index = crypto.randomInt(pool.length);
        winners.push(pool.splice(index, 1)[0]);
    }
    return winners;
}

async function fetchTextChannel(client, channelId) {
    const fromCache = client.channels.cache.get(channelId);
    if (fromCache?.isTextBased?.()) return fromCache;
    const fetched = await client.channels.fetch(channelId).catch(() => null);
    return fetched?.isTextBased?.() ? fetched : null;
}

async function refreshGiveawayMessage(client, gw) {
    const channel = await fetchTextChannel(client, gw.channelId);
    if (!channel || !gw.messageId) return;
    const message = await channel.messages.fetch(gw.messageId).catch(() => null);
    if (!message) return;
    await message.edit(buildGiveawayPayload(gw)).catch(err => {
        console.error(`Failed to update giveaway message ${gw.messageId}:`, err);
    });
}

function clearTimer(id) {
    const timer = timers.get(String(id));
    if (timer) {
        clearTimeout(timer);
        timers.delete(String(id));
    }
}

function scheduleTimer(client, gw) {
    clearTimer(gw._id);
    const delay = new Date(gw.endsAt).getTime() - Date.now();
    const wait = Math.max(0, Math.min(delay, MAX_TIMEOUT_MS));
    const timer = setTimeout(async () => {
        try {
            if (new Date(gw.endsAt).getTime() > Date.now()) {
                // Still far away (long giveaway); check again later.
                const fresh = await Giveaway.findById(gw._id);
                if (fresh && !fresh.ended) scheduleTimer(client, fresh);
                return;
            }
            await endGiveaway(client, gw._id);
        } catch (err) {
            console.error('Failed to end giveaway:', err);
        }
    }, wait);
    timers.set(String(gw._id), timer);
}

async function startGiveaway({ client, guildId, channel, hostId, prize, winners, durationMs, ping }) {
    const gw = await Giveaway.create({
        guildId,
        channelId: channel.id,
        hostId,
        prize,
        winners,
        ping: ping || null,
        endsAt: new Date(Date.now() + durationMs),
    });

    const message = await channel.send(buildGiveawayPayload(gw));
    gw.messageId = message.id;
    await gw.save();

    scheduleTimer(client, gw);
    return gw;
}

async function endGiveaway(client, giveawayId) {
    const gw = await Giveaway.findOneAndUpdate(
        { _id: giveawayId, ended: false },
        { $set: { ended: true, endedAt: new Date() } },
        { new: true }
    );
    if (!gw) return null;

    clearTimer(gw._id);
    gw.winnerIds = pickWinners(gw.entries, gw.winners);
    await gw.save();
    await refreshGiveawayMessage(client, gw);
    return gw;
}

async function rerollGiveaway(client, gw) {
    gw.winnerIds = pickWinners(gw.entries, gw.winners);
    await gw.save();
    await refreshGiveawayMessage(client, gw);
    return gw;
}

function ephemeral(heading, description) {
    return containerPayload(buildModContainer({ heading, description }), {
        flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2,
    });
}

async function handleInteraction(interaction) {
    if (!interaction.isButton()) return;
    if (!interaction.customId.startsWith('giveaway:enter:')) return;

    const giveawayId = interaction.customId.split(':')[2];
    try {
        const gw = await Giveaway.findById(giveawayId).catch(() => null);
        if (!gw) {
            return interaction.reply(ephemeral('❌ Giveaway not found', 'This giveaway no longer exists.'));
        }
        if (gw.ended) {
            return interaction.reply(ephemeral('❌ Giveaway ended', 'This giveaway has already ended.'));
        }

        const alreadyEntered = gw.entries.includes(interaction.user.id);
        const update = alreadyEntered
            ? await Giveaway.updateOne({ _id: gw._id, ended: false }, { $pull: { entries: interaction.user.id } })
            : await Giveaway.updateOne({ _id: gw._id, ended: false }, { $addToSet: { entries: interaction.user.id } });

        if (!update.modifiedCount && !alreadyEntered) {
            return interaction.reply(ephemeral('❌ Giveaway ended', 'This giveaway has already ended.'));
        }

        const fresh = await Giveaway.findById(gw._id);
        if (fresh) await refreshGiveawayMessage(interaction.client, fresh);

        if (alreadyEntered) {
            return interaction.reply(ephemeral('↩️ Entry removed', `You left the giveaway for **${gw.prize}**.`));
        }
        return interaction.reply(ephemeral('🎉 You entered!', `You entered the giveaway for **${gw.prize}**. Good luck!`));
    } catch (err) {
        console.error('Giveaway button interaction failed:', err);
        const payload = ephemeral('❌ Something went wrong', 'Please try again in a moment.');
        if (interaction.replied || interaction.deferred) {
            await interaction.followUp(payload).catch(() => {});
        } else {
            await interaction.reply(payload).catch(() => {});
        }
    }
}

let initialized = false;
async function init(client) {
    initialized = true;
    try {
        const active = await Giveaway.find({ ended: false });
        for (const gw of active) scheduleTimer(client, gw);
        if (active.length) console.log(`Scheduled ${active.length} active giveaway(s).`);
    } catch (err) {
        console.error('Failed to load active giveaways:', err.message);
    }
}

module.exports = {
    buildGiveawayContainer,
    buildGiveawayPayload,
    pickWinners,
    startGiveaway,
    endGiveaway,
    rerollGiveaway,
    refreshGiveawayMessage,
    scheduleTimer,
    handleInteraction,
    init,
    isInitialized: () => initialized,
};
