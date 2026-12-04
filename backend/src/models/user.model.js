import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const userSchema = new mongoose.Schema({
    nombre: { type: String, required: true, trim: true },
    apellido: { type: String, required: true, trim: true },
    // sparse: several users may omit DNI; only non-empty values must be unique per club DB
    dni: { type: String, trim: true, unique: true, sparse: true },
    fechaNacimiento: { type: Date },
    /** M / F — antropometría ISAK (Durnin & Womersley). */
    sexo: { type: String, enum: ['M', 'F', ''], default: '' },
    email: { 
        type: String, 
        required: true, 
        lowercase: true, 
        trim: true,
        unique: true,
    },
    password: { type: String, required: true },
    fotoPerfil: { type: String, default: '' },

    /** Fotos del DNI — solo visibles/editables por admin_club / administrativo. */
    dniFotoFrente: { type: String, default: '' },
    dniFotoDorso: { type: String, default: '' },
    
    // --- DATOS DE PERFIL Y CONTACTO (Para el Autoservicio) ---
    telefono: { type: String, trim: true },
    direccion: { type: String, trim: true },
    contactoEmergencia: { type: String, trim: true },
    obraSocial: { type: String, trim: true },
    
    // Vínculo familiar (Para el efecto dominó al borrar).
    // tutorPrincipal es el responsable de la facturación. tutores son los demás responsables que ven al mismo atleta.
    tutorPrincipal: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    tutores: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],

    /** Solo tutores: % de descuento de esta familia (override del global del club). */
    descuentoFamiliar: { type: Number, default: null, min: 0, max: 100 },

    /** Rol primario / preferido (también debe estar en `roles`). */
    rol: { 
        type: String, 
        enum: [
            'admin_club',
            'dirigente',
            'administrativo',
            'control_ingreso',
            'colaborador',
            'profe', 
            'preparador_fisico', 
            'nutricionista',
            'psicologo',
            'medico', // deprecated v2 — datos legacy
            'kinesiologo', // deprecated v2 — datos legacy
            'atleta', 
            'tutor',
            'socio',
            'partner',
        ],
        required: true 
    },

    /** Todos los roles asignados (multi-rol). Vacío se trata como `[rol]` al leer. */
    roles: {
        type: [
            {
                type: String,
                enum: [
                    'admin_club',
                    'dirigente',
                    'administrativo',
                    'control_ingreso',
                    'colaborador',
                    'profe',
                    'preparador_fisico',
                    'nutricionista',
                    'psicologo',
                    'medico',
                    'kinesiologo',
                    'atleta',
                    'tutor',
                    'socio',
                    'partner',
                ],
            },
        ],
        default: undefined,
    },

    /** Partner operators: linked sponsor for redeem/sales. */
    partnerSponsor: { type: mongoose.Schema.Types.ObjectId, ref: 'Sponsor', default: null },

    /** Denormalized loyalty balance (only via loyalty.service). */
    puntosLealtad: { type: Number, default: 0, min: 0 },
    /** Admin allowlist: can redeem loyalty rewards. */
    puedeCanjearPuntos: { type: Boolean, default: false },
    
    // Estado Administrativo/Financiero
    estado: { 
        type: String, 
        enum: ['activo', 'inactivo', 'moroso'], 
        default: 'activo' 
    },

    /** Atletas: si es false, no ven la pestaña Cuotas ni pueden pagar en la app. */
    cuotasEnApp: { type: Boolean, default: true },

    /** Atletas becados: al inscribirse usan el plan Beca en lugar del de la categoría. */
    esBecado: { type: Boolean, default: false },

    /** Atletas de prueba: acceso temporal sin facturar hasta confirmar. */
    esPrueba: { type: Boolean, default: false },
    /** Fin inclusive del período de prueba (UTC fin de día). */
    pruebaHasta: { type: Date, default: null },
    /** Idempotencia del aviso de vencimiento a tutor/admins. */
    pruebaAvisoEnviadoAt: { type: Date, default: null },
    /** Decisión post-vencimiento: null mientras no aplica / aún vigente. */
    pruebaDecision: {
        type: String,
        enum: ['pendiente', 'continuar', 'baja'],
        default: null,
    },

    /** Clientes (atleta/tutor/socio) exceptuados de la cuota social del club. */
    exentoCuotaSocial: { type: Boolean, default: false },

    /** Tipo de cuota social asignado (uno solo). Null si exento o sin asignar. */
    cuotaSocialAsignada: { type: mongoose.Schema.Types.ObjectId, ref: 'SocialFee', default: null },

    /**
     * Primera cuota social a generar (mes/año). Meses anteriores se omiten
     * (p. ej. alta pública después del día de corte → empieza el mes siguiente).
     */
    cuotaSocialDesdeMes: { type: Number, default: null, min: 1, max: 12 },
    cuotaSocialDesdeAnio: { type: Number, default: null, min: 2000, max: 2100 },

    /**
     * Solicitud de carga/recarga de DNI (frente + dorso).
     * No borra fotos existentes hasta que el socio sube las nuevas.
     */
    dniSolicitado: { type: Boolean, default: false },
    dniSolicitadoAt: { type: Date, default: null },
    dniSolicitadoPor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    dniSolicitudMotivo: { type: String, default: '', trim: true },

    /** Atletas: si es true, aparece en nómina como jugador pago. */
    enNomina: { type: Boolean, default: false },
    /** Sueldo de referencia mensual para nómina (jugadores pagos / personal). */
    sueldoNomina: { type: Number, default: 0, min: 0 },

    /** Para badges de novedades / recursos en la app del miembro. */
    lastSeenNewsAt: { type: Date, default: null },
    lastSeenResourcesAt: { type: Date, default: null },

    /** Ítems del feed de notificaciones ocultados por el usuario (news:/resource:/doc:). */
    dismissedNotificationIds: { type: [String], default: [] },

    /** Tokens Expo Push — un registro por dispositivo. */
    expoPushTokens: [
        {
            token: { type: String, required: true },
            platform: { type: String, enum: ['ios', 'android', 'web', 'unknown'], default: 'unknown' },
            updatedAt: { type: Date, default: Date.now },
        },
    ],

    /** Aceptación de Términos y condiciones (versión publicada en la app). */
    acceptedTermsVersion: { type: String, default: '', trim: true },
    acceptedTermsAt: { type: Date, default: null },

    /** Reset de contraseña (hash SHA-256 del token enviado por email). */
    passwordResetToken: { type: String, select: false, default: null },
    passwordResetExpires: { type: Date, select: false, default: null },

    // --- ESTADO DEPORTIVO / MÉDICO (Semáforo para el DT) ---
    disponibilidad: {
        type: String,
        enum: ['disponible', 'lesionado', 'diferenciado'],
        default: 'disponible'
    }

}, { timestamps: true });

// Unicidad por club DB (email ya va unique en el path; dni sparse evita choques entre vacíos)
userSchema.index({ email: 1 }, { unique: true });
userSchema.index({ dni: 1 }, { unique: true, sparse: true });
userSchema.index({ tutorPrincipal: 1, rol: 1 });
userSchema.index({ tutores: 1, rol: 1 });
userSchema.index({ rol: 1, estado: 1 });
userSchema.index({ roles: 1, estado: 1 });
userSchema.index({ esPrueba: 1, pruebaHasta: 1, pruebaDecision: 1 });

// Encriptamos la contraseña antes de guardar; normalizamos roles ↔ rol
userSchema.pre('save', async function() {
    if (this.rol) {
        const list = Array.isArray(this.roles) ? this.roles.filter(Boolean) : [];
        if (list.length === 0) {
            this.roles = [this.rol];
        } else if (!list.includes(this.rol)) {
            this.roles = [this.rol, ...list];
        } else {
            this.roles = [...new Set(list)];
        }
    }

    if (!this.isModified('password')) return;
    
    const salt = await bcrypt.genSalt(10);
    this.password = await bcrypt.hash(this.password, salt);
});

// Método para comparar contraseñas durante el login
userSchema.methods.matchPassword = async function(enteredPassword) {
    return await bcrypt.compare(enteredPassword, this.password);
};


export const getUserModel = (tenantDB) => {
    return tenantDB.models.User || tenantDB.model('User', userSchema);
};