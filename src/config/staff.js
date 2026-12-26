/**
 * Discord user IDs of the moderators to mention on reports, from MODERATOR_IDS
 * (comma-separated). The server owner is always mentioned and does not belong here.
 */
export function getModeratorIds() {
    return listedIds().filter(isDiscordId);
}

/** Entries in MODERATOR_IDS that are not Discord IDs, so startup can warn about them. */
export function getInvalidModeratorIds() {
    return listedIds().filter((id) => !isDiscordId(id));
}

const isDiscordId = (id) => /^\d{17,20}$/.test(id);

function listedIds() {
    return (process.env.MODERATOR_IDS || '').split(',').map((id) => id.trim()).filter(Boolean);
}
