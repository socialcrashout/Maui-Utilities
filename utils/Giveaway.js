const mongoose = require('mongoose');

const giveawaySchema = new mongoose.Schema({
    guildId: { type: String, required: true, index: true },
    channelId: { type: String, required: true },
    messageId: { type: String, default: null, index: true },
    hostId: { type: String, required: true },
    prize: { type: String, required: true },
    winners: { type: Number, default: 1 },
    ping: { type: String, enum: ['everyone', 'here', null], default: null },
    entries: { type: [String], default: [] },
    winnerIds: { type: [String], default: [] },
    endsAt: { type: Date, required: true },
    ended: { type: Boolean, default: false, index: true },
    endedAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now }
});

module.exports = mongoose.models.Giveaway || mongoose.model('Giveaway', giveawaySchema);
