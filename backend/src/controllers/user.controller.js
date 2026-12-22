import asyncHandler from 'express-async-handler';
import mongoose from 'mongoose';
import { calcEdad, puedePagarComoAtleta, atletaCuotasEnApp } from '../utils/ageHelper.js';
import { atletasDeTutoresFilter, hijosDelTutorFilter, hijosVinculadosFilter, tutorIdsOf } from '../utils/userQuery.js';
import {
    syncFamilyDiscountForAthlete,
    syncFamilyDiscountForTutor,
} from '../services/familyDiscount.service.js';
import {
    countDocsPendientesByAthleteIds,
    tutorAthletesAlertFlags,
} from '../services/badgeCounts.service.js';
import {
    isAssignableUserRole,
    canAssignUserRole,
    CLIENT_USER_ROLES,
    resolveRolesWrite,
    normalizeUserRoles,
    roleQuery,
    roleQueryMany,
    userHasRole,
} from '../constants/userRoles.js';
import { ensureCurrentMonthSocialFeeForUser, resolveUserSocialFeeAssignment } from '../services/generateSocialFees.service.js';
import { syncAthleteCountToSuper } from '../services/athleteQuota.service.js';
import { registerUserPushToken, unregisterUserPushToken } from '../services/pushNotification.service.js';
import { syncStaffGroupChatSafe } from '../services/staffGroupChat.service.js';
import { PAYROLL_STAFF_ROLES } from '../models/payroll.model.js';
import { userNameCollation, userNameMongoSort } from '../utils/listSort.js';
import { parsePageLimit } from '../utils/pagination.js';
import { canAccessDniPhotos, stripDniPhotos } from '../utils/dniPhotos.js';
import {
    parseTrialCreateFields,
    convertTrialAthleteToPermanent,
    leaveTrialAthlete,
    ensureTrialExpiryProcessed,
    athleteHasDecisionTutor,
    trialNeedsMemberDecision,
} from '../services/trialAthlete.service.js';
import { resolveAthleteEmail, isAthleteInternalEmail } from '../utils/athleteLoginEmail.js';
import {
    getOpenPaymentsSummary,
    forgiveOpenPayments,
    getUsersFinanceSummaries,
} from '../services/userPaymentsStatus.service.js';
import { syncAthleteBecaFlag } from '../services/becaPlan.service.js';
import { createAppNotification, createAppNotificationsMany } from '../services/appNotification.service.js';
import { calendarMonthYearInTz, DEFAULT_CLUB_TIMEZONE } from '../utils/timeHelper.js';
import { ensureCurrentMonthPaymentForEnrollment } from '../services/generateMonthlyPayments.service.js';

const MAX_ATHLETE_TUTORS = 2;

async function resolveAthleteTutorLinks(User, { tutorPrincipal, tutores, athleteId }) {
    const ordered = [];
    const push = (value) => {
        const id = value && typeof value === 'object' ? value._id || value : value;
        const str = id ? String(id) : '';
        if (!str || ordered.includes(str)) return;
        if (athleteId && str === String(athleteId)) return;
        ordered.push(str);
    };
    push(tutorPrincipal);
    for (const id of Array.isArray(tutores) ? tutores : []) push(id);

    if (ordered.length > MAX_ATHLETE_TUTORS) {
        const err = new Error('Un atleta puede tener hasta 2 tutores.');
        err.statusCode = 400;
        throw err;
    }
    if (!ordered.length) return { tutorPrincipal: undefined, tutores: [] };

    const invalid = ordered.find((id) => !mongoose.Types.ObjectId.isValid(id));
    if (invalid) {
        const err = new Error('Elegí tutores válidos.');
        err.statusCode = 400;
        throw err;
    }

    const found = await User.find({ _id: { $in: ordered } }).select('rol roles').lean();
    const byId = new Map(found.map((u) => [String(u._id), u]));
    for (const id of ordered) {
        const tutor = byId.get(id);
        if (!tutor || !userHasRole(tutor, 'tutor')) {
            const err = new Error('Cada vínculo tiene que ser una cuenta de tutor.');
            err.statusCode = 400;
            throw err;
        }
    }

    return { tutorPrincipal: ordered[0], tutores: ordered.slice(1) };
}

function parseSueldoNomina(value) {
    if (value === undefined || value === null || value === '') return undefined;
    const n = Number(String(value).replace(',', '.'));
    if (!Number.isFinite(n) || n < 0) {
        const err = new Error('Sueldo de nómina inválido.');
        err.statusCode = 400;
        throw err;
    }
    return Math.round(n * 100) / 100;
}

/** Campos de nómina: atletas (jugador pago) o personal del club. */
function parsePayrollFields(body, rol) {
    const isAthlete = rol === 'atleta';
    const isStaff = PAYROLL_STAFF_ROLES.includes(rol);

    if (!isAthlete && !isStaff) {
        return { enNomina: false, sueldoNomina: 0, clear: true };
    }

    const sueldoNomina = parseSueldoNomina(body.sueldoNomina);

    if (isAthlete) {
        const enNomina =
            body.enNomina === true || body.enNomina === 'true'
                ? true
                : body.enNomina === false || body.enNomina === 'false'
                  ? false
                  : undefined;
        return {
            enNomina,
            sueldoNomina,
            clear: false,
        };
    }

    // Staff: siempre elegible por rol; solo guarda sueldo de referencia.
    return {
        enNomina: false,
        sueldoNomina,
        clear: false,
    };
}

const registerUser = asyncHandler(async (req, res) => {
    const {
        nombre,
        apellido,
        dni,
        email,
        password,
        rol,
        roles: rolesBody,
        fotoPerfil,
        dniFotoFrente,
        dniFotoDorso,
        tutorPrincipal,
        fechaNacimiento,
        telefono,
        direccion,
        obraSocial,
        cuotasEnApp,
        sexo,
        exentoCuotaSocial,
        cuotaSocialAsignada,
        esPrueba,
        diasPrueba,
        enNomina,
        sueldoNomina,
        esBecado,
        tutores,
    } = req.body;

    const { User } = req.models;

    let resolved;
    try {
        resolved = resolveRolesWrite(rolesBody, rol);
    } catch (e) {
        res.status(400);
        throw e;
    }
    const { rol: primaryRol, roles } = resolved;

    for (const r of roles) {
        if (!isAssignableUserRole(r)) {
            res.status(400);
            throw new Error('Ese rol no está disponible en esta versión de la app.');
        }
        if (req.user && !canAssignUserRole(req.user.rol, r)) {
            res.status(403);
            throw new Error('Solo el administrador del club puede crear ese tipo de cuenta.');
        }
    }

    const hasAtleta = roles.includes('atleta');
    const hasTutor = roles.includes('tutor');
    const clientRol = roles.find((r) => CLIENT_USER_ROLES.includes(r));
    const staffPayrollRol = roles.find((r) => PAYROLL_STAFF_ROLES.includes(r));
    const payrollRol = hasAtleta ? 'atleta' : staffPayrollRol || primaryRol;

    const emailRaw = String(email || '').trim();
    if (!emailRaw && !hasAtleta) {
        res.status(400);
        throw new Error('El email es obligatorio para este tipo de cuenta.');
    }

    let emailResolved;
    try {
        if (hasAtleta) {
            emailResolved = await resolveAthleteEmail(User, {
                email: emailRaw,
                nombre,
                apellido,
                clubIdentifier: req.clubIdentifier,
            });
        } else {
            emailResolved = {
                email: emailRaw.toLowerCase(),
                generated: false,
                loginHint: emailRaw.toLowerCase(),
            };
        }
    } catch (e) {
        res.status(e.statusCode || 400);
        throw e;
    }

    const userExists = await User.findOne({ email: emailResolved.email });

    if (userExists) {
        res.status(400);
        throw new Error('El usuario ya existe en este club.');
    }

    let trialFields;
    try {
        trialFields = parseTrialCreateFields({ esPrueba, diasPrueba, rol: hasAtleta ? 'atleta' : primaryRol });
    } catch (e) {
        res.status(e.statusCode || 400);
        throw e;
    }

    let socialAssignment = { exentoCuotaSocial: false, cuotaSocialAsignada: null };
    if (clientRol && !trialFields.esPrueba) {
        try {
            socialAssignment = await resolveUserSocialFeeAssignment(req.models, {
                rol: clientRol,
                exentoCuotaSocial,
                cuotaSocialAsignada,
            });
        } catch (e) {
            res.status(e.statusCode || 400);
            throw e;
        }
    }

    let payrollFields;
    try {
        payrollFields = parsePayrollFields({ enNomina, sueldoNomina }, payrollRol);
    } catch (e) {
        res.status(e.statusCode || 400);
        throw e;
    }

    let tutorLinks = { tutorPrincipal: undefined, tutores: [] };
    if (hasAtleta && (tutorPrincipal || (Array.isArray(tutores) && tutores.length))) {
        try {
            tutorLinks = await resolveAthleteTutorLinks(User, { tutorPrincipal, tutores });
        } catch (e) {
            res.status(e.statusCode || 400);
            throw e;
        }
    }

    const user = await User.create({
        nombre,
        apellido,
        dni,
        email: emailResolved.email,
        password,
        rol: primaryRol,
        roles,
        tutorPrincipal: tutorLinks.tutorPrincipal,
        tutores: tutorLinks.tutores,
        fotoPerfil: fotoPerfil || '',
        dniFotoFrente: canAccessDniPhotos(req.user) ? String(dniFotoFrente || '').trim() : '',
        dniFotoDorso: canAccessDniPhotos(req.user) ? String(dniFotoDorso || '').trim() : '',
        fechaNacimiento: fechaNacimiento || undefined,
        telefono: telefono != null ? String(telefono).trim() : undefined,
        direccion: direccion != null ? String(direccion).trim() : undefined,
        obraSocial: obraSocial != null ? String(obraSocial).trim() : undefined,
        cuotasEnApp: hasAtleta ? cuotasEnApp !== false : undefined,
        sexo: hasAtleta && (sexo === 'M' || sexo === 'F') ? sexo : '',
        exentoCuotaSocial: trialFields.esPrueba ? true : socialAssignment.exentoCuotaSocial,
        cuotaSocialAsignada: trialFields.esPrueba ? undefined : socialAssignment.cuotaSocialAsignada || undefined,
        esPrueba: trialFields.esPrueba,
        esBecado: hasAtleta && (esBecado === true || esBecado === 'true'),
        pruebaHasta: trialFields.pruebaHasta || undefined,
        pruebaAvisoEnviadoAt: trialFields.pruebaAvisoEnviadoAt || undefined,
        pruebaDecision: trialFields.pruebaDecision || undefined,
        enNomina: hasAtleta ? payrollFields.enNomina === true : false,
        sueldoNomina: (() => {
            if (hasAtleta) {
                return payrollFields.enNomina === true ? payrollFields.sueldoNomina ?? 0 : 0;
            }
            if (staffPayrollRol) {
                return payrollFields.sueldoNomina ?? 0;
            }
            return 0;
        })(),
    });

    if (user) {
        if (hasAtleta && !user.esPrueba) {
            try {
                await syncFamilyDiscountForAthlete(req.models, user._id);
            } catch (e) {
                console.log('Descuento familiar al crear atleta:', e.message);
            }
        } else if (hasTutor) {
            try {
                await syncFamilyDiscountForTutor(req.models, user._id);
            } catch (e) {
                console.log('Descuento familiar al crear tutor:', e.message);
            }
        }

        res.status(201).json({
            _id: user._id,
            nombre: user.nombre,
            apellido: user.apellido,
            email: user.email,
            loginHint: emailResolved.loginHint,
            emailGenerado: emailResolved.generated,
            rol: user.rol,
            roles: normalizeUserRoles(user),
            fotoPerfil: user.fotoPerfil,
            esPrueba: user.esPrueba,
            esBecado: user.esBecado === true,
            pruebaHasta: user.pruebaHasta,
            message: emailResolved.generated
                ? `Usuario creado. Sin email: puede entrar con el usuario "${emailResolved.loginHint}".`
                : 'Usuario creado exitosamente.'
        });

        if (roles.includes('atleta') || roles.includes('socio')) {
            await syncAthleteCountToSuper(req.models, req.clubIdentifier);
        }

        if (roles.some((r) => PAYROLL_STAFF_ROLES.includes(r))) {
            await syncStaffGroupChatSafe(req.models);
        }

        // Alta a mitad de mes: no esperar al cron del día 1 para la cuota social.
        if (clientRol && !user.esPrueba) {
            try {
                await ensureCurrentMonthSocialFeeForUser(req.models, user, req.clubTimezone);
            } catch (e) {
                console.log('Cuota social al crear usuario:', e.message);
            }
        }
    } else {
        res.status(400);
        throw new Error('Datos de usuario inválidos.');
    }
});

// @desc    Actualizar el propio perfil (Autoservicio)
// @route   PATCH /api/users/profile
const updateMyProfile = asyncHandler(async (req, res) => {
    const { User } = req.models;
    const user = await User.findById(req.user._id);

    if (!user) {
        res.status(404);
        throw new Error('Usuario no encontrado');
    }

    // Extraemos SOLO los campos permitidos para el autoservicio
    // Evitamos que manden { "rol": "admin_club" } y se hackeen la cuenta
    const {
        nombre,
        apellido,
        email,
        telefono,
        direccion,
        contactoEmergencia,
        obraSocial,
        dni,
        fechaNacimiento,
        password,
        fotoPerfil,
    } = req.body;

    if (nombre !== undefined) {
        const n = String(nombre).trim();
        if (!n) {
            res.status(400);
            throw new Error('El nombre es obligatorio.');
        }
        user.nombre = n;
    }
    if (apellido !== undefined) {
        const a = String(apellido).trim();
        if (!a) {
            res.status(400);
            throw new Error('El apellido es obligatorio.');
        }
        user.apellido = a;
    }

    if (email !== undefined) {
        const raw = String(email || '').trim().toLowerCase();
        const roles = normalizeUserRoles(user);
        const hasAtleta = roles.includes('atleta');

        if (!raw) {
            if (!hasAtleta) {
                res.status(400);
                throw new Error('El email es obligatorio.');
            }
            if (!isAthleteInternalEmail(user.email, req.clubIdentifier)) {
                try {
                    const resolved = await resolveAthleteEmail(User, {
                        email: '',
                        nombre: user.nombre,
                        apellido: user.apellido,
                        clubIdentifier: req.clubIdentifier,
                    });
                    user.email = resolved.email;
                } catch (e) {
                    res.status(e.statusCode || 400);
                    throw e;
                }
            }
        } else {
            if (!raw.includes('@') || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) {
                res.status(400);
                throw new Error('Ingresá un email válido.');
            }
            if (raw !== String(user.email || '').toLowerCase()) {
                const taken = await User.findOne({ email: raw, _id: { $ne: user._id } }).select('_id').lean();
                if (taken) {
                    res.status(400);
                    throw new Error('Ese email ya está registrado en el club.');
                }
                user.email = raw;
            }
        }
    }

    if (telefono !== undefined) user.telefono = String(telefono).trim();
    if (direccion !== undefined) user.direccion = String(direccion).trim();
    if (contactoEmergencia !== undefined) user.contactoEmergencia = String(contactoEmergencia).trim();
    if (obraSocial !== undefined) user.obraSocial = String(obraSocial).trim();
    if (dni !== undefined) user.dni = String(dni).trim();
    if (fechaNacimiento !== undefined) {
        user.fechaNacimiento = fechaNacimiento ? new Date(fechaNacimiento) : null;
    }
    if (fotoPerfil !== undefined) {
        user.fotoPerfil = String(fotoPerfil).trim();
    }
    // DNI photos are admin-only — ignore if self-service tries to set them.

    if (password) {
        if (String(password).length < 6) {
            res.status(400);
            throw new Error('La contraseña debe tener al menos 6 caracteres.');
        }
        user.password = password;
    }

    const updatedUser = await user.save();

    const edad = calcEdad(updatedUser.fechaNacimiento);
    const loginHint = isAthleteInternalEmail(updatedUser.email, req.clubIdentifier)
        ? String(updatedUser.email).split('@')[0]
        : updatedUser.email;
    res.json({
        ...stripDniPhotos(updatedUser.toObject()),
        edad,
        loginHint,
        emailGenerado: isAthleteInternalEmail(updatedUser.email, req.clubIdentifier),
        cuotasEnApp: updatedUser.rol === 'atleta' ? atletaCuotasEnApp(updatedUser) : undefined,
        puedePagarEnApp:
            updatedUser.rol === 'tutor' ||
            (updatedUser.rol === 'atleta' &&
                atletaCuotasEnApp(updatedUser) &&
                puedePagarComoAtleta(updatedUser.fechaNacimiento)),
    });
});

// @desc    Actualizar cualquier usuario (Solo Admins)
// @route   PATCH /api/users/:id
const updateUserAsAdmin = asyncHandler(async (req, res) => {
    const { User } = req.models;
    const user = await User.findById(req.params.id);

    if (!user) {
        res.status(404);
        throw new Error('Usuario no encontrado');
    }

    if (req.user.rol === 'administrativo' && normalizeUserRoles(user).includes('admin_club')) {
        res.status(403);
        throw new Error('No tenés permiso para modificar al administrador del club.');
    }

    user.nombre = req.body.nombre || user.nombre;
    user.apellido = req.body.apellido || user.apellido;
    user.email = req.body.email || user.email;
    if (req.body.telefono !== undefined) user.telefono = String(req.body.telefono || '').trim();
    if (req.body.direccion !== undefined) user.direccion = String(req.body.direccion || '').trim();
    if (req.body.dni !== undefined) user.dni = String(req.body.dni || '').trim();
    if (req.body.obraSocial !== undefined) user.obraSocial = String(req.body.obraSocial || '').trim();
    if (req.body.password) {
        if (String(req.body.password).length < 6) {
            res.status(400);
            throw new Error('La contraseña debe tener al menos 6 caracteres.');
        }
        user.password = req.body.password;
    }
    
    if (req.body.fechaNacimiento !== undefined) {
        user.fechaNacimiento = req.body.fechaNacimiento || undefined;
    }

    if (req.body.sexo !== undefined) {
        user.sexo = req.body.sexo === 'M' || req.body.sexo === 'F' ? req.body.sexo : '';
    }
    
    const tutorAnterior = user.tutorPrincipal ? String(user.tutorPrincipal) : null;
    if (req.body.fotoPerfil !== undefined) {
        user.fotoPerfil = String(req.body.fotoPerfil).trim();
    }
    if (canAccessDniPhotos(req.user)) {
        if (req.body.dniFotoFrente !== undefined) {
            user.dniFotoFrente = String(req.body.dniFotoFrente || '').trim();
        }
        if (req.body.dniFotoDorso !== undefined) {
            user.dniFotoDorso = String(req.body.dniFotoDorso || '').trim();
        }
    }
    
    const rolesAnteriores = normalizeUserRoles(user);
    const rolAnterior = user.rol;

    // El admin sí puede cambiar roles y estados
    if (req.body.roles || req.body.rol) {
        let resolved;
        try {
            resolved = resolveRolesWrite(
                req.body.roles !== undefined ? req.body.roles : user.roles,
                req.body.rol || user.rol,
            );
        } catch (e) {
            res.status(400);
            throw e;
        }
        for (const r of resolved.roles) {
            if (!isAssignableUserRole(r)) {
                res.status(400);
                throw new Error('Ese rol no está disponible en esta versión de la app.');
            }
            if (!canAssignUserRole(req.user.rol, r)) {
                res.status(403);
                throw new Error('Solo el administrador del club puede asignar ese rol.');
            }
        }
        user.rol = resolved.rol;
        user.roles = resolved.roles;
    }
    if (req.body.activo !== undefined) {
        user.estado = req.body.activo === false || req.body.activo === 'false' ? 'inactivo' : 'activo';
    }
    if (req.body.estado) user.estado = req.body.estado;

    const nextRoles = normalizeUserRoles(user);
    const hasAtleta = nextRoles.includes('atleta');
    if (!hasAtleta) {
        user.tutorPrincipal = undefined;
        user.tutores = [];
    } else if (req.body.tutorPrincipal !== undefined || req.body.tutores !== undefined) {
        try {
            const links = await resolveAthleteTutorLinks(req.models.User, {
                tutorPrincipal: req.body.tutorPrincipal !== undefined ? req.body.tutorPrincipal : user.tutorPrincipal,
                tutores: req.body.tutores !== undefined ? req.body.tutores : user.tutores,
                athleteId: user._id,
            });
            user.tutorPrincipal = links.tutorPrincipal;
            user.tutores = links.tutores;
        } catch (e) {
            res.status(e.statusCode || 400);
            throw e;
        }
    }
    const becameInactive = user.estado === 'inactivo' && user.isModified('estado');
    if (becameInactive && hasAtleta && req.models.Enrollment) {
        await req.models.Enrollment.updateMany(
            { atleta: user._id, estado: 'activo' },
            { $set: { estado: 'inactivo', fechaBaja: Date.now() } },
        );
    }

    const clientRol = nextRoles.find((r) => CLIENT_USER_ROLES.includes(r));
    const staffPayrollRol = nextRoles.find((r) => PAYROLL_STAFF_ROLES.includes(r));
    const payrollRol = hasAtleta ? 'atleta' : staffPayrollRol || user.rol;

    const becaBefore = user.esBecado === true;
    if (req.body.esBecado !== undefined) {
        user.esBecado = hasAtleta && (req.body.esBecado === true || req.body.esBecado === 'true');
    } else if (!hasAtleta) {
        user.esBecado = false;
    }

    if (req.body.cuotasEnApp !== undefined) {
        const habilitar = req.body.cuotasEnApp === true || req.body.cuotasEnApp === 'true';
        if (hasAtleta) {
            user.cuotasEnApp = habilitar;
        }
    }

    if (req.body.enNomina !== undefined || req.body.sueldoNomina !== undefined || req.body.rol || req.body.roles) {
        try {
            const payrollFields = parsePayrollFields(req.body, payrollRol);
            if (payrollFields.clear) {
                user.enNomina = false;
                user.sueldoNomina = 0;
            } else if (hasAtleta) {
                if (payrollFields.enNomina !== undefined) user.enNomina = payrollFields.enNomina;
                if (payrollFields.sueldoNomina !== undefined) {
                    user.sueldoNomina = payrollFields.sueldoNomina;
                }
                if (user.enNomina !== true) user.sueldoNomina = 0;
            } else {
                // Staff
                user.enNomina = false;
                if (payrollFields.sueldoNomina !== undefined) {
                    user.sueldoNomina = payrollFields.sueldoNomina;
                } else if (req.body.sueldoNomina === '' || req.body.sueldoNomina === null) {
                    user.sueldoNomina = 0;
                }
            }
        } catch (e) {
            res.status(e.statusCode || 400);
            throw e;
        }
    }

    if (req.body.exentoCuotaSocial !== undefined || req.body.cuotaSocialAsignada !== undefined || req.body.rol || req.body.roles) {
        if (clientRol) {
            try {
                const socialAssignment = await resolveUserSocialFeeAssignment(req.models, {
                    rol: clientRol,
                    exentoCuotaSocial:
                        req.body.exentoCuotaSocial !== undefined
                            ? req.body.exentoCuotaSocial
                            : user.exentoCuotaSocial,
                    cuotaSocialAsignada:
                        req.body.cuotaSocialAsignada !== undefined
                            ? req.body.cuotaSocialAsignada
                            : user.cuotaSocialAsignada,
                });
                user.exentoCuotaSocial = socialAssignment.exentoCuotaSocial;
                user.cuotaSocialAsignada = socialAssignment.cuotaSocialAsignada;
            } catch (e) {
                res.status(e.statusCode || 400);
                throw e;
            }
        } else if (req.body.exentoCuotaSocial !== undefined) {
            user.exentoCuotaSocial =
                req.body.exentoCuotaSocial === true || req.body.exentoCuotaSocial === 'true';
            if (user.exentoCuotaSocial) user.cuotaSocialAsignada = null;
        }
    }

    const updatedUser = await user.save();
    const updatedRoles = normalizeUserRoles(updatedUser);

    if (updatedRoles.includes('atleta') && !updatedUser.esPrueba) {
        const tutorChanged =
            String(updatedUser.tutorPrincipal || '') !== String(tutorAnterior || '');
        if (tutorChanged || updatedRoles.includes('tutor')) {
            try {
                await syncFamilyDiscountForAthlete(req.models, updatedUser._id);
            } catch (e) {
                console.log('Descuento familiar al actualizar atleta/tutor:', e.message);
            }
        }
    } else if (updatedRoles.includes('tutor')) {
        try {
            await syncFamilyDiscountForTutor(req.models, updatedUser._id);
        } catch (e) {
            console.log('Descuento familiar al actualizar tutor:', e.message);
        }
    }

    res.json({
        _id: updatedUser._id,
        nombre: updatedUser.nombre,
        apellido: updatedUser.apellido,
        email: updatedUser.email,
        rol: updatedUser.rol,
        roles: updatedRoles,
        estado: updatedUser.estado,
        fotoPerfil: updatedUser.fotoPerfil,
        cuotasEnApp: updatedRoles.includes('atleta') ? atletaCuotasEnApp(updatedUser) : undefined,
        exentoCuotaSocial: updatedUser.exentoCuotaSocial,
        cuotaSocialAsignada: updatedUser.cuotaSocialAsignada,
        enNomina: updatedUser.enNomina === true,
        sueldoNomina: updatedUser.sueldoNomina || 0,
        esBecado: updatedUser.esBecado === true,
    });

    if (hasAtleta && becaBefore !== (updatedUser.esBecado === true)) {
        try {
            const { billableIds } = await syncAthleteBecaFlag(req.models, updatedUser);
            for (const id of billableIds) {
                const enr = await req.models.Enrollment.findById(id);
                if (enr) {
                    await ensureCurrentMonthPaymentForEnrollment(req.models, enr, req.clubTimezone);
                }
            }
        } catch (e) {
            console.log('Sync plan beca:', e.message);
        }
    }

    if (clientRol) {
        try {
            await ensureCurrentMonthSocialFeeForUser(req.models, updatedUser, req.clubTimezone);
        } catch (e) {
            console.log('Cuota social al actualizar usuario:', e.message);
        }
    }

    if (
        rolesAnteriores.includes('atleta') ||
        rolesAnteriores.includes('socio') ||
        updatedRoles.includes('atleta') ||
        updatedRoles.includes('socio')
    ) {
        await syncAthleteCountToSuper(req.models, req.clubIdentifier);
    }

    if (
        rolesAnteriores.some((r) => PAYROLL_STAFF_ROLES.includes(r)) ||
        updatedRoles.some((r) => PAYROLL_STAFF_ROLES.includes(r)) ||
        (req.body.activo !== undefined || req.body.estado)
    ) {
        await syncStaffGroupChatSafe(req.models);
    }
});

// @desc    Resumen de cuotas abiertas del usuario (antes de baja / reactivación)
// @route   GET /api/users/:id/cuotas-impagas
const getUserUnpaidPaymentsSummary = asyncHandler(async (req, res) => {
    const { User } = req.models;
    const user = await User.findById(req.params.id).select('nombre apellido estado').lean();
    if (!user) {
        res.status(404);
        throw new Error('Usuario no encontrado');
    }
    const summary = await getOpenPaymentsSummary(req.models, req.params.id);
    res.json({
        usuario: { _id: user._id, nombre: user.nombre, apellido: user.apellido, estado: user.estado },
        ...summary,
    });
});

// @desc    Desactivar (Baja lógica) un atleta y chequear estado del tutor
// @route   PATCH /api/users/atletas/:id/deactivate
const deactivateAthlete = asyncHandler(async (req, res) => {
    const { User, Enrollment } = req.models;
    // Este booleano vendrá en el body si el admin aprieta "Sí" en el pop-up del frontend
    const { desactivarTutorTambien } = req.body; 

    const atleta = await User.findById(req.params.id);
    if (!atleta) {
        res.status(404);
        throw new Error('Atleta no encontrado');
    }

    const cuotasImpagas = await getOpenPaymentsSummary(req.models, atleta._id);

    // 1. Damos de baja al atleta
    atleta.estado = 'inactivo';
    await atleta.save();

    // 2. Damos de baja todas sus inscripciones activas (para que no le sigan cobrando ni aparezca en lista)
    if (Enrollment) {
        await Enrollment.updateMany(
            { atleta: atleta._id, estado: 'activo' },
            { $set: { estado: 'inactivo', fechaBaja: Date.now() } }
        );
    }

    // 3. Lógica Bidireccional del Tutor
    let infoTutor = {
        tieneTutor: false,
        otrosAtletasActivos: 0,
        tutorDesactivado: false,
        mensaje: "El atleta fue dado de baja. (No tenía tutor vinculado)."
    };

    if (atleta.tutorPrincipal) {
        infoTutor.tieneTutor = true;

        // Contamos si este mismo tutor tiene OTROS hijos que sigan activos
        const otrosAtletasActivos = await User.countDocuments({
            ...hijosDelTutorFilter(atleta.tutorPrincipal),
            _id: { $ne: atleta._id },
        });

        infoTutor.otrosAtletasActivos = otrosAtletasActivos;

        if (otrosAtletasActivos === 0) {
            if (desactivarTutorTambien) {
                // El admin mandó la orden de limpiar al padre también
                await User.findByIdAndUpdate(atleta.tutorPrincipal, { estado: 'inactivo' });
                infoTutor.tutorDesactivado = true;
                infoTutor.mensaje = "Atleta y Tutor dados de baja exitosamente.";
            } else {
                // Le avisamos al frontend que hay que preguntarle al Admin
                infoTutor.mensaje = "Atleta dado de baja. ATENCIÓN: El tutor ya no tiene otros hijos activos en el club.";
                infoTutor.requiereAccionPantalla = true; // El frontend lee esto y abre el Modal
            }
        } else {
            infoTutor.mensaje = `Atleta dado de baja. El tutor se mantiene activo porque tiene otros ${otrosAtletasActivos} atleta(s) en el club.`;
        }
    }

    res.json({
        success: true,
        atletaId: atleta._id,
        infoTutor,
        cuotasImpagas,
    });
});

// @desc    Eliminar definitivamente un usuario inactivo (y datos vinculados)
// @route   DELETE /api/users/:id
const deleteInactiveUser = asyncHandler(async (req, res) => {
    const {
        User,
        Enrollment,
        Payment,
        Submission,
        Measurement,
        Wellness,
        Notification,
        Injury,
        MedicalAppointment,
        ClinicalNote,
        Category,
        Session,
        EnrollmentRequest,
        SwapRequest,
        FamilyInvite,
        ClubEntry,
        PayrollEntry,
        ChatConversation,
        ChatMessage,
    } = req.models;

    const userId = req.params.id;
    if (String(req.user._id) === String(userId)) {
        res.status(400);
        throw new Error('No podés eliminar tu propia cuenta.');
    }

    const user = await User.findById(userId);
    if (!user) {
        res.status(404);
        throw new Error('Usuario no encontrado');
    }
    if (user.estado !== 'inactivo') {
        res.status(400);
        throw new Error('Solo se pueden eliminar usuarios dados de baja. Desactivalo primero.');
    }

    const uid = user._id;

    const safe = (p) => Promise.resolve(p).catch((e) => {
        console.log('deleteInactiveUser cleanup:', e.message);
        return null;
    });

    await Promise.all([
        safe(Enrollment?.deleteMany({ atleta: uid })),
        safe(Payment?.deleteMany({ atleta: uid })),
        safe(Submission?.deleteMany({ atleta: uid })),
        safe(Measurement?.deleteMany({ atleta: uid })),
        safe(Wellness?.deleteMany({ atleta: uid })),
        safe(Notification?.deleteMany({ usuario: uid })),
        safe(Injury?.deleteMany({ atleta: uid })),
        safe(MedicalAppointment?.deleteMany({
            $or: [{ atleta: uid }, { profesional: uid }],
        })),
        safe(ClinicalNote?.deleteMany({
            $or: [{ atleta: uid }, { autor: uid }],
        })),
        safe(ClubEntry?.deleteMany({ $or: [{ user: uid }, { scannedBy: uid }] })),
        safe(PayrollEntry?.deleteMany({
            $or: [{ staff: uid }, { registradoPor: uid }],
        })),
        safe(FamilyInvite?.deleteMany({
            $or: [{ creadoPor: uid }, { tutorCreado: uid }, { atletasCreados: uid }],
        })),
        safe(SwapRequest?.deleteMany({ solicitante: uid })),
        safe(EnrollmentRequest?.deleteMany({ solicitante: uid })),
        safe(EnrollmentRequest?.updateMany({ atletas: uid }, { $pull: { atletas: uid } })),
        safe(Category?.updateMany(
            {},
            {
                $pull: {
                    profesores: uid,
                    preparadoresFisicos: uid,
                    nutricionistas: uid,
                    psicologos: uid,
                },
            },
        )),
        safe(Session?.updateMany({}, { $pull: { asistencia: { atleta: uid } } })),
        safe(Session?.updateMany(
            { atletaIndividual: uid },
            { $unset: { atletaIndividual: 1 } },
        )),
        safe(User.updateMany({ tutorPrincipal: uid }, { $unset: { tutorPrincipal: 1 } })),
        safe(User.updateMany({ tutores: uid }, { $pull: { tutores: uid } })),
    ]);

    if (ChatConversation && ChatMessage) {
        // DMs: borrar conversación + mensajes. Grupos: solo sacar al participante.
        const dms = await ChatConversation.find({
            kind: 'direct',
            participants: uid,
        })
            .select('_id')
            .lean()
            .catch(() => []);
        const dmIds = (dms || []).map((c) => c._id);
        if (dmIds.length) {
            await safe(ChatMessage.deleteMany({ conversation: { $in: dmIds } }));
            await safe(ChatConversation.deleteMany({ _id: { $in: dmIds } }));
        }
        await safe(ChatConversation.updateMany(
            { participants: uid },
            { $pull: { participants: uid } },
        ));
    }

    const nombre = `${user.nombre || ''} ${user.apellido || ''}`.trim();
    await user.deleteOne();

    try {
        await syncAthleteCountToSuper(req.models, req.clubIdentifier);
    } catch (e) {
        console.log('syncAthleteCountToSuper after delete:', e.message);
    }
    try {
        await syncStaffGroupChatSafe(req.models);
    } catch (e) {
        console.log('syncStaffGroupChatSafe after delete:', e.message);
    }

    res.json({
        message: `Usuario eliminado${nombre ? `: ${nombre}` : '.'}`,
        deletedId: userId,
    });
});

// @desc    Reactivar usuario; opcionalmente perdonar cuotas abiertas
// @route   PATCH /api/users/:id/reactivate
const reactivateUser = asyncHandler(async (req, res) => {
    const { User } = req.models;
    const perdonarCuotas =
        req.body.perdonarCuotas === true || req.body.perdonarCuotas === 'true';

    const user = await User.findById(req.params.id);
    if (!user) {
        res.status(404);
        throw new Error('Usuario no encontrado');
    }

    const before = await getOpenPaymentsSummary(req.models, user._id);
    let perdonadas = 0;
    if (perdonarCuotas && before.cantidad > 0) {
        const result = await forgiveOpenPayments(req.models, user._id);
        perdonadas = result.deleted;
    }

    user.estado = 'activo';
    await user.save();

    res.json({
        success: true,
        _id: user._id,
        estado: user.estado,
        cuotasImpagasAntes: before,
        cuotasPerdonadas: perdonadas,
        cuotasSiguen: perdonarCuotas ? 0 : before.cantidad,
        montoQueSigue: perdonarCuotas ? 0 : before.montoTotal,
    });
});

// @desc    Confirmar que el atleta de prueba continúa (activa facturación)
// @route   POST /api/users/atletas/:id/prueba/continuar
const continueTrialAthlete = asyncHandler(async (req, res) => {
    try {
        const atleta = await convertTrialAthleteToPermanent(req.models, req.params.id, {
            actor: req.user,
        });
        res.json({
            success: true,
            atleta: {
                _id: atleta._id,
                esPrueba: atleta.esPrueba,
                pruebaDecision: atleta.pruebaDecision,
                pruebaHasta: atleta.pruebaHasta,
            },
            message: 'El atleta quedó como permanente. Se activaron cuotas y planes.',
        });
    } catch (e) {
        res.status(e.statusCode || 500);
        throw e;
    }
});

// @desc    Dar de baja un atleta de prueba al vencer / rechazar continuidad
// @route   POST /api/users/atletas/:id/prueba/baja
const leaveTrialAthleteHandler = asyncHandler(async (req, res) => {
    const desactivarTutorTambien = req.body?.desactivarTutorTambien !== false;
    try {
        const result = await leaveTrialAthlete(req.models, req.params.id, {
            actor: req.user,
            desactivarTutorTambien,
        });
        res.json({
            success: true,
            atletaId: result.atleta._id,
            otrosAtletasActivos: result.otrosAtletasActivos,
            tutorDesactivado: result.tutorDesactivado,
            message: result.tutorDesactivado
                ? 'Atleta y tutor dados de baja.'
                : 'Atleta de prueba dado de baja.',
        });
    } catch (e) {
        res.status(e.statusCode || 500);
        throw e;
    }
});

// @desc    Obtener lista de usuarios con paginación, filtros y familiares
// @route   GET /api/users
// @access  Solo Admins
const getUsers = asyncHandler(async (req, res) => {
    const { User } = req.models;
    
    // Paginación
    const { page, limit, skip } = parsePageLimit(req, { defaultLimit: 50, maxLimit: 100 });

    // Filtros
    let filter = {};

    const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const accentInsensitiveRegex = (token) => {
        const folded = token.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const pattern = escapeRegex(folded).replace(/[aeiounc]/gi, (ch) => {
            switch (ch.toLowerCase()) {
                case 'a': return '[aáàäâã]';
                case 'e': return '[eéèëê]';
                case 'i': return '[iíìïî]';
                case 'o': return '[oóòöôõ]';
                case 'u': return '[uúùüû]';
                case 'n': return '[nñ]';
                case 'c': return '[cç]';
                default: return ch;
            }
        });
        return new RegExp(pattern, 'i');
    };

    if (req.query.search && req.query.search.trim() !== '') {
        // Cada palabra debe aparecer en nombre, apellido o email (insensible a tildes y mayúsculas)
        const tokens = req.query.search.trim().split(/\s+/).filter(Boolean);
        filter.$and = tokens.map((token) => {
            const rx = accentInsensitiveRegex(token);
            return {
                $or: [
                    { nombre: rx },
                    { apellido: rx },
                    { email: rx }
                ]
            };
        });
    }

    if (req.query.rol && req.query.rol !== 'Todos' && req.query.rol !== 'undefined') {
        const rolFilter = String(req.query.rol);
        if (rolFilter === 'inactivos') {
            filter.estado = 'inactivo';
        } else if (rolFilter === 'prueba') {
            filter.esPrueba = true;
            filter.estado = { $ne: 'inactivo' };
        } else {
            Object.assign(filter, roleQuery(rolFilter));
            filter.estado = { $ne: 'inactivo' };
        }
    } else {
        // Listado general: ocultar dados de baja (usar filtro Inactivos para verlos).
        filter.estado = { $ne: 'inactivo' };
    }

    // Optional explicit estado (e.g. estructura hub: only activos, not moroso).
    if (req.query.estado && req.query.rol !== 'inactivos') {
        const est = String(req.query.estado);
        if (['activo', 'inactivo', 'moroso'].includes(est)) {
            filter.estado = est;
        }
    }

    // Buscamos a los usuarios y llenamos su tutor (vínculo familiar)
    const users = await User.find(filter)
        .select('-password')
        .populate('tutorPrincipal', 'nombre apellido email rol fotoPerfil')
        .populate('tutores', 'nombre apellido email rol fotoPerfil')
        .collation(userNameCollation)
        .sort(userNameMongoSort)
        .skip(skip)
        .limit(limit);

    // Conteo total para que el frontend sepa si hay más páginas
    const totalUsers = await User.countDocuments(filter);
    const totalPages = Math.ceil(totalUsers / limit);

    const tutorIds = users
        .filter((u) => {
            const rs = normalizeUserRoles(u);
            return rs.includes('tutor') || rs.includes('admin_club');
        })
        .map((u) => u._id);

    const familiaresByTutor = {};
    if (tutorIds.length) {
        try {
            const hijos = await User.find(atletasDeTutoresFilter(tutorIds))
                .select('nombre apellido rol roles fotoPerfil tutorPrincipal tutores')
                .lean();
            for (const h of hijos) {
                for (const tid of tutorIdsOf(h)) {
                    if (!familiaresByTutor[tid]) familiaresByTutor[tid] = [];
                    familiaresByTutor[tid].push(h);
                }
            }
        } catch (e) {
            console.error('[users] familiaresACargo:', e.message);
        }
    }

    const allowDni = canAccessDniPhotos(req.user);
    const wantFinance =
        String(req.query.includeFinance || '') === '1' ||
        String(req.query.rol || '') === 'socio';
    let financeByUser = {};
    if (wantFinance && users.length) {
        const { mes, anio } = calendarMonthYearInTz(
            new Date(),
            req.clubTimezone || DEFAULT_CLUB_TIMEZONE,
        );
        financeByUser = await getUsersFinanceSummaries(
            req.models,
            users.map((u) => u._id),
            { mes, anio },
        );
    }

    const usersWithFamily = users.map((u) => {
        const rs = normalizeUserRoles(u);
        const esTutorDe =
            rs.includes('tutor') || rs.includes('admin_club')
                ? familiaresByTutor[String(u._id)] || []
                : [];
        const plain = allowDni ? u.toObject() : stripDniPhotos(u.toObject());
        const uid = String(u._id);
        return {
            ...plain,
            roles: rs,
            familiaresACargo: esTutorDe,
            tieneDniFrente: !!plain.dniFotoFrente,
            tieneDniDorso: !!plain.dniFotoDorso,
            dniSolicitado: plain.dniSolicitado === true,
            ...(wantFinance
                ? {
                      finance: financeByUser[uid] || {
                          mesActual: { estado: u.exentoCuotaSocial ? 'exento' : 'sin_cuota', monto: 0 },
                          vencidas: { cantidad: 0, montoTotal: 0 },
                      },
                  }
                : {}),
        };
    });

    // Exento overrides current-month label when no payment row exists.
    if (wantFinance) {
        for (const row of usersWithFamily) {
            if (row.exentoCuotaSocial && row.finance?.mesActual?.estado === 'sin_cuota') {
                row.finance.mesActual.estado = 'exento';
            }
        }
    }

    res.json({
        users: usersWithFamily,
        page,
        totalPages,
        totalUsers
    });
});

// @desc    Perfil del usuario logueado (atleta / tutor / staff)
// @route   GET /api/users/me
const getMe = asyncHandler(async (req, res) => {
    const { User } = req.models;
    await ensureTrialExpiryProcessed(req.models);
    const user = await User.findById(req.user._id).select('-password');
    if (!user) {
        res.status(404);
        throw new Error('Usuario no encontrado');
    }
    const edad = calcEdad(user.fechaNacimiento);
    const roles = normalizeUserRoles(user);
    const activeRol = req.user.rol;
    const cuotasHabilitadas = atletaCuotasEnApp(user);
    const atletaPuedePagar =
        roles.includes('atleta') && cuotasHabilitadas && puedePagarComoAtleta(user.fechaNacimiento);
    const puedePagarEnApp =
        roles.includes('tutor') || roles.includes('socio') || atletaPuedePagar;
    const puedePagarComoTutor = roles.includes('tutor');
    const puedePagarComoSocio = roles.includes('socio');
    const puedePagarComoAtletaFlag = atletaPuedePagar;

    let pruebaPendiente = [];
    if (roles.includes('tutor') && activeRol === 'tutor') {
        pruebaPendiente = await User.find({
            ...hijosVinculadosFilter(user._id),
            esPrueba: true,
            pruebaDecision: 'pendiente',
        }).select('_id nombre apellido esPrueba pruebaHasta pruebaDecision');
    } else if (roles.includes('atleta') && trialNeedsMemberDecision(user)) {
        // Athletes without an active tutor confirm continue / leave themselves.
        const hasTutor = await athleteHasDecisionTutor(req.models, user);
        if (!hasTutor) {
            if (user.pruebaDecision !== 'pendiente' && user.esPrueba) {
                user.pruebaDecision = 'pendiente';
                if (!user.pruebaAvisoEnviadoAt) user.pruebaAvisoEnviadoAt = new Date();
                await user.save();
            }
            pruebaPendiente = [user];
        }
    }

    const mePayload = canAccessDniPhotos(req.user)
        ? user.toObject()
        : stripDniPhotos(user.toObject());
    res.json({
        ...mePayload,
        password: undefined,
        rol: activeRol,
        roles,
        edad,
        loginHint: isAthleteInternalEmail(user.email, req.clubIdentifier)
            ? String(user.email).split('@')[0]
            : user.email,
        emailGenerado: isAthleteInternalEmail(user.email, req.clubIdentifier),
        cuotasEnApp: roles.includes('atleta') ? cuotasHabilitadas : undefined,
        puedePagarEnApp,
        puedePagarComoTutor,
        puedePagarComoSocio,
        puedePagarComoAtleta: puedePagarComoAtletaFlag,
        dniSolicitado: user.dniSolicitado === true,
        dniSolicitudMotivo: user.dniSolicitudMotivo || '',
        tieneDniFrente: !!user.dniFotoFrente,
        tieneDniDorso: !!user.dniFotoDorso,
        pruebaPendiente: pruebaPendiente.map((a) => {
            const plain = a.toObject ? a.toObject() : a;
            return canAccessDniPhotos(req.user) ? plain : stripDniPhotos(plain);
        }),
    });
});

// @desc    Socio (u otro miembro) sube frente + dorso de DNI tras solicitud
// @route   PUT /api/users/me/dni
const uploadMyDniPhotos = asyncHandler(async (req, res) => {
    const { User } = req.models;
    const frente = String(req.body?.dniFotoFrente || '').trim();
    const dorso = String(req.body?.dniFotoDorso || '').trim();
    if (!frente || !dorso) {
        res.status(400);
        throw new Error('Subí el frente y el dorso del DNI.');
    }
    if (!/^https?:\/\//i.test(frente) || !/^https?:\/\//i.test(dorso)) {
        res.status(400);
        throw new Error('Las fotos de DNI deben ser URLs válidas.');
    }

    const user = await User.findById(req.user._id);
    if (!user) {
        res.status(404);
        throw new Error('Usuario no encontrado');
    }

    user.dniFotoFrente = frente;
    user.dniFotoDorso = dorso;
    user.dniSolicitado = false;
    user.dniSolicitadoAt = null;
    user.dniSolicitadoPor = null;
    user.dniSolicitudMotivo = '';
    await user.save();

    try {
        const admins = await User.find({
            ...roleQueryMany(['admin_club', 'administrativo']),
            estado: { $ne: 'inactivo' },
        })
            .select('_id')
            .lean();
        const nombre = `${user.nombre || ''} ${user.apellido || ''}`.trim() || user.email;
        await createAppNotificationsMany(
            req.models,
            admins.map((a) => a._id),
            {
                tipo: 'dni_cargado',
                titulo: 'DNI cargado',
                mensaje: `${nombre} subió las fotos de su DNI.`,
                referencia: user._id,
            },
        );
    } catch (e) {
        console.warn('[dni] notify admins:', e.message);
    }

    res.json({
        ok: true,
        dniSolicitado: false,
        tieneDniFrente: true,
        tieneDniDorso: true,
        message: 'DNI actualizado.',
    });
});

// @desc    Admin solicita carga o recarga de DNI (no borra fotos actuales)
// @route   POST /api/users/:id/solicitar-dni
const solicitarDniPhotos = asyncHandler(async (req, res) => {
    const { User } = req.models;
    const user = await User.findById(req.params.id);
    if (!user) {
        res.status(404);
        throw new Error('Usuario no encontrado');
    }

    const motivo = String(req.body?.motivo || '').trim().slice(0, 280);
    const hasPhotos = !!(user.dniFotoFrente && user.dniFotoDorso);
    const isReupload = req.body?.reupload === true || hasPhotos;

    user.dniSolicitado = true;
    user.dniSolicitadoAt = new Date();
    user.dniSolicitadoPor = req.user?._id || null;
    user.dniSolicitudMotivo =
        motivo ||
        (isReupload
            ? 'El club necesita que vuelvas a cargar el frente y el dorso de tu DNI.'
            : 'El club necesita que cargues el frente y el dorso de tu DNI.');
    await user.save();

    try {
        await createAppNotification(req.models, {
            usuario: user._id,
            tipo: 'dni_solicitado',
            titulo: isReupload ? 'Volvé a cargar tu DNI' : 'Subí las fotos de tu DNI',
            mensaje: user.dniSolicitudMotivo,
            referencia: user._id,
        });
    } catch (e) {
        console.warn('[dni] notify socio:', e.message);
    }

    res.json({
        ok: true,
        dniSolicitado: true,
        dniSolicitudMotivo: user.dniSolicitudMotivo,
        tieneDniFrente: !!user.dniFotoFrente,
        tieneDniDorso: !!user.dniFotoDorso,
        message: isReupload
            ? 'Se pidió volver a cargar el DNI. Las fotos actuales se mantienen hasta que suba las nuevas.'
            : 'Se solicitó la carga del DNI al socio.',
    });
});

// @desc    Hijos vinculados al tutor
// @route   GET /api/users/mis-hijos
const getMisHijos = asyncHandler(async (req, res) => {
    const { User } = req.models;
    if (!userHasRole(req.user, 'tutor')) {
        res.status(403);
        throw new Error('Solo tutores pueden consultar familiares a cargo.');
    }
    const hijos = await User.find(hijosVinculadosFilter(req.user._id))
        .select('-password')
        .collation(userNameCollation)
        .sort(userNameMongoSort);

    const tutor = await User.findById(req.user._id)
        .select('rol lastSeenNewsAt lastSeenResourcesAt')
        .lean();

    const alertFlags = tutor
        ? await tutorAthletesAlertFlags(tutor, hijos, req.models)
        : new Map();

    const enriched = hijos.map((h) => ({
        ...h.toObject(),
        edad: calcEdad(h.fechaNacimiento),
        cuotasEnApp: atletaCuotasEnApp(h),
        puedePagarEnApp: puedePagarComoAtleta(h.fechaNacimiento),
        tieneAlertas: alertFlags.get(String(h._id)) === true,
    }));

    res.json(enriched);
});

// @desc    Tutor: habilitar o deshabilitar cuotas en la app para un hijo
// @route   PATCH /api/users/mis-hijos/:atletaId/cuotas-en-app
const setTutorAthleteCuotasEnApp = asyncHandler(async (req, res) => {
    const { User } = req.models;

    if (!userHasRole(req.user, 'tutor')) {
        res.status(403);
        throw new Error('Solo tutores pueden cambiar este ajuste.');
    }

    const habilitar = req.body.cuotasEnApp === true || req.body.cuotasEnApp === 'true';
    const deshabilitar = req.body.cuotasEnApp === false || req.body.cuotasEnApp === 'false';
    if (!habilitar && !deshabilitar) {
        res.status(400);
        throw new Error('Indicá cuotasEnApp (true o false).');
    }

    const atleta = await User.findOne({
        _id: req.params.atletaId,
        ...hijosVinculadosFilter(req.user._id),
    });

    if (!atleta) {
        res.status(404);
        throw new Error('Atleta no encontrado o no está a tu cargo.');
    }

    atleta.cuotasEnApp = habilitar;
    await atleta.save();

    res.json({
        _id: atleta._id,
        nombre: atleta.nombre,
        apellido: atleta.apellido,
        cuotasEnApp: atletaCuotasEnApp(atleta),
        puedePagarEnApp: puedePagarComoAtleta(atleta.fechaNacimiento),
        edad: calcEdad(atleta.fechaNacimiento),
    });
});

// @desc    Resumen por hijo para el panel del tutor
// @route   GET /api/users/tutor-dashboard
const getTutorDashboard = asyncHandler(async (req, res) => {
    const { User, Payment } = req.models;

    if (req.user.rol !== 'tutor') {
        res.status(403);
        throw new Error('Solo tutores pueden usar este panel.');
    }

    const hijos = await User.find(hijosVinculadosFilter(req.user._id))
        .select('nombre apellido fechaNacimiento fotoPerfil')
        .collation(userNameCollation)
        .sort(userNameMongoSort)
        .lean();

    const hijoIds = hijos.map((h) => h._id);
    const [docsBy, allPayments] = await Promise.all([
        countDocsPendientesByAthleteIds(hijoIds, req.models),
        hijoIds.length
            ? Payment.find({ atleta: { $in: hijoIds } }).select('atleta estado montoFinal').lean()
            : Promise.resolve([]),
    ]);

    const paymentsByAthlete = new Map();
    for (const p of allPayments) {
        const aid = String(p.atleta);
        if (!paymentsByAthlete.has(aid)) paymentsByAthlete.set(aid, []);
        paymentsByAthlete.get(aid).push(p);
    }

    const items = hijos.map((h) => {
        const payments = paymentsByAthlete.get(String(h._id)) || [];
        const pendientes = payments.filter((p) => ['pendiente', 'vencido'].includes(p.estado));
        const deuda = pendientes.reduce((sum, p) => sum + (p.montoFinal || 0), 0);
        return {
            _id: h._id,
            nombre: h.nombre,
            apellido: h.apellido,
            fotoPerfil: h.fotoPerfil || '',
            edad: calcEdad(h.fechaNacimiento),
            docsPendientes: docsBy.get(String(h._id)) || 0,
            cuotasPendientes: pendientes.length,
            cuotasVencidas: pendientes.filter((p) => p.estado === 'vencido').length,
            deuda,
        };
    });

    res.json(items);
});

const registerPushToken = asyncHandler(async (req, res) => {
    const { token, platform } = req.body;
    const { User } = req.models;

    const tokens = await registerUserPushToken(User, req.user._id, { token, platform });
    res.json({ ok: true, devices: tokens.length });
});

const removePushToken = asyncHandler(async (req, res) => {
    const { token } = req.body;
    const { User } = req.models;

    await unregisterUserPushToken(User, req.user._id, token);
    res.json({ ok: true });
});

export {
    registerUser,
    updateMyProfile,
    updateUserAsAdmin,
    deactivateAthlete,
    deleteInactiveUser,
    getUserUnpaidPaymentsSummary,
    reactivateUser,
    continueTrialAthlete,
    leaveTrialAthleteHandler,
    getUsers,
    getMe,
    uploadMyDniPhotos,
    solicitarDniPhotos,
    getMisHijos,
    setTutorAthleteCuotasEnApp,
    getTutorDashboard,
    registerPushToken,
    removePushToken,
};