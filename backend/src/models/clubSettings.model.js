import mongoose from 'mongoose';

const clubSettingsSchema = new mongoose.Schema(
    {
        mercadopagoAccessToken: { type: String, default: '' },
        mercadopagoRefreshToken: { type: String, default: '' },
        mercadopagoAccessTokenExpiresAt: { type: Date },

        /** PKCE OAuth: válido hasta completar redirect (unos minutos). */
        mpOAuthCodeVerifier: { type: String, default: '' },
        mpOAuthStateNonce: { type: String, default: '' },

        /** % de descuento por defecto para familias nuevas (tutor + atletas). */
        descuentoFamiliarGlobal: { type: Number, default: 0, min: 0, max: 100 },

        /** Si hay menos sesiones programadas futuras que este número, el cron rellena. */
        sesionesMinimoFuturas: { type: Number, default: 30, min: 1, max: 365 },

        /** Fórmula de % grasa para todo el club (nutricionista). */
        metodoGrasaCorporal: {
            type: String,
            enum: ['durnin_siri', 'carter'],
            default: 'durnin_siri',
        },

        /** Datos bancarios para pagos por transferencia (visible a tutores/atletas). */
        transferenciaTitular: { type: String, default: '' },
        transferenciaBanco: { type: String, default: '' },
        transferenciaCbu: { type: String, default: '' },
        transferenciaAlias: { type: String, default: '' },

        /** Días de anticipación para aviso de cuota próxima (cron + botón Morosidad). */
        cuotaReminderDaysBefore: { type: Number, default: 3, min: 1, max: 14 },

        /**
         * Si true (default), el cron del día 1 genera cuotas de entrenamiento y sociales.
         * Clubs que facturan a mano pueden apagarlo desde Cuotas y Planes.
         */
        generacionAutomaticaCuotas: { type: Boolean, default: true },
        /** Sub-switches cuando generacionAutomaticaCuotas está activo. */
        generacionAutomaticaDeportiva: { type: Boolean, default: true },
        generacionAutomaticaSocial: { type: Boolean, default: true },

        /**
         * Si true, se crea/sincroniza un chat grupal con todo el personal del club
         * (administración, control de ingreso, colaboradores y cuerpo técnico).
         */
        chatGrupalStaffEnabled: { type: Boolean, default: false },

        /**
         * Alta pública de socios (website /alta-socio?club=…).
         * Requiere cuota social activa con auto-asignación a rol socio + Mercado Pago.
         */
        altaSocioPublicaEnabled: { type: Boolean, default: false },

        /**
         * Día de corte (1–28) para la primera cuota del alta pública.
         * Si el pago cae en un día <= corte → cuota del mes actual.
         * Si cae después → cuota del mes siguiente (no debe el mes en curso).
         */
        altaSocioCorteDia: { type: Number, default: 28, min: 1, max: 28 },
    },
    { timestamps: true }
);

/** Singleton por tenant: configuración integraciones (Mercado Pago, etc.). */
export const getClubSettingsModel = (tenantDB) => {
    return tenantDB.models.ClubSettings || tenantDB.model('ClubSettings', clubSettingsSchema);
};
