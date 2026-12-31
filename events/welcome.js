const {
    ContainerBuilder,
    TextDisplayBuilder,
    MediaGalleryBuilder,
    MediaGalleryItemBuilder,
    MessageFlags,
} = require('discord.js');

// ==== CONFIG ====
const WELCOME_CHANNEL_ID = '1568743856810360912';

module.exports = {
    name: 'guildMemberAdd',
    once: false,
    async execute(member) {
        const channel = member.guild.channels.cache.get(WELCOME_CHANNEL_ID)
            || await member.guild.channels.fetch(WELCOME_CHANNEL_ID).catch(() => null);
        if (!channel) {
            console.error(`Welcome channel ${WELCOME_CHANNEL_ID} was not found.`);
            return;
        }

        const container = new ContainerBuilder()
            // no .setAccentColor() call = no accent color bar

            // Banner image (at the top)
            .addMediaGalleryComponents(
                new MediaGalleryBuilder().addItems(
                    new MediaGalleryItemBuilder().setURL(
                        'https://yumi.onl/api/files/6ac164c95ec612542f6d95fd/raw'
                    )
                )
            )

            // Title + intro text
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    [
                        '## 🌺 Welcome to Maui,',
                        `Welcome, **${member}**! We're excited to have you here at **Maui**.`,
                        "Whether you're here to explore our utilities, get support, or become part of our team, Maui is here to make your experience simpler and more efficient.",
                        "We're glad to have you with us!",
                    ].join('\n')
                )
            )

            // Getting started section
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    [
                        '## 🌴 **Your journey starts here**',
                        '• Take a moment to explore our **<#1471165462099394721>** channels and learn more about Maui.',
                        '• Customize your experience by checking out **<id:customize>** and selecting the roles you would like.',
                        '• Stay in the loop with our latest announcements, updates, and information through **<#1556059223798845460>**.',
                        '• Most importantly, have fun, get involved, and enjoy everything Maui has to offer!',
                    ].join('\n')
                )
            );

        await channel.send({
            components: [container],
            flags: MessageFlags.IsComponentsV2,
            allowedMentions: { parse: [], users: [member.id] },
        }).catch(err => console.error('Failed to send welcome message:', err));
    },
};