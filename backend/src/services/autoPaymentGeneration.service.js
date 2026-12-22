import { getOrCreateClubSettings } from './familyDiscount.service.js';

function toBool(v) {
    return v !== false && v !== 'false' && v !== 0 && v !== '0';
}

/** Default true: clubs existentes siguen generando el día 1 hasta que lo apaguen. */
export async function isAutoPaymentGenerationEnabled(models) {
    const { ClubSettings } = models;
    const doc = await getOrCreateClubSettings(ClubSettings);
    return doc.generacionAutomaticaCuotas !== false;
}

export async function getAutoPaymentGenerationSettings(models) {
    const { ClubSettings } = models;
    const doc = await getOrCreateClubSettings(ClubSettings);
    return {
        generacionAutomaticaCuotas: doc.generacionAutomaticaCuotas !== false,
        generacionAutomaticaDeportiva: doc.generacionAutomaticaDeportiva !== false,
        generacionAutomaticaSocial: doc.generacionAutomaticaSocial !== false,
    };
}

export async function isAutoDeportivaEnabled(models) {
    const s = await getAutoPaymentGenerationSettings(models);
    return s.generacionAutomaticaCuotas && s.generacionAutomaticaDeportiva;
}

export async function isAutoSocialEnabled(models) {
    const s = await getAutoPaymentGenerationSettings(models);
    return s.generacionAutomaticaCuotas && s.generacionAutomaticaSocial;
}

export async function updateAutoPaymentGenerationSettings(models, patch = {}) {
    const { ClubSettings } = models;
    await getOrCreateClubSettings(ClubSettings);
    const update = {};
    if (patch.generacionAutomaticaCuotas !== undefined) {
        update.generacionAutomaticaCuotas = Boolean(toBool(patch.generacionAutomaticaCuotas));
    }
    if (patch.generacionAutomaticaDeportiva !== undefined) {
        update.generacionAutomaticaDeportiva = Boolean(toBool(patch.generacionAutomaticaDeportiva));
    }
    if (patch.generacionAutomaticaSocial !== undefined) {
        update.generacionAutomaticaSocial = Boolean(toBool(patch.generacionAutomaticaSocial));
    }
    if (Object.keys(update).length) {
        await ClubSettings.findOneAndUpdate({}, update, { upsert: true });
    }
    return getAutoPaymentGenerationSettings(models);
}

export async function setAutoPaymentGenerationEnabled(models, enabled) {
    return updateAutoPaymentGenerationSettings(models, {
        generacionAutomaticaCuotas: enabled,
    });
}
