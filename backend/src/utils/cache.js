import NodeCache from 'node-cache';
import { DEFAULT_CLUB_TIMEZONE, normalizeClubTimezone } from './timeHelper.js';

// TTL de 10 minutos (600 segundos)
// checkperiod: cada 2 minutos limpia elementos vencidos internamente
export const tenantCache = new NodeCache({ stdTTL: 600, checkperiod: 120 });

/**
 * @returns {{
 *   connectionStringDB: string,
 *   timezone: string,
 *   nombre?: string,
 *   logoUrl?: string,
 *   primaryColor?: string,
 *   secondaryColor?: string,
 * } | undefined}
 */
export const getCachedTenant = (clubIdentifier) => {
    const raw = tenantCache.get(clubIdentifier);
    if (!raw) return undefined;
    // Compat: entradas viejas guardaban solo el string de conexión
    if (typeof raw === 'string') {
        return { connectionStringDB: raw, timezone: DEFAULT_CLUB_TIMEZONE };
    }
    return {
        connectionStringDB: raw.connectionStringDB,
        timezone: normalizeClubTimezone(raw.timezone),
        nombre: raw.nombre || '',
        logoUrl: raw.logoUrl || '',
        primaryColor: raw.primaryColor || '',
        secondaryColor: raw.secondaryColor || '',
    };
};

export const setCachedTenant = (
    clubIdentifier,
    connectionStringDB,
    timezone,
    { nombre = '', logoUrl = '', primaryColor = '', secondaryColor = '' } = {},
) => {
    tenantCache.set(clubIdentifier, {
        connectionStringDB,
        timezone: normalizeClubTimezone(timezone),
        nombre,
        logoUrl,
        primaryColor,
        secondaryColor,
    });
};

export const clearCachedTenant = (clubIdentifier) => {
    tenantCache.del(clubIdentifier);
};
