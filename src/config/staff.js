/**
 * Discord user IDs of the moderators to mention on reports, from MODERATOR_IDS
 * (comma-separated). The server owner is always mentioned and does not belong here.
 */
export function getModeratorIds() {
    return (process.env.MODERATOR_IDS || '')
        .split(',')
        .map((id) => id.trim())
        .filter((id) => /^\d{17,20}$/.test(id));
}
