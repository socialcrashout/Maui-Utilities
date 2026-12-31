const { Events } = require('discord.js');
const giveawayManager = require('../utils/giveawayManager');

module.exports = {
    name: Events.InteractionCreate,
    once: false,
    async execute(interaction) {
        return giveawayManager.handleInteraction(interaction);
    },
};
