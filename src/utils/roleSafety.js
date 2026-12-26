import { logger } from './logger.js';

export const DANGEROUS_PERMISSIONS = [
    'Administrator',
    'ManageGuild',
    'ManageRoles',
    'ManageChannels',
    'ManageWebhooks',
    'BanMembers',
    'KickMembers',
];

/** True if holding this role would give someone power over the server or its members. */
export function isDangerousRole(role) {
    return DANGEROUS_PERMISSIONS.some((permission) => role?.permissions?.has(permission));
}

/**
 * Why the bot must not hand out this role by itself, as a sentence for staff,
 * or null if it may. Check when a role is configured and again when it is
 * granted: permissions and positions can change in between.
 */
export function getRoleGrantProblem(role) {
    if (!role) {
        return 'That role no longer exists.';
    }
    if (role.id === role.guild.id || role.managed) {
        return 'That role is managed by Discord or an integration, so I cannot assign it.';
    }
    if (isDangerousRole(role)) {
        return 'For security reasons, roles with administrator, server, role, channel, webhook, ban or kick permissions cannot be handed out automatically.';
    }

    const botHighestRole = role.guild.members.me?.roles?.highest;
    if (!botHighestRole || role.position >= botHighestRole.position) {
        return 'I cannot assign this role because it is equal to or above my highest role.';
    }
    return null;
}

/** Add the role only if that is still safe. Returns whether it was added. */
export async function grantRoleIfSafe(member, role, reason) {
    const problem = getRoleGrantProblem(role);
    if (problem) {
        logger.warn(`Role ${role?.id ?? 'unknown'} was not given to ${member.id} (${reason}): ${problem}`);
        return false;
    }

    await member.roles.add(role, reason);
    return true;
}
