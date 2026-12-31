const reactionRoleSystem = require('../reactionRoleSystem');
const { hasCommandAccess } = require('../utils/permissions');

module.exports = {
    name: 'reaction',
    description: 'Post the notification role selection panel',
    async execute(message) {
        if (!hasCommandAccess(message.member)) {
            return message.reply('You do not have permission to use this command.');
        }
        return reactionRoleSystem.sendPanel(message);
    },
};
