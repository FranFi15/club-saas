import asyncHandler from 'express-async-handler';
import { calendarMonthYearInTz } from '../utils/timeHelper.js';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { generateMonthlyPaymentsForTenant, advancePaymentsForAthlete, getAthleteAdvanceBillingInfo, backfillOwedPaymentsForAthlete } from '../services/generateMonthlyPayments.service.js';
import {
    generateSocialFeesForTenant,
    sanitizeSocialFeeRoles,
    ensureSocialFeesMigrated,
    applyRoleAutoAssignment,
    assignSocialFeeToUsers,
} from '../services/generateSocialFees.service.js';
import { feeAutoRoles } from '../models/socialFee.model.js';
import { markOverduePayments, clampRecargoPct } from '../services/overduePayments.service.js';
import { maybeCreditOnTimeCuota } from '../services/loyalty.service.js';
import { evaluateDebtBajaForPayments } from '../services/debtBaja.service.js';
import {
    applyFamilyDiscountAndOptionalPayments,
    countFamilyAthletesForDiscount,
    getGlobalFamilyDiscountPct,
    setGlobalFamilyDiscountPct,
    syncAllFamilyDiscounts,
} from '../services/familyDiscount.service.js';
import { compareUserByName, sortPaymentsByPriority, sortUsersByName, userNameCollation, userNameMongoSort } from '../utils/listSort.js';
import { createAppNotification, createAppNotificationsMany } from '../services/appNotification.service.js';
import { isClubMercadoPagoLinked } from '../services/mercadoPagoClub.service.js';
import { getTransferBankData, setTransferBankData } from '../services/transferBank.service.js';
import {
    getAutoPaymentGenerationSettings,
    updateAutoPaymentGenerationSettings,
} from '../services/autoPaymentGeneration.service.js';
import { parsePageLimit, paginationMeta, buildAthleteSearchFilter, buildUserSearchFilter } from '../utils/pagination.js';
import { sendCuotaReminders } from '../services/cuotaReminders.service.js';
import {
    ensurePaymentReceipt,
    queuePaymentReceipt,
    buildPaymentReceiptPdf,
    buildBulkPaymentReceiptPdf,
} from '../services/paymentReceipt.service.js';
import {
    CLIENT_USER_ROLES,
    normalizeUserRoles,
    roleQuery,
    userHasRole,
} from '../constants/userRoles.js';
import { hijosVinculadosFilter, isTutorOf, tutorIdsOf } from '../utils/userQuery.js';
import {
    ensureBecaPlan,
    getBecaPlanIds,
    excludeBecaPaymentsFilter,
} from '../services/becaPlan.service.js';

/** Aggregation $match does not cast string ids to ObjectId. */
function toObjectIds(ids) {
    return [...ids]
        .map((id) => {
            try {
                return new mongoose.Types.ObjectId(String(id));
            } catch {
                return null;
            }
        })
        .filter(Boolean);
}

/**
 * Aplica filtros de audiencia sobre el match de Payment:
 * - categoria / disciplina → pagos de esa categoría
 * - grupo=socios → titulares con rol socio
 * - search → nombre/email/dni entre clientes
 */
async function applyPaymentsAudienceFilter(models, filter, { categoria, disciplina, grupo, search } = {}) {
    const { Category, User } = models;

    if (categoria) {
        const oid = toObjectIds([categoria])[0];
        if (oid) Object.assign(filter, { categoria: oid });
    } else if (disciplina) {
        const cats = await Category.find({ disciplina }).select('_id').lean();
        Object.assign(filter, { categoria: { $in: cats.map((c) => c._id) } });
    }

    let audienceIds = null;

    if (String(grupo || '') === 'socios') {
        const socios = await User.find({
            ...roleQuery('socio'),
            estado: 'activo',
        })
            .select('_id')
            .lean();
        audienceIds = socios.map((u) => u._id);
    }

    if (search && String(search).trim()) {
        const athleteFilter = buildUserSearchFilter(search, { roles: CLIENT_USER_ROLES });
        const matchingUsers = await User.find(athleteFilter).select('_id').lean();
        const searchIds = matchingUsers.map((u) => u._id);
        if (audienceIds) {
            const set = new Set(audienceIds.map(String));
            audienceIds = searchIds.filter((id) => set.has(String(id)));
        } else {
            audienceIds = searchIds;
        }
    }

    if (audienceIds) {
        filter.atleta = { $in: audienceIds.length ? toObjectIds(audienceIds) : [null] };
    }
}

// @desc    Crear un nuevo Plan/Cuota
// @route   POST /api/financial/plans
const createPlan = asyncHandler(async (req, res) => {
    const {
        nombre,
        monto,
        descripcion,
        diaVencimiento,
        porcentajeRecargo,
        esBeca,
        bajaPorVencidasActiva,
        bajaTrasVencidas,
    } = req.body;
    const { Plan } = req.models;

    const asBeca = esBeca === true || esBeca === 'true';
    const plan = await Plan.create({
        nombre,
        monto: asBeca ? 0 : monto,
        descripcion,
        diaVencimiento: diaVencimiento || 10,
        porcentajeRecargo: clampRecargoPct(porcentajeRecargo),
        esBeca: asBeca,
        bajaPorVencidasActiva: Boolean(bajaPorVencidasActiva),
        bajaTrasVencidas: Math.min(36, Math.max(1, Number(bajaTrasVencidas) || 3)),
    });
    res.status(201).json(plan);
});

// @desc    Obtener todos los planes (asegura que exista el plan Beca)
// @route   GET /api/financial/plans
const getPlans = asyncHandler(async (req, res) => {
    const { Plan } = req.models;
    await ensureBecaPlan(req.models);
    const plans = await Plan.find({}).sort({ createdAt: -1 });
    res.json(plans);
});

// @desc    Generar masivamente las cuotas del mes para inscripciones activas
// @route   POST /api/financial/payments/generate
const generarCuotasMes = asyncHandler(async (req, res) => {
    const { mes, anio, incluirDeportiva = true, incluirSocial = true } = req.body || {};
    const runDeportiva = incluirDeportiva !== false && incluirDeportiva !== 'false';
    const runSocial = incluirSocial !== false && incluirSocial !== 'false';
    if (!runDeportiva && !runSocial) {
        res.status(400);
        throw new Error('Elegí al menos un tipo de cuota para generar.');
    }

    const estadisticas = runDeportiva
        ? await generateMonthlyPaymentsForTenant(req.models, mes, anio, req.clubTimezone)
        : { cuotasCreadas: 0, cuotasOmitidas: 0, inscripcionesSinPlan: 0, omitidaPorFiltro: true };
    const cuotaSocial = runSocial
        ? await generateSocialFeesForTenant(req.models, mes, anio, req.clubTimezone)
        : { cuotasCreadas: 0, cuotasOmitidas: 0, omitidaPorFiltro: true };

    res.status(201).json({
        message: 'Proceso de facturación completado.',
        estadisticas,
        cuotaSocial,
    });
});

// @desc    Adelantar / crear cuotas futuras (entrenamiento + social) para un atleta
// @route   POST /api/financial/payments/advance
const advanceAthletePayments = asyncHandler(async (req, res) => {
    const {
        atletaId,
        cantidadMeses,
        incluirSocial = true,
        desdeMes,
        desdeAnio,
    } = req.body || {};

    if (!atletaId) {
        res.status(400);
        throw new Error('Indicá el atleta.');
    }

    const n = Math.floor(Number(cantidadMeses));
    if (!Number.isFinite(n) || n < 1 || n > 24) {
        res.status(400);
        throw new Error('La cantidad de meses debe ser entre 1 y 24.');
    }

    try {
        const result = await advancePaymentsForAthlete(req.models, atletaId, {
            cantidadMeses: n,
            incluirSocial: incluirSocial !== false,
            desdeMes,
            desdeAnio,
            timezone: req.clubTimezone,
        });

        const totalNuevas = result.cuotasCreadas + result.socialesCreadas;
        const from = result.periodos[0];
        const to = result.periodos[result.periodos.length - 1];
        const rango =
            from && to
                ? from.mes === to.mes && from.anio === to.anio
                    ? `${from.mes}/${from.anio}`
                    : `${from.mes}/${from.anio} → ${to.mes}/${to.anio}`
                : '';

        let message =
            totalNuevas > 0
                ? `Se crearon ${totalNuevas} cuota(s) nueva(s)${rango ? ` (${rango})` : ''}.`
                : `No se crearon cuotas nuevas${rango ? ` para ${rango}` : ''} (ya existían o no hay plan/asignación).`;
        if (result.limitadoPorGrilla && result.topeGrilla) {
            message += ` Tope por grilla: ${result.topeGrilla.mes}/${result.topeGrilla.anio}.`;
        }

        res.status(201).json({
            message,
            ...result,
        });
    } catch (e) {
        if (e.statusCode) res.status(e.statusCode);
        throw e;
    }
});

// @desc    Cargar cuotas vencidas de meses anteriores (deuda previa)
// @route   POST /api/financial/payments/backfill
const backfillAthletePayments = asyncHandler(async (req, res) => {
    const {
        atletaId,
        desdeMes,
        desdeAnio,
        hastaMes,
        hastaAnio,
        incluirEntrenamiento = true,
        incluirSocial = true,
        montoEntrenamiento,
        montoSocial,
    } = req.body || {};

    if (!atletaId) {
        res.status(400);
        throw new Error('Indicá el atleta.');
    }

    try {
        const result = await backfillOwedPaymentsForAthlete(req.models, atletaId, {
            desdeMes,
            desdeAnio,
            hastaMes,
            hastaAnio,
            incluirEntrenamiento,
            incluirSocial,
            montoEntrenamiento,
            montoSocial,
            timezone: req.clubTimezone,
        });
        const total = result.cuotasCreadas + result.socialesCreadas;
        const from = result.periodos[0];
        const to = result.periodos[result.periodos.length - 1];
        const rango =
            from && to
                ? from.mes === to.mes && from.anio === to.anio
                    ? `${from.mes}/${from.anio}`
                    : `${from.mes}/${from.anio} → ${to.mes}/${to.anio}`
                : '';
        const message =
            total > 0
                ? `Se cargaron ${total} cuota(s) vencida(s)${rango ? ` (${rango})` : ''}.`
                : `No se crearon cuotas${rango ? ` para ${rango}` : ''} (ya existían).`;
        res.status(201).json({ message, ...result });
    } catch (e) {
        if (e.statusCode) res.status(e.statusCode);
        throw e;
    }
});

// @desc    Preview de tope de adelanto (grilla + terminar cuotas)
// @route   GET /api/financial/payments/advance-info/:atletaId
const getAdvancePaymentsInfo = asyncHandler(async (req, res) => {
    const atletaId = req.params.atletaId;
    if (!atletaId) {
        res.status(400);
        throw new Error('Indicá el atleta.');
    }
    const desdeMes = req.query.mes != null ? Number(req.query.mes) : undefined;
    const desdeAnio = req.query.anio != null ? Number(req.query.anio) : undefined;
    const info = await getAthleteAdvanceBillingInfo(req.models, atletaId, {
        desdeMes,
        desdeAnio,
        timezone: req.clubTimezone,
    });
    res.json(info);
});

// @desc    Listado de tipos de cuota social
// @route   GET /api/financial/social-fees
const listSocialFees = asyncHandler(async (req, res) => {
    const { SocialFee } = req.models;
    await ensureSocialFeesMigrated(req.models);
    const fees = await SocialFee.find({}).sort({ activo: -1, nombre: 1 }).lean();
    res.json(
        fees.map((f) => ({
            ...f,
            rolesAutoAsignacion: sanitizeSocialFeeRoles(feeAutoRoles(f), { allowEmpty: true }),
        })),
    );
});

// @desc    Compat: devolver el primer tipo (o crear vacío) — legacy UI
// @route   GET /api/financial/social-fee
const getSocialFee = asyncHandler(async (req, res) => {
    const { SocialFee } = req.models;
    await ensureSocialFeesMigrated(req.models);
    let config = await SocialFee.findOne({}).sort({ createdAt: 1 });
    if (!config) {
        config = await SocialFee.create({
            nombre: 'Cuota social',
            rolesAutoAsignacion: [],
            activo: false,
            monto: 0,
        });
    }
    const json = config.toObject();
    json.rolesAutoAsignacion = sanitizeSocialFeeRoles(feeAutoRoles(json), { allowEmpty: true });
    json.rolesAplicables = json.rolesAutoAsignacion;
    res.json(json);
});

function applySocialFeeBody(config, body, res) {
    const {
        nombre,
        descripcion,
        monto,
        diaVencimiento,
        porcentajeRecargo,
        activo,
        rolesAutoAsignacion,
        rolesAplicables,
        bajaPorVencidasActiva,
        bajaTrasVencidas,
    } = body || {};

    if (nombre !== undefined) config.nombre = String(nombre).trim() || 'Cuota social';
    if (descripcion !== undefined) config.descripcion = String(descripcion).trim();

    if (monto !== undefined) {
        const n = Number(monto);
        if (Number.isNaN(n) || n < 0) {
            res.status(400);
            throw new Error('El monto de la cuota social debe ser un número mayor o igual a 0.');
        }
        config.monto = n;
    }

    if (diaVencimiento !== undefined) {
        const d = parseInt(diaVencimiento, 10);
        if (Number.isNaN(d) || d < 1 || d > 28) {
            res.status(400);
            throw new Error('El día de vencimiento debe estar entre 1 y 28.');
        }
        config.diaVencimiento = d;
    }

    if (porcentajeRecargo !== undefined) {
        config.porcentajeRecargo = clampRecargoPct(porcentajeRecargo);
    }

    const rolesIn = rolesAutoAsignacion !== undefined ? rolesAutoAsignacion : rolesAplicables;
    if (rolesIn !== undefined) {
        config.rolesAutoAsignacion = sanitizeSocialFeeRoles(rolesIn, { allowEmpty: true });
        config.rolesAplicables = config.rolesAutoAsignacion;
    }

    if (activo !== undefined) {
        const on = Boolean(activo);
        if (on && !(Number(config.monto) > 0)) {
            res.status(400);
            throw new Error('Definí un monto mayor a 0 antes de activar la cuota social.');
        }
        config.activo = on;
    }

    if (bajaPorVencidasActiva !== undefined) {
        config.bajaPorVencidasActiva = Boolean(bajaPorVencidasActiva);
    }
    if (bajaTrasVencidas !== undefined) {
        config.bajaTrasVencidas = Math.min(36, Math.max(1, Number(bajaTrasVencidas) || 3));
    }
}

// @desc    Crear tipo de cuota social
// @route   POST /api/financial/social-fees
const createSocialFee = asyncHandler(async (req, res) => {
    const { SocialFee } = req.models;
    await ensureSocialFeesMigrated(req.models);
    const config = new SocialFee({
        nombre: 'Cuota social',
        rolesAutoAsignacion: [],
        activo: false,
        monto: 0,
    });
    applySocialFeeBody(config, req.body, res);
    await applyRoleAutoAssignment(req.models, config);
    const json = config.toObject();
    json.rolesAutoAsignacion = sanitizeSocialFeeRoles(feeAutoRoles(json), { allowEmpty: true });
    json.rolesAplicables = json.rolesAutoAsignacion;
    res.status(201).json(json);
});

// @desc    Actualizar tipo de cuota social
// @route   PATCH /api/financial/social-fees/:id
const updateSocialFeeById = asyncHandler(async (req, res) => {
    const { SocialFee } = req.models;
    await ensureSocialFeesMigrated(req.models);
    const config = await SocialFee.findById(req.params.id);
    if (!config) {
        res.status(404);
        throw new Error('Tipo de cuota social no encontrado.');
    }
    applySocialFeeBody(config, req.body, res);
    await applyRoleAutoAssignment(req.models, config);
    const json = config.toObject();
    json.rolesAutoAsignacion = sanitizeSocialFeeRoles(feeAutoRoles(json), { allowEmpty: true });
    json.rolesAplicables = json.rolesAutoAsignacion;
    res.json(json);
});

// @desc    Eliminar tipo de cuota social
// @route   DELETE /api/financial/social-fees/:id
const deleteSocialFeeById = asyncHandler(async (req, res) => {
    const { SocialFee, User } = req.models;
    await ensureSocialFeesMigrated(req.models);
    const config = await SocialFee.findById(req.params.id);
    if (!config) {
        res.status(404);
        throw new Error('Tipo de cuota social no encontrado.');
    }

    const cleared = await User.updateMany(
        { cuotaSocialAsignada: config._id },
        { $set: { cuotaSocialAsignada: null } },
    );

    await config.deleteOne();

    res.json({
        message: 'Tipo de cuota social eliminado.',
        usuariosDesasignados: cleared.modifiedCount || 0,
    });
});

// @desc    Compat PATCH singleton-style (actualiza el primer fee)
// @route   PATCH /api/financial/social-fee
const updateSocialFee = asyncHandler(async (req, res) => {
    const { SocialFee } = req.models;
    await ensureSocialFeesMigrated(req.models);
    let config = await SocialFee.findOne({}).sort({ createdAt: 1 });
    if (!config) {
        config = new SocialFee({ nombre: 'Cuota social', rolesAutoAsignacion: [], activo: false, monto: 0 });
    }
    applySocialFeeBody(config, req.body, res);
    await applyRoleAutoAssignment(req.models, config);
    const json = config.toObject();
    json.rolesAutoAsignacion = sanitizeSocialFeeRoles(feeAutoRoles(json), { allowEmpty: true });
    json.rolesAplicables = json.rolesAutoAsignacion;
    res.json(json);
});

// @desc    Asignar un tipo a usuarios concretos
// @route   POST /api/financial/social-fees/:id/assign
const assignSocialFee = asyncHandler(async (req, res) => {
    try {
        const result = await assignSocialFeeToUsers(req.models, req.params.id, req.body?.userIds || []);
        res.json({
            message: `Asignado a ${result.assigned} usuario(s).`,
            assigned: result.assigned,
            fee: result.fee,
        });
    } catch (e) {
        res.status(e.statusCode || 500);
        throw e;
    }
});

// @desc    Generar la cuota social de un período (sin tocar las de entrenamiento)
// @route   POST /api/financial/social-fee/generate
// @route   POST /api/financial/social-fees/generate
const generarCuotaSocialMes = asyncHandler(async (req, res) => {
    const { mes: defMes, anio: defAnio } = calendarMonthYearInTz(
        new Date(),
        req.clubTimezone,
    );
    const mes = Number(req.body?.mes) || defMes;
    const anio = Number(req.body?.anio) || defAnio;

    if (mes < 1 || mes > 12 || anio < 2000) {
        res.status(400);
        throw new Error('Período inválido.');
    }

    const estadisticas = await generateSocialFeesForTenant(
        req.models,
        mes,
        anio,
        req.clubTimezone,
    );
    res.status(201).json({
        message: estadisticas.omitido
            ? estadisticas.motivo
            : 'Cuotas sociales generadas.',
        estadisticas,
    });
});

// @desc    Obtener pagos agrupados por atleta (paginado por atleta)
// @route   GET /api/financial/payments?mes=5&anio=2026&estado=pendiente&page=1&limit=50
const getAllPayments = asyncHandler(async (req, res) => {
    const { Payment } = req.models;
    const { mes, anio, estado, categoria, disciplina, grupo, search } = req.query;
    const { page, limit, skip } = parsePageLimit(req, { defaultLimit: 50, maxLimit: 100 });

    const isAllVencidos = estado === 'vencido';

    const filter = {};
    if (!isAllVencidos) {
        if (mes) filter.mes = parseInt(mes, 10);
        if (anio) filter.anio = parseInt(anio, 10);
    }
    if (estado && estado !== 'todos') filter.estado = estado;

    await applyPaymentsAudienceFilter(req.models, filter, { categoria, disciplina, grupo, search });

    const becaPlanIds = await getBecaPlanIds(req.models);
    const becaExclude = excludeBecaPaymentsFilter(becaPlanIds);
    if (becaExclude) {
        filter.$and = [...(filter.$and || []), becaExclude];
    }

    const isPagadoView = estado === 'pagado';

    const athletePagePipeline = [
        { $match: filter },
        {
            $lookup: {
                from: 'users',
                localField: 'atleta',
                foreignField: '_id',
                as: 'atletaUser',
            },
        },
        { $unwind: '$atletaUser' },
        {
            $group: {
                _id: '$atleta',
                nombre: { $first: '$atletaUser.nombre' },
                apellido: { $first: '$atletaUser.apellido' },
                latestPago: { $max: { $ifNull: ['$fechaPago', '$updatedAt'] } },
            },
        },
        isPagadoView
            ? { $sort: { latestPago: -1, apellido: 1, nombre: 1, _id: 1 } }
            : { $sort: { apellido: 1, nombre: 1, _id: 1 } },
    ];

    const collation = { locale: 'es', strength: 1 };
    const [countAgg, pageAgg] = await Promise.all([
        Payment.aggregate([...athletePagePipeline, { $count: 'total' }]).collation(collation),
        Payment.aggregate([...athletePagePipeline, { $skip: skip }, { $limit: limit }]).collation(collation),
    ]);

    const totalAthletes = countAgg[0]?.total ?? 0;

    if (!pageAgg.length) {
        return res.json({
            athletes: [],
            ...paginationMeta(page, limit, totalAthletes),
        });
    }

    const athleteIds = pageAgg.map((row) => row._id);

    // Cards list athletes from the current month/filter, but show every cuota of that athlete
    // (including vencidas de meses anteriores).
    const cardFilter = { atleta: { $in: athleteIds } };
    if (becaExclude) {
        cardFilter.$and = [becaExclude];
    }

    const payments = await Payment.find(cardFilter)
        .sort(
            isPagadoView
                ? { fechaPago: -1, updatedAt: -1, anio: -1, mes: -1 }
                : isAllVencidos
                  ? { anio: -1, mes: -1, createdAt: -1 }
                  : { estado: 1, createdAt: -1 },
        )
        .populate('atleta', 'nombre apellido email tutorPrincipal rol fotoPerfil')
        .populate('plan', 'nombre monto diaVencimiento porcentajeRecargo esBeca')
        .populate('cuotaSocial', 'nombre monto diaVencimiento porcentajeRecargo')
        .populate({ path: 'categoria', select: 'nombre disciplina', populate: { path: 'disciplina', select: 'nombre' } })
        .populate('registradoPor', 'nombre apellido')
        .lean();

    const byAtleta = new Map();
    for (const p of payments) {
        const key = String(p.atleta?._id || p.atleta);
        if (!byAtleta.has(key)) byAtleta.set(key, []);
        byAtleta.get(key).push(p);
    }

    const sortPaidNewest = (list) =>
        [...(list || [])].sort((a, b) => {
            const ta = new Date(a?.fechaPago || a?.updatedAt || 0).getTime();
            const tb = new Date(b?.fechaPago || b?.updatedAt || 0).getTime();
            if (tb !== ta) return tb - ta;
            const ya = Number(b?.anio) - Number(a?.anio);
            if (ya !== 0) return ya;
            return Number(b?.mes) - Number(a?.mes);
        });

    const athletes = athleteIds.map((aid) => {
        const raw = byAtleta.get(String(aid)) || [];
        const sorted = isPagadoView ? sortPaidNewest(raw) : sortPaymentsByPriority(raw);
        const primary = sorted[0] || null;
        const payTarget =
            sorted.find((x) => x.estado === 'pendiente' || x.estado === 'vencido') || primary;
        return {
            atleta: primary?.atleta || raw[0]?.atleta || null,
            payments: sorted,
            primary,
            payTarget,
        };
    });

    if (isPagadoView) {
        const maxPago = (row) =>
            Math.max(
                0,
                ...(row.payments || [])
                    .filter((p) => p.estado === 'pagado')
                    .map((p) => new Date(p.fechaPago || p.updatedAt || 0).getTime()),
            );
        athletes.sort((a, b) => maxPago(b) - maxPago(a));
    } else {
        athletes.sort((a, b) => compareUserByName(a.atleta, b.atleta));
    }

    res.json({
        athletes,
        ...paginationMeta(page, limit, totalAthletes),
    });
});

// @desc    Estadísticas de cobranza del mes (agregación MongoDB)
// @route   GET /api/financial/payments/stats?mes=5&anio=2026
// @route   GET /api/financial/payments/stats?scope=vencidos
const getPaymentStats = asyncHandler(async (req, res) => {
    const { Payment } = req.models;
    const { mes, anio, categoria, disciplina, grupo, scope } = req.query;

    const categoryFilter = {};
    await applyPaymentsAudienceFilter(req.models, categoryFilter, { categoria, disciplina, grupo });

    const becaPlanIds = await getBecaPlanIds(req.models);
    const becaExclude = excludeBecaPaymentsFilter(becaPlanIds);
    const withBecaExclude = (base) => {
        if (!becaExclude) return base;
        return { $and: [base, becaExclude] };
    };

    if (scope === 'vencidos') {
        const rows = await Payment.aggregate([
            { $match: withBecaExclude({ estado: 'vencido', ...categoryFilter }) },
            { $group: { _id: null, count: { $sum: 1 }, monto: { $sum: '$montoFinal' } } },
        ]);
        const vencidos = rows[0]?.count || 0;
        const totalVencido = rows[0]?.monto || 0;
        return res.json({
            totalFacturado: totalVencido,
            totalCobrado: 0,
            pendientes: 0,
            pagados: 0,
            vencidos,
            total: vencidos,
            porcentajeCobranza: 0,
            porcentajePrev: 0,
            totalCobradoPrev: 0,
        });
    }

    const mesNum = parseInt(mes, 10);
    const anioNum = parseInt(anio, 10);
    const match = { ...categoryFilter };
    if (mes) match.mes = mesNum;
    if (anio) match.anio = anioNum;
    const matchFiltered = withBecaExclude(match);

    const [rows, total] = await Promise.all([
        Payment.aggregate([
            { $match: matchFiltered },
            { $group: { _id: '$estado', count: { $sum: 1 }, monto: { $sum: '$montoFinal' } } },
        ]),
        Payment.countDocuments(matchFiltered),
    ]);

    const byEstado = {};
    let totalFacturado = 0;
    let totalCobrado = 0;
    for (const row of rows) {
        byEstado[row._id] = row.count;
        totalFacturado += row.monto || 0;
        if (row._id === 'pagado') totalCobrado += row.monto || 0;
    }

    let porcentajePrev = 0;
    let totalCobradoPrev = 0;
    if (Number.isFinite(mesNum) && Number.isFinite(anioNum)) {
        let mesAnt = mesNum - 1;
        let anioAnt = anioNum;
        if (mesAnt < 1) {
            mesAnt = 12;
            anioAnt -= 1;
        }
        const prevRows = await Payment.aggregate([
            { $match: withBecaExclude({ mes: mesAnt, anio: anioAnt, ...categoryFilter }) },
            {
                $group: {
                    _id: null,
                    totalFacturado: { $sum: '$montoFinal' },
                    totalCobrado: {
                        $sum: { $cond: [{ $eq: ['$estado', 'pagado'] }, '$montoFinal', 0] },
                    },
                },
            },
        ]);
        const prev = prevRows[0];
        totalCobradoPrev = prev?.totalCobrado || 0;
        const totalFacturadoPrev = prev?.totalFacturado || 0;
        porcentajePrev =
            totalFacturadoPrev > 0 ? Math.round((totalCobradoPrev / totalFacturadoPrev) * 100) : 0;
    }

    res.json({
        totalFacturado,
        totalCobrado,
        pendientes: byEstado.pendiente || 0,
        pagados: byEstado.pagado || 0,
        vencidos: byEstado.vencido || 0,
        enRevision: byEstado.en_revision || 0,
        total,
        porcentajeCobranza: totalFacturado > 0 ? Math.round((totalCobrado / totalFacturado) * 100) : 0,
        porcentajePrev,
        totalCobradoPrev,
    });
});

// @desc    Marcar cuotas vencidas manualmente (el cron diario hace esto automáticamente)
// @route   POST /api/financial/payments/check-overdue
const checkOverdue = asyncHandler(async (req, res) => {
    const { Payment } = req.models;
    const beforeIds = new Set(
        (await Payment.find({ estado: 'vencido' }).select('_id').lean()).map((p) => String(p._id)),
    );
    const modified = await markOverduePayments(req.models);
    const newlyVencidas = await Payment.find({ estado: 'vencido' })
        .select('atleta plan cuotaSocial tipo')
        .lean();
    const justMarked = newlyVencidas.filter((p) => !beforeIds.has(String(p._id)));
    const bajaResults = await evaluateDebtBajaForPayments(
        req.models,
        justMarked.length ? justMarked : newlyVencidas,
    );
    res.json({
        message: `Se marcaron ${modified} cuota(s) como vencidas.`,
        vencidas: modified,
        bajas: bajaResults.filter((r) => r.bajado).length,
    });
});

// @desc    Ajustar monto de una cuota individual
// @route   PATCH /api/financial/payments/:id/adjust
const adjustPayment = asyncHandler(async (req, res) => {
    const { montoFinal, notasAdmin } = req.body;
    const { Payment } = req.models;

    const payment = await Payment.findById(req.params.id);
    if (!payment) { res.status(404); throw new Error('Cuota no encontrada'); }
    if (payment.estado === 'pagado') { res.status(400); throw new Error('No se puede ajustar una cuota ya pagada'); }

    if (montoFinal !== undefined) {
        payment.descuentoAplicado = payment.montoOriginal - montoFinal;
        payment.montoFinal = montoFinal;
    }
    if (notasAdmin !== undefined) payment.notasAdmin = notasAdmin;

    const updated = await payment.save();
    await updated.populate('plan', 'nombre monto');
    await updated.populate('atleta', 'nombre apellido fotoPerfil');

    res.json(updated);
});

// @desc    Eliminar una cuota específica
// @route   DELETE /api/financial/payments/:id
const deletePayment = asyncHandler(async (req, res) => {
    const { Payment } = req.models;
    const payment = await Payment.findById(req.params.id)
        .populate('plan', 'nombre')
        .populate('cuotaSocial', 'nombre')
        .populate('atleta', 'nombre apellido');

    if (!payment) {
        res.status(404);
        throw new Error('Cuota no encontrada');
    }

    const label =
        payment.tipo === 'social'
            ? payment.cuotaSocial?.nombre || 'Cuota social'
            : payment.plan?.nombre || 'Cuota';
    const who = payment.atleta
        ? `${payment.atleta.nombre || ''} ${payment.atleta.apellido || ''}`.trim()
        : '';
    const period = `${payment.mes}/${payment.anio}`;
    const estado = payment.estado;

    await payment.deleteOne();

    res.json({
        message: `Cuota eliminada${who ? ` de ${who}` : ''}: ${label} (${period}, ${estado}).`,
        deletedId: req.params.id,
    });
});

// @desc    Familias elegibles al descuento (2+ atletas permanentes, mismo tutorPrincipal).
//          El tutor cuenta si también tiene rol atleta.
// @route   GET /api/financial/siblings?mes=&anio=&page=1&limit=30&search=
const getSiblings = asyncHandler(async (req, res) => {
    const { User, Enrollment, Payment } = req.models;
    const mesQ = req.query.mes ? parseInt(req.query.mes, 10) : null;
    const anioQ = req.query.anio ? parseInt(req.query.anio, 10) : null;
    const search = String(req.query.search || '').trim();
    const { page, limit, skip } = parsePageLimit(req, { defaultLimit: 30, maxLimit: 100 });

    const globalPct = await getGlobalFamilyDiscountPct(req.models);

    const athleteMatch = {
        ...roleQuery('atleta'),
        tutorPrincipal: { $ne: null },
        estado: { $ne: 'inactivo' },
        esPrueba: { $ne: true },
    };

    if (search) {
        const tutorIds = new Set();
        const athleteFilter = buildAthleteSearchFilter(search);
        if (athleteFilter) {
            const matchingAthletes = await User.find(athleteFilter).select('tutorPrincipal').lean();
            matchingAthletes.forEach((a) => {
                if (a.tutorPrincipal) tutorIds.add(String(a.tutorPrincipal));
            });
        }
        const tutorFilter = buildUserSearchFilter(search, { rol: 'tutor' });
        if (tutorFilter) {
            const matchingTutors = await User.find(tutorFilter).select('_id').lean();
            matchingTutors.forEach((t) => tutorIds.add(String(t._id)));
        }
        const adminFilter = buildUserSearchFilter(search, { rol: 'admin_club' });
        if (adminFilter) {
            const matchingAdmins = await User.find(adminFilter).select('_id').lean();
            matchingAdmins.forEach((t) => tutorIds.add(String(t._id)));
        }
        if (!tutorIds.size) {
            return res.json({
                globalDescuento: globalPct,
                familias: [],
                ...paginationMeta(page, limit, 0),
            });
        }
        // Aggregation $match does not cast string ids — must use ObjectId.
        athleteMatch.tutorPrincipal = { $in: toObjectIds(tutorIds) };
    }

    const tutorPagePipeline = [
        { $match: athleteMatch },
        {
            $lookup: {
                from: 'users',
                localField: 'tutorPrincipal',
                foreignField: '_id',
                as: 'tutorUser',
            },
        },
        { $unwind: '$tutorUser' },
        {
            $group: {
                _id: '$tutorPrincipal',
                nombre: { $first: '$tutorUser.nombre' },
                apellido: { $first: '$tutorUser.apellido' },
                hijoCount: { $sum: 1 },
                tutorRoles: { $first: '$tutorUser.roles' },
                tutorRol: { $first: '$tutorUser.rol' },
                tutorEstado: { $first: '$tutorUser.estado' },
                tutorEsPrueba: { $first: '$tutorUser.esPrueba' },
            },
        },
        {
            $addFields: {
                tutorCountsAsAthlete: {
                    $and: [
                        { $ne: ['$tutorEstado', 'inactivo'] },
                        { $ne: ['$tutorEsPrueba', true] },
                        {
                            $or: [
                                { $eq: ['$tutorRol', 'atleta'] },
                                { $in: ['atleta', { $ifNull: ['$tutorRoles', []] }] },
                            ],
                        },
                    ],
                },
            },
        },
        {
            $addFields: {
                familyCount: {
                    $add: ['$hijoCount', { $cond: ['$tutorCountsAsAthlete', 1, 0] }],
                },
            },
        },
        { $match: { familyCount: { $gte: 2 } } },
        { $sort: { nombre: 1, apellido: 1, _id: 1 } },
    ];

    const collation = { locale: 'es', strength: 1 };
    const [countAgg, pageAgg] = await Promise.all([
        User.aggregate([...tutorPagePipeline, { $count: 'total' }]).collation(collation),
        User.aggregate([...tutorPagePipeline, { $skip: skip }, { $limit: limit }]).collation(collation),
    ]);

    const totalFamilias = countAgg[0]?.total ?? 0;
    const pageTutorIds = pageAgg.map((row) => row._id);

    if (!pageTutorIds.length) {
        return res.json({
            globalDescuento: globalPct,
            familias: [],
            ...paginationMeta(page, limit, totalFamilias),
        });
    }

    const tutorDocs = await User.find({ _id: { $in: pageTutorIds } })
        .select('nombre apellido descuentoFamiliar rol roles estado esPrueba fotoPerfil')
        .lean();
    const tutorById = new Map(tutorDocs.map((t) => [String(t._id), t]));

    const atletasConTutor = await User.find({
        ...roleQuery('atleta'),
        tutorPrincipal: { $in: pageTutorIds },
        estado: { $ne: 'inactivo' },
        esPrueba: { $ne: true },
    })
        .select('nombre apellido tutorPrincipal fotoPerfil')
        .lean();

    // El tutor también cuenta si tiene rol atleta (misma regla que el descuento).
    for (const tid of pageTutorIds) {
        const tutor = tutorById.get(String(tid));
        if (!tutor || !userHasRole(tutor, 'atleta')) continue;
        if (tutor.estado === 'inactivo' || tutor.esPrueba === true) continue;
        const already = atletasConTutor.some((a) => String(a._id) === String(tid));
        if (!already) {
            atletasConTutor.push({
                _id: tutor._id,
                nombre: tutor.nombre,
                apellido: tutor.apellido,
                tutorPrincipal: tid,
                fotoPerfil: tutor.fotoPerfil,
                esTutorAtleta: true,
            });
        }
    }

    const atletaIds = atletasConTutor.map((a) => a._id);

    const impagas = await Payment.find({
        atleta: { $in: atletaIds },
        estado: { $in: ['pendiente', 'vencido'] },
    })
        .populate('plan', 'nombre monto')
        .populate('categoria', 'nombre')
        .lean();

    let cuotasMes = [];
    if (mesQ && anioQ) {
        cuotasMes = await Payment.find({ atleta: { $in: atletaIds }, mes: mesQ, anio: anioQ })
            .populate('plan', 'nombre monto')
            .populate('categoria', 'nombre')
            .lean();
    }

    const impagasByAtleta = {};
    const mesByAtleta = {};
    for (const p of impagas) {
        const aid = String(p.atleta);
        if (!impagasByAtleta[aid]) impagasByAtleta[aid] = [];
        impagasByAtleta[aid].push(p);
    }
    for (const p of cuotasMes) {
        mesByAtleta[String(p.atleta)] = p;
    }

    const activeEnrollments = await Enrollment.find({
        atleta: { $in: atletaIds },
        estado: 'activo',
    })
        .select('atleta descuentoPorcentaje motivoDescuento')
        .lean();
    const enrollmentByAtleta = {};
    for (const e of activeEnrollments) {
        enrollmentByAtleta[String(e.atleta)] = e;
    }

    const grupos = {};
    for (const a of atletasConTutor) {
        const tid = String(a.tutorPrincipal);
        if (!grupos[tid]) {
            grupos[tid] = { tutor: tutorById.get(tid) || null, hijos: [] };
        }
        const insc = enrollmentByAtleta[String(a._id)];
        const aid = String(a._id);
        grupos[tid].hijos.push({
            _id: a._id,
            nombre: a.nombre,
            apellido: a.apellido,
            esTutorAtleta: a.esTutorAtleta === true || aid === tid,
            descuentoPorcentaje: insc?.descuentoPorcentaje || 0,
            motivoDescuento: insc?.motivoDescuento || '',
            cuotaMes: mesByAtleta[aid] || null,
            cuotasImpagas: impagasByAtleta[aid] || [],
        });
    }

    const familias = pageTutorIds
        .map((tid) => {
            const g = grupos[String(tid)];
            if (!g?.tutor || g.hijos.length < 2) return null;
            g.hijos = sortUsersByName(g.hijos);
            const tutorPct = g.tutor.descuentoFamiliar;
            const fromEnrollments = Math.max(0, ...g.hijos.map((h) => h.descuentoPorcentaje || 0));
            const tieneOverride = tutorPct != null && !Number.isNaN(Number(tutorPct));
            const descuentoFamiliar = tieneOverride
                ? Math.min(100, Math.max(0, Number(tutorPct)))
                : fromEnrollments > 0
                  ? fromEnrollments
                  : globalPct;
            const cuotasImpagas = g.hijos.flatMap((h) => h.cuotasImpagas || []);
            const totalImpago = cuotasImpagas.reduce((s, p) => s + (p.montoFinal || 0), 0);
            return {
                ...g,
                descuentoFamiliar,
                descuentoEsPersonalizado: tieneOverride,
                cuotasImpagas,
                totalImpago,
                cantidadImpagas: cuotasImpagas.length,
            };
        })
        .filter(Boolean);

    res.json({
        globalDescuento: globalPct,
        familias,
        ...paginationMeta(page, limit, totalFamilias),
    });
});

// @desc    Aplicar descuento por hermanos a todas las inscripciones de los hijos de un tutor
// @route   PATCH /api/financial/siblings/discount
const applySiblingDiscount = asyncHandler(async (req, res) => {
    const { tutorId, porcentaje, applyOpenPayments, mes, anio } = req.body;
    const { User } = req.models;

    const familyCount = await countFamilyAthletesForDiscount(req.models, tutorId);
    if (!familyCount) {
        res.status(400);
        throw new Error('No hay atletas vinculados a esta familia.');
    }
    if (familyCount < 2) {
        res.status(400);
        throw new Error(
            'El descuento familiar solo aplica a familias con 2 o más atletas (incluye al tutor si también es atleta).',
        );
    }

    const pct = Number(String(porcentaje ?? '').trim().replace(',', '.'));
    if (Number.isNaN(pct) || pct < 0 || pct > 100) {
        res.status(400);
        throw new Error('Porcentaje inválido (0-100).');
    }

    const scope = ['none', 'current_month', 'all_open'].includes(applyOpenPayments)
        ? applyOpenPayments
        : 'none';

    const now = calendarMonthYearInTz(new Date(), req.clubTimezone);
    const result = await applyFamilyDiscountAndOptionalPayments(req.models, tutorId, pct, {
        applyOpenPayments: scope,
        mes: mes || now.mes,
        anio: anio || now.anio,
        updateTutor: true,
    });

    const parts = [
        `Descuento del ${pct}% aplicado a las inscripciones activas de la familia (${familyCount} atleta(s)).`,
    ];
    if (result.cuotasActualizadas > 0) {
        parts.push(`${result.cuotasActualizadas} cuota(s) abierta(s) actualizada(s).`);
    }

    res.json({
        message: parts.join(' '),
        actualizados: result.actualizados,
        cuotasActualizadas: result.cuotasActualizadas,
        cuotasAbiertasSinDto: result.cuotasAbiertasSinDto,
        cuotasMesSinDto: result.cuotasMesSinDto,
        needsOpenPaymentChoice:
            scope === 'none' && result.cuotasAbiertasSinDto > 0,
    });
});

// @desc    Buscar familias y aplicar descuentos vigentes (global/override) + opcional cuotas
// @route   POST /api/financial/siblings/sync-discounts
const syncSiblingDiscounts = asyncHandler(async (req, res) => {
    const { applyOpenPayments, mes, anio } = req.body || {};
    const scope = ['none', 'current_month', 'all_open'].includes(applyOpenPayments)
        ? applyOpenPayments
        : 'none';

    const now = calendarMonthYearInTz(new Date(), req.clubTimezone);
    const result = await syncAllFamilyDiscounts(req.models, {
        applyOpenPayments: scope,
        mes: mes || now.mes,
        anio: anio || now.anio,
    });

    const parts = [];
    if (result.familiasActualizadas > 0) {
        parts.push(
            `${result.familiasActualizadas} familia(s) con inscripción actualizada (${result.inscripcionesActualizadas} inscripción(es)).`,
        );
    } else {
        parts.push('Las inscripciones familiares ya tenían el descuento vigente.');
    }
    if (result.cuotasActualizadas > 0) {
        parts.push(`${result.cuotasActualizadas} cuota(s) abierta(s) recalculada(s).`);
    }

    res.json({
        message: parts.join(' '),
        ...result,
        needsOpenPaymentChoice:
            scope === 'none' && result.cuotasAbiertasSinDto > 0,
    });
});

// @desc    Obtener / actualizar descuento familiar global del club
// @route   GET|PATCH /api/financial/family-discount/global
const getGlobalFamilyDiscount = asyncHandler(async (req, res) => {
    const pct = await getGlobalFamilyDiscountPct(req.models);
    res.json({ descuentoFamiliarGlobal: pct });
});

const updateGlobalFamilyDiscount = asyncHandler(async (req, res) => {
    const { porcentaje } = req.body;
    const pct = await setGlobalFamilyDiscountPct(req.models, porcentaje);
    res.json({
        message: `Descuento global familiar actualizado al ${pct}%. Las familias nuevas lo recibirán automáticamente.`,
        descuentoFamiliarGlobal: pct,
    });
});

// @desc    Datos bancarios del club para transferencias
// @route   GET|PATCH /api/financial/transfer-bank
const getTransferBankSettings = asyncHandler(async (req, res) => {
    const datosTransferencia = await getTransferBankData(req.models);
    res.json({ datosTransferencia });
});

const updateTransferBankSettings = asyncHandler(async (req, res) => {
    const datosTransferencia = await setTransferBankData(req.models, req.body);
    res.json({
        message: 'Datos bancarios actualizados.',
        datosTransferencia,
    });
});

// @desc    Switch: cron día 1 genera cuotas (entrenamiento + sociales)
// @route   GET|PATCH /api/financial/auto-payment-generation
const getAutoPaymentGeneration = asyncHandler(async (req, res) => {
    const settings = await getAutoPaymentGenerationSettings(req.models);
    res.json(settings);
});

const updateAutoPaymentGeneration = asyncHandler(async (req, res) => {
    const {
        generacionAutomaticaCuotas,
        generacionAutomaticaDeportiva,
        generacionAutomaticaSocial,
    } = req.body || {};
    if (
        generacionAutomaticaCuotas === undefined &&
        generacionAutomaticaDeportiva === undefined &&
        generacionAutomaticaSocial === undefined
    ) {
        res.status(400);
        throw new Error('Indicá al menos un campo de generación automática (true/false).');
    }
    const settings = await updateAutoPaymentGenerationSettings(req.models, {
        generacionAutomaticaCuotas,
        generacionAutomaticaDeportiva,
        generacionAutomaticaSocial,
    });
    res.json({
        message: settings.generacionAutomaticaCuotas
            ? 'Configuración de generación automática guardada.'
            : 'Generación automática desactivada. Podés generarlas o adelantarlas a mano.',
        ...settings,
    });
});

// @desc    Reactivar un plan archivado
// @route   PATCH /api/financial/plans/:id/reactivate
const reactivatePlan = asyncHandler(async (req, res) => {
    const { Plan } = req.models;
    const plan = await Plan.findByIdAndUpdate(req.params.id, { activo: true }, { returnDocument: 'after' });
    if (!plan) {
        res.status(404);
        throw new Error('Plan no encontrado');
    }
    res.json({ message: 'Plan reactivado.', plan });
});

async function mercadoPagoReady(models) {
    return isClubMercadoPagoLinked(models);
}

function paymentEstadoTrasRechazo(payment) {
    if (payment.fechaVencimiento && new Date(payment.fechaVencimiento) < new Date()) {
        return 'vencido';
    }
    return 'pendiente';
}

function denyMemberPay(code, msg) {
    const err = new Error(msg);
    err.statusCode = code;
    throw err;
}

async function assertMemberCanPayPayments(req, payments) {
    const { User } = req.models;
    const list = Array.isArray(payments) ? payments : [payments];
    // Multirrol: usar todos los roles de la cuenta, no solo el shell activo (coach, nutri, etc.).
    const roles = normalizeUserRoles(req.user);
    const canTutor = roles.includes('tutor');
    const canSocio = roles.includes('socio');
    const canAtleta = roles.includes('atleta');

    for (const payment of list) {
        const atletaId = String(payment.atleta?._id || payment.atleta);
        const isSelf = atletaId === String(req.user._id);

        if (isSelf) {
            if (canTutor || canSocio) {
                // ok — cuota social propia / titular
            } else if (canAtleta) {
                const me = await User.findById(req.user._id).select('cuotasEnApp').lean();
                if (me?.cuotasEnApp === false) {
                    denyMemberPay(
                        403,
                        'Las cuotas en la app no están habilitadas para tu cuenta.',
                    );
                }
            } else {
                denyMemberPay(403, 'No autorizado.');
            }
        } else if (canTutor) {
            const hijo = await User.findById(atletaId).select('tutorPrincipal tutores rol roles').lean();
            if (!hijo || !userHasRole(hijo, 'atleta') || !isTutorOf(hijo, req.user._id)) {
                denyMemberPay(403, 'No podés pagar cuotas de este atleta.');
            }
        } else {
            denyMemberPay(403, 'Solo podés pagar tus cuotas.');
        }

        if (!['pendiente', 'vencido'].includes(payment.estado)) {
            denyMemberPay(400, 'Esta cuota no puede pagarse en su estado actual.');
        }
    }
}

function newTransferGrupoId() {
    return crypto.randomUUID();
}

function transferGrupoKey(payment) {
    if (payment.transferGrupoId) return String(payment.transferGrupoId);
    const ts = payment.fechaEnvioComprobante
        ? new Date(payment.fechaEnvioComprobante).getTime()
        : 0;
    const enviado = payment.enviadoPor?._id || payment.enviadoPor || '';
    return `legacy:${payment.comprobante || ''}|${enviado}|${ts}`;
}

function groupPendingTransfers(payments) {
    const map = new Map();
    for (const p of payments) {
        const key = transferGrupoKey(p);
        if (!map.has(key)) {
            map.set(key, {
                id: key,
                comprobante: p.comprobante,
                fechaEnvioComprobante: p.fechaEnvioComprobante,
                enviadoPor: p.enviadoPor,
                payments: [],
                totalMonto: 0,
            });
        }
        const group = map.get(key);
        group.payments.push(p);
        group.totalMonto += p.montoFinal || 0;
    }
    return [...map.values()].sort(
        (a, b) => new Date(b.fechaEnvioComprobante || 0) - new Date(a.fechaEnvioComprobante || 0),
    );
}

function paymentNoticeUserIds(atleta, fallbackId) {
    if (atleta && userHasRole(atleta, 'atleta')) {
        const tutors = tutorIdsOf(atleta);
        if (tutors.length) return tutors;
    }
    const self = atleta?._id || fallbackId;
    return self ? [String(self)] : [];
}

async function notifyPaymentRegistered(req, payment) {
    const { User } = req.models;
    try {
        const atleta = await User.findById(payment.atleta).select('tutorPrincipal tutores rol roles');
        const concepto =
            payment.tipo === 'social'
                ? payment.cuotaSocial?.nombre || 'cuota social'
                : payment.plan?.nombre || 'cuota';
        await createAppNotificationsMany(req.models, paymentNoticeUserIds(atleta, payment.atleta), {
            tipo: 'pago_registrado',
            titulo: 'Pago registrado',
            mensaje: `Se registró el pago de ${concepto} por $${payment.montoFinal}.`,
            referencia: payment._id,
        });
    } catch (e) {
        console.log('Error creando notificación de pago:', e.message);
    }
}

// @desc    Enviar comprobante de transferencia (una cuota)
// @route   POST /api/financial/payments/:id/submit-transfer
const submitTransferProof = asyncHandler(async (req, res) => {
    const { comprobante } = req.body;
    const url = typeof comprobante === 'string' ? comprobante.trim() : '';
    if (!url) {
        res.status(400);
        throw new Error('Subí una foto del comprobante de transferencia.');
    }

    const { Payment } = req.models;
    const payment = await Payment.findById(req.params.id).populate('plan', 'nombre');
    if (!payment) {
        res.status(404);
        throw new Error('La cuota no existe.');
    }

    await assertMemberCanPayPayments(req, payment);

    const grupoId = newTransferGrupoId();
    payment.estado = 'en_revision';
    payment.metodoPago = 'transferencia';
    payment.comprobante = url;
    payment.fechaEnvioComprobante = new Date();
    payment.enviadoPor = req.user._id;
    payment.motivoRechazo = '';
    payment.transferGrupoId = grupoId;

    const updated = await payment.save();
    await updated.populate('plan', 'nombre');
    res.json(updated);
});

// @desc    Enviar comprobante de transferencia (varias cuotas, un comprobante)
// @route   POST /api/financial/payments/submit-transfer-bulk
const submitBulkTransferProof = asyncHandler(async (req, res) => {
    const { paymentIds, comprobante } = req.body;
    const url = typeof comprobante === 'string' ? comprobante.trim() : '';
    if (!url) {
        res.status(400);
        throw new Error('Subí una foto del comprobante de transferencia.');
    }
    if (!Array.isArray(paymentIds) || !paymentIds.length) {
        res.status(400);
        throw new Error('Indicá al menos una cuota.');
    }

    const { Payment } = req.models;
    const ids = [...new Set(paymentIds.map((id) => String(id)))];
    const payments = await Payment.find({ _id: { $in: ids } }).populate('plan', 'nombre');

    if (payments.length !== ids.length) {
        res.status(400);
        throw new Error('Hay cuotas inválidas en la solicitud.');
    }

    await assertMemberCanPayPayments(req, payments);

    const now = new Date();
    const grupoId = newTransferGrupoId();
    const updated = [];
    for (const payment of payments) {
        payment.estado = 'en_revision';
        payment.metodoPago = 'transferencia';
        payment.comprobante = url;
        payment.fechaEnvioComprobante = now;
        payment.enviadoPor = req.user._id;
        payment.motivoRechazo = '';
        payment.transferGrupoId = grupoId;
        await payment.save();
        updated.push(payment);
    }

    res.json({ count: updated.length, transferGrupoId: grupoId, payments: updated });
});

// @desc    Listar transferencias pendientes de revisión (admin)
// @route   GET /api/financial/payments/pending-review
const getPendingTransferReviews = asyncHandler(async (req, res) => {
    const { Payment } = req.models;
    const payments = await Payment.find({ estado: 'en_revision' })
        .sort({ fechaEnvioComprobante: -1, updatedAt: -1 })
        .populate('plan', 'nombre monto')
        .populate('categoria', 'nombre')
        .populate('atleta', 'nombre apellido fotoPerfil')
        .populate('enviadoPor', 'nombre apellido rol')
        .lean();

    const groups = groupPendingTransfers(payments);
    res.json({ groups, total: groups.length });
});

// @desc    Aprobar un comprobante (una o varias cuotas del mismo envío)
// @route   PATCH /api/financial/payments/transfer-review/approve
const approveTransferReviewBatch = asyncHandler(async (req, res) => {
    const { paymentIds } = req.body;
    if (!Array.isArray(paymentIds) || !paymentIds.length) {
        res.status(400);
        throw new Error('Indicá al menos una cuota.');
    }

    const { Payment } = req.models;
    const ids = [...new Set(paymentIds.map((id) => String(id)))];
    const payments = await Payment.find({ _id: { $in: ids } }).populate('plan', 'nombre');

    if (payments.length !== ids.length) {
        res.status(400);
        throw new Error('Hay cuotas inválidas en la solicitud.');
    }

    for (const payment of payments) {
        if (payment.estado !== 'en_revision') {
            res.status(400);
            throw new Error('Una o más cuotas ya no están en revisión.');
        }
    }

    const now = new Date();
    const updated = [];
    for (const payment of payments) {
        const prevEstado = payment.estado;
        payment.estado = 'pagado';
        payment.metodoPago = 'transferencia';
        payment.fechaPago = now;
        payment.motivoRechazo = '';
        payment.registradoPor = req.user._id;
        payment.origenPago = 'admin';
        await payment.save();
        await notifyPaymentRegistered(req, payment);
        queuePaymentReceipt(req.models, payment._id, req.clubIdentifier);
        await maybeCreditOnTimeCuota(req.models, payment, {
            prevEstado,
            createdBy: req.user._id,
        });
        updated.push(payment);
    }

    res.json({ count: updated.length, payments: updated });
});

// @desc    Rechazar un comprobante (una o varias cuotas del mismo envío)
// @route   PATCH /api/financial/payments/transfer-review/reject
const rejectTransferReviewBatch = asyncHandler(async (req, res) => {
    const { paymentIds, motivoRechazo } = req.body;
    const motivo = typeof motivoRechazo === 'string' ? motivoRechazo.trim() : '';
    if (!motivo) {
        res.status(400);
        throw new Error('Indicá el motivo del rechazo.');
    }
    if (!Array.isArray(paymentIds) || !paymentIds.length) {
        res.status(400);
        throw new Error('Indicá al menos una cuota.');
    }

    const { Payment, User } = req.models;
    const ids = [...new Set(paymentIds.map((id) => String(id)))];
    const payments = await Payment.find({ _id: { $in: ids } }).populate('plan', 'nombre');

    if (payments.length !== ids.length) {
        res.status(400);
        throw new Error('Hay cuotas inválidas en la solicitud.');
    }

    for (const payment of payments) {
        if (payment.estado !== 'en_revision') {
            res.status(400);
            throw new Error('Una o más cuotas ya no están en revisión.');
        }
    }

    const updated = [];
    const notifyByDest = new Map();

    for (const payment of payments) {
        payment.estado = paymentEstadoTrasRechazo(payment);
        payment.motivoRechazo = motivo;
        payment.comprobante = '';
        payment.fechaEnvioComprobante = null;
        payment.enviadoPor = null;
        payment.transferGrupoId = null;
        await payment.save();
        updated.push(payment);

        const atleta = await User.findById(payment.atleta).select('tutorPrincipal tutores rol roles');
        for (const destinatario of paymentNoticeUserIds(atleta, payment.atleta)) {
            if (!notifyByDest.has(destinatario)) notifyByDest.set(destinatario, []);
            notifyByDest.get(destinatario).push(payment);
        }
    }

    for (const [destinatario, plist] of notifyByDest) {
        try {
            const cuotasTxt = plist.map((p) => p.plan?.nombre || 'cuota').join(', ');
            await createAppNotification(req.models, {
                usuario: destinatario,
                tipo: 'general',
                titulo: 'Comprobante rechazado',
                mensaje: `El comprobante de ${cuotasTxt} fue rechazado: ${motivo}`,
                referencia: plist[0]._id,
            });
        } catch (e) {
            console.log('Error notificación rechazo transferencia:', e.message);
        }
    }

    res.json({ count: updated.length, payments: updated });
});

async function paymentIdsInTransferGroup(req, anchorId) {
    const { Payment } = req.models;
    const payment = await Payment.findById(anchorId).lean();
    if (!payment) {
        res.status(404);
        throw new Error('La cuota no existe.');
    }

    if (payment.transferGrupoId) {
        const siblings = await Payment.find({
            transferGrupoId: payment.transferGrupoId,
            estado: 'en_revision',
        })
            .select('_id')
            .lean();
        return siblings.map((p) => p._id);
    }

    if (payment.comprobante && payment.fechaEnvioComprobante && payment.enviadoPor) {
        const siblings = await Payment.find({
            estado: 'en_revision',
            comprobante: payment.comprobante,
            enviadoPor: payment.enviadoPor,
            fechaEnvioComprobante: payment.fechaEnvioComprobante,
        })
            .select('_id')
            .lean();
        if (siblings.length > 1) return siblings.map((p) => p._id);
    }

    return [payment._id];
}

// @desc    Aprobar transferencia enviada por tutor/atleta (incluye el grupo si aplica)
// @route   PATCH /api/financial/payments/:id/approve-transfer
const approveTransferPayment = asyncHandler(async (req, res) => {
    const paymentIds = await paymentIdsInTransferGroup(req, req.params.id);
    req.body = { ...(req.body || {}), paymentIds };
    return approveTransferReviewBatch(req, res);
});

// @desc    Rechazar transferencia enviada por tutor/atleta (incluye el grupo si aplica)
// @route   PATCH /api/financial/payments/:id/reject-transfer
const rejectTransferPayment = asyncHandler(async (req, res) => {
    const paymentIds = await paymentIdsInTransferGroup(req, req.params.id);
    req.body = { ...(req.body || {}), paymentIds };
    return rejectTransferReviewBatch(req, res);
});

// @desc    Registrar un pago MANUAL (Efectivo/Transferencia)
// @route   PATCH /api/financial/payments/:id/pay
const registerManualPayment = asyncHandler(async (req, res) => {
    const { metodoPago, comprobante, notasAdmin } = req.body;
    const { Payment, Notification, User } = req.models;

    const payment = await Payment.findById(req.params.id).populate('plan', 'nombre');

    if (!payment) {
        res.status(404);
        throw new Error('El recibo no existe');
    }

    if (payment.estado === 'pagado') {
        res.status(400);
        throw new Error('Esta cuota ya se encuentra pagada');
    }

    const prevEstado = payment.estado;
    payment.estado = 'pagado';
    payment.metodoPago = metodoPago || 'efectivo';
    payment.fechaPago = Date.now();
    payment.motivoRechazo = '';
    payment.registradoPor = req.user._id;
    payment.origenPago = 'admin';
    if (comprobante) payment.comprobante = comprobante;
    if (notasAdmin) payment.notasAdmin = notasAdmin;

    const updatedPayment = await payment.save();
    
    await updatedPayment.populate('plan', 'nombre');

    await notifyPaymentRegistered(req, updatedPayment);
    queuePaymentReceipt(req.models, updatedPayment._id, req.clubIdentifier);
    await maybeCreditOnTimeCuota(req.models, updatedPayment, {
        prevEstado,
        createdBy: req.user._id,
    });

    res.json(updatedPayment);
});

// @desc    Registrar varios pagos manuales (familia / lote)
// @route   PATCH /api/financial/payments/pay-bulk
const registerBulkManualPayment = asyncHandler(async (req, res) => {
    const { paymentIds, metodoPago, notasAdmin } = req.body;
    const { Payment, Notification, User } = req.models;

    if (!Array.isArray(paymentIds) || !paymentIds.length) {
        res.status(400);
        throw new Error('Indicá al menos una cuota a pagar.');
    }

    const ids = [...new Set(paymentIds.map((id) => String(id)))];
    const payments = await Payment.find({ _id: { $in: ids } }).populate('plan', 'nombre');

    if (payments.length !== ids.length) {
        res.status(400);
        throw new Error('Hay cuotas inválidas en la solicitud.');
    }

    const yaPagadas = payments.filter((p) => p.estado === 'pagado');
    if (yaPagadas.length) {
        res.status(400);
        throw new Error('Una o más cuotas ya están pagadas.');
    }

    const now = Date.now();
    const metodo = metodoPago || 'efectivo';
    let total = 0;

    for (const payment of payments) {
        const prevEstado = payment.estado;
        payment.estado = 'pagado';
        payment.metodoPago = metodo;
        payment.fechaPago = now;
        payment.registradoPor = req.user._id;
        payment.origenPago = 'admin';
        if (notasAdmin) payment.notasAdmin = notasAdmin;
        await payment.save();
        total += payment.montoFinal || 0;
        queuePaymentReceipt(req.models, payment._id, req.clubIdentifier);
        await maybeCreditOnTimeCuota(req.models, payment, {
            prevEstado,
            createdBy: req.user._id,
        });

        try {
            const atleta = await User.findById(payment.atleta).select('tutorPrincipal tutores rol roles');
            await createAppNotificationsMany(req.models, paymentNoticeUserIds(atleta, payment.atleta), {
            tipo: 'pago_registrado',
            titulo: 'Pago Registrado',
            mensaje: `Se registró el pago de ${payment.plan?.nombre || 'cuota'} por $${payment.montoFinal}.`,
                referencia: payment._id,
            });
        } catch (e) {
            console.log('Error notificación pago bulk:', e.message);
        }
    }

    res.json({
        message: `Se registraron ${payments.length} pago(s) por $${total}.`,
        pagados: payments.length,
        total,
    });
});

// @desc    Cuotas de todos los hijos del tutor autenticado
// @route   GET /api/financial/payments/tutor-family
const getTutorFamilyPayments = asyncHandler(async (req, res) => {
    const { User, Payment } = req.models;

    if (!userHasRole(req.user, 'tutor')) {
        res.status(403);
        throw new Error('Solo disponible para tutores.');
    }

    const hijos = await User.find(hijosVinculadosFilter(req.user._id))
        .select('nombre apellido fechaNacimiento')
        .collation(userNameCollation)
        .sort(userNameMongoSort)
        .lean();

    const mpReady = await mercadoPagoReady(req.models);
    const datosTransferencia = await getTransferBankData(req.models);

    // El tutor es titular de su propia cuota social (socio / asignada) además de las de sus hijos.
    const ids = [req.user._id, ...hijos.map((h) => h._id)];
    const titular = {
        _id: req.user._id,
        nombre: req.user.nombre,
        apellido: req.user.apellido || '',
        isSelf: true,
    };

    const payments = await Payment.find({ atleta: { $in: ids } })
        .sort({ anio: -1, mes: -1 })
        .populate('plan', 'nombre monto')
        .populate('cuotaSocial', 'nombre monto')
        .populate('categoria', 'nombre')
        .populate('atleta', 'nombre apellido rol roles')
        .lean();

    if (!payments.length) {
        return res.json({
            titular,
            hijos,
            payments: [],
            impagas: [],
            stats: { totalPagado: 0, totalPendiente: 0, cuotasVencidas: 0, total: 0 },
            mercadoPagoReady: mpReady,
            datosTransferencia,
        });
    }

    const impagas = payments.filter((p) => ['pendiente', 'vencido'].includes(p.estado));
    const totalPagado = payments.filter((p) => p.estado === 'pagado').reduce((s, p) => s + p.montoFinal, 0);
    const totalPendiente = payments
        .filter((p) => ['pendiente', 'vencido', 'en_revision'].includes(p.estado))
        .reduce((s, p) => s + p.montoFinal, 0);

    res.json({
        titular,
        hijos,
        payments,
        impagas,
        stats: {
            totalPagado,
            totalPendiente,
            cuotasVencidas: impagas.filter((p) => p.estado === 'vencido').length,
            total: payments.length,
        },
        mercadoPagoReady: mpReady,
        datosTransferencia,
    });
});

async function assertMemberCanViewAtletaPayments(req, atletaId) {
    const { User } = req.models;
    const target = String(atletaId);
    // Multirrol: siempre mirar roles[] de la cuenta, no solo el shell activo (profe, nutri, etc.).
    const roles = normalizeUserRoles(req.user);
    const deny = (code, msg) => {
        const err = new Error(msg);
        err.statusCode = code;
        throw err;
    };

    const isSelf = target === String(req.user._id);

    // Finanzas staff: con el rol en la cuenta alcanza, aunque la sesión activa sea otra.
    if (roles.some((r) => ['admin_club', 'dirigente', 'administrativo'].includes(r))) {
        return;
    }

    // Propia cuota desde cualquier interfaz (coach, staff, socio, etc.).
    if (isSelf && (roles.includes('socio') || roles.includes('tutor'))) {
        return;
    }
    if (isSelf && roles.includes('atleta')) {
        const me = await User.findById(req.user._id).select('cuotasEnApp rol').lean();
        if (me && me.cuotasEnApp === false) {
            deny(403, 'Las cuotas en la app no están habilitadas para tu cuenta. Consultá en administración.');
        }
        return;
    }
    if (roles.includes('tutor')) {
        const hijo = await User.findById(target).select('tutorPrincipal tutores rol roles').lean();
        if (!hijo || !userHasRole(hijo, 'atleta')) {
            deny(400, 'Atleta no válido.');
        }
        if (!isTutorOf(hijo, req.user._id)) {
            deny(403, 'No tenés permiso para ver los pagos de este atleta.');
        }
        return;
    }
    deny(403, 'No autorizado.');
}

// @desc    Obtener estado de cuenta de un Atleta (Historial de pagos)
// @route   GET /api/financial/payments/atleta/:atletaId
// Optional period: period=month&mes=&anio= | period=range&desdeMes=&desdeAnio=&hastaMes=&hastaAnio=
const getAtletaPayments = asyncHandler(async (req, res) => {
    const { Payment } = req.models;
    const { page, limit, skip } = parsePageLimit(req, { defaultLimit: 30, maxLimit: 100 });

    await assertMemberCanViewAtletaPayments(req, req.params.atletaId);

    const filter = { atleta: req.params.atletaId };
    const period = String(req.query.period || 'all').toLowerCase();
    if (period === 'month') {
        const mes = Number(req.query.mes);
        const anio = Number(req.query.anio);
        if (Number.isFinite(mes) && mes >= 1 && mes <= 12 && Number.isFinite(anio)) {
            filter.mes = mes;
            filter.anio = anio;
        }
    } else if (period === 'range') {
        let dM = Number(req.query.desdeMes);
        let dA = Number(req.query.desdeAnio);
        let hM = Number(req.query.hastaMes);
        let hA = Number(req.query.hastaAnio);
        if (
            Number.isFinite(dM) && dM >= 1 && dM <= 12 && Number.isFinite(dA) &&
            Number.isFinite(hM) && hM >= 1 && hM <= 12 && Number.isFinite(hA)
        ) {
            let desdeIdx = dA * 12 + dM;
            let hastaIdx = hA * 12 + hM;
            if (desdeIdx > hastaIdx) {
                const t = desdeIdx;
                desdeIdx = hastaIdx;
                hastaIdx = t;
            }
            filter.$expr = {
                $and: [
                    { $gte: [{ $add: [{ $multiply: ['$anio', 12] }, '$mes'] }, desdeIdx] },
                    { $lte: [{ $add: [{ $multiply: ['$anio', 12] }, '$mes'] }, hastaIdx] },
                ],
            };
        }
    }

    const total = await Payment.countDocuments(filter);

    const history = await Payment.find(filter)
        .sort({ anio: -1, mes: -1 })
        .skip(skip)
        .limit(limit)
        .populate('plan', 'nombre monto')
        .populate('cuotaSocial', 'nombre monto')
        .populate({ path: 'categoria', select: 'nombre disciplina', populate: { path: 'disciplina', select: 'nombre' } })
        .populate('registradoPor', 'nombre apellido');

    const allForStats = await Payment.find(filter).select('estado montoFinal').lean();
    const totalPagado = allForStats.filter((p) => p.estado === 'pagado').reduce((s, p) => s + p.montoFinal, 0);
    const totalPendiente = allForStats
        .filter((p) => ['pendiente', 'vencido', 'en_revision'].includes(p.estado))
        .reduce((s, p) => s + p.montoFinal, 0);
    const cuotasVencidas = allForStats.filter((p) => p.estado === 'vencido').length;
    const mpReady = await mercadoPagoReady(req.models);
    const datosTransferencia = await getTransferBankData(req.models);

    res.json({ 
        payments: history,
        stats: { totalPagado, totalPendiente, cuotasVencidas, total: allForStats.length },
        mercadoPagoReady: mpReady,
        datosTransferencia,
        ...paginationMeta(page, limit, total),
    });
});

// @desc    Dashboard de morosidad
// @route   GET /api/financial/stats/morosidad?mes=5&anio=2026
const getMorosidad = asyncHandler(async (req, res) => {
    const { Payment, User } = req.models;
    const { mes, anio } = req.query;

    const m = parseInt(mes);
    const a = parseInt(anio);

    // Stats del mes actual
    const cuotasMes = await Payment.find({ mes: m, anio: a });
    const totalFacturado = cuotasMes.reduce((s, p) => s + p.montoFinal, 0);
    const totalCobrado = cuotasMes.filter(p => p.estado === 'pagado').reduce((s, p) => s + p.montoFinal, 0);
    const porcentajeCobranza = totalFacturado > 0 ? Math.round((totalCobrado / totalFacturado) * 100) : 0;

    // Mes anterior
    let mesAnt = m - 1, anioAnt = a;
    if (mesAnt < 1) { mesAnt = 12; anioAnt--; }
    const cuotasPrev = await Payment.find({ mes: mesAnt, anio: anioAnt });
    const totalCobradoPrev = cuotasPrev.filter(p => p.estado === 'pagado').reduce((s, p) => s + p.montoFinal, 0);
    const totalFacturadoPrev = cuotasPrev.reduce((s, p) => s + p.montoFinal, 0);
    const porcentajePrev = totalFacturadoPrev > 0 ? Math.round((totalCobradoPrev / totalFacturadoPrev) * 100) : 0;

    // Ranking de deudores: atletas con más cuotas pendientes/vencidas (global, no solo del mes)
    const deudas = await Payment.find({ estado: { $in: ['pendiente', 'vencido'] } })
        .populate('atleta', 'nombre apellido email fotoPerfil');

    const deudorMap = {};
    for (const d of deudas) {
        if (!d.atleta) continue;
        const id = d.atleta._id.toString();
        if (!deudorMap[id]) {
            deudorMap[id] = {
                atleta: { _id: d.atleta._id, nombre: d.atleta.nombre, apellido: d.atleta.apellido, email: d.atleta.email },
                cuotasPendientes: 0,
                montoTotal: 0
            };
        }
        deudorMap[id].cuotasPendientes++;
        deudorMap[id].montoTotal += d.montoFinal;
    }

    const ranking = Object.values(deudorMap)
        .sort((a, b) => b.montoTotal - a.montoTotal)
        .slice(0, 20); // Top 20

    // Evolución últimos 6 meses
    const evolucion = [];
    let mEv = m, aEv = a;
    for (let i = 0; i < 6; i++) {
        const cuotas = await Payment.find({ mes: mEv, anio: aEv });
        const facturado = cuotas.reduce((s, p) => s + p.montoFinal, 0);
        const cobrado = cuotas.filter(p => p.estado === 'pagado').reduce((s, p) => s + p.montoFinal, 0);
        evolucion.unshift({ mes: mEv, anio: aEv, facturado, cobrado, porcentaje: facturado > 0 ? Math.round((cobrado / facturado) * 100) : 0 });
        mEv--;
        if (mEv < 1) { mEv = 12; aEv--; }
    }

    res.json({
        mesActual: { totalFacturado, totalCobrado, porcentajeCobranza, pendientes: cuotasMes.filter(p => p.estado === 'pendiente').length, vencidos: cuotasMes.filter(p => p.estado === 'vencido').length },
        mesAnterior: { totalFacturado: totalFacturadoPrev, totalCobrado: totalCobradoPrev, porcentaje: porcentajePrev },
        ranking,
        evolucion
    });
});

// @desc    Enviar recordatorios / avisar morosos
// @route   POST /api/financial/notifications/send-reminders
const sendReminders = asyncHandler(async (req, res) => {
    const force = Boolean(req.body?.force);
    const onlyVencidas = Boolean(req.body?.onlyVencidas ?? req.body?.morosos);
    const mes = req.body?.mes != null ? Number(req.body.mes) : undefined;
    const anio = req.body?.anio != null ? Number(req.body.anio) : undefined;

    const { enviados, daysBefore } = await sendCuotaReminders(req.models, {
        force,
        onlyVencidas,
        mes,
        anio,
        timezone: req.clubTimezone,
    });

    const label = onlyVencidas ? 'aviso(s) a morosos' : 'recordatorio(s)';
    res.json({
        message: enviados
            ? `Se enviaron ${enviados} ${label}.`
            : onlyVencidas
              ? 'No hay cuotas vencidas para avisar (o ya estaban avisadas).'
              : 'No hay recordatorios nuevos para enviar.',
        enviados,
        daysBefore,
        force,
        onlyVencidas,
    });
});

// @desc    Descargar PDF de comprobante (base64 autenticado; no depende de Cloudinary público)
// @route   GET /api/financial/payments/:id/recibo
const getPaymentReceipt = asyncHandler(async (req, res) => {
    const { Payment } = req.models;
    const payment = await Payment.findById(req.params.id).select('atleta estado reciboUrl').lean();
    if (!payment) {
        res.status(404);
        throw new Error('Cuota no encontrada.');
    }
    await assertMemberCanViewAtletaPayments(req, payment.atleta);

    const { base64, filename, mimeType } = await buildPaymentReceiptPdf(req.models, req.params.id, {
        clubIdentifier: req.clubIdentifier,
        clubNombre: req.clubIdentifier || 'Club',
    });

    queuePaymentReceipt(req.models, req.params.id, req.clubIdentifier);

    res.json({
        filename,
        mimeType,
        base64,
    });
});

// @desc    PDF único con varias cuotas pagadas (impresión presencial)
// @route   POST /api/financial/payments/recibo-bulk
const getBulkPaymentReceipt = asyncHandler(async (req, res) => {
    const ids = Array.isArray(req.body?.paymentIds) ? req.body.paymentIds : [];
    if (!ids.length) {
        res.status(400);
        throw new Error('Seleccioná al menos una cuota pagada.');
    }

    const { Payment } = req.models;
    const lean = await Payment.find({ _id: { $in: ids } }).select('atleta estado').lean();
    if (!lean.length) {
        res.status(404);
        throw new Error('Cuotas no encontradas.');
    }

    const atletaIds = [...new Set(lean.map((p) => String(p.atleta)))];
    for (const atletaId of atletaIds) {
        await assertMemberCanViewAtletaPayments(req, atletaId);
    }

    const { base64, filename, mimeType } = await buildBulkPaymentReceiptPdf(req.models, ids, {
        clubIdentifier: req.clubIdentifier,
        clubNombre: req.clubIdentifier || 'Club',
    });

    res.json({ filename, mimeType, base64 });
});

// @desc    Editar un plan (Ideal para actualizar precios)
// @route   PUT /api/financial/plans/:id
const updatePlan = asyncHandler(async (req, res) => {
    const { Plan } = req.models;
    const body = { ...req.body };
    if (body.porcentajeRecargo !== undefined) {
        body.porcentajeRecargo = clampRecargoPct(body.porcentajeRecargo);
    }
    if (body.esBeca !== undefined) {
        body.esBeca = body.esBeca === true || body.esBeca === 'true';
        if (body.esBeca) body.monto = 0;
    }
    if (body.bajaPorVencidasActiva !== undefined) {
        body.bajaPorVencidasActiva = body.bajaPorVencidasActiva === true || body.bajaPorVencidasActiva === 'true';
    }
    if (body.bajaTrasVencidas !== undefined) {
        body.bajaTrasVencidas = Math.min(36, Math.max(1, Number(body.bajaTrasVencidas) || 3));
    }
    const plan = await Plan.findByIdAndUpdate(req.params.id, body, { returnDocument: 'after' });
    if (!plan) { res.status(404); throw new Error('Plan no encontrado'); }
    res.json(plan);
});

// @desc    Eliminar un plan (hard delete si no tiene historial)
// @route   DELETE /api/financial/plans/:id
const deletePlan = asyncHandler(async (req, res) => {
    const { Plan, Payment, Enrollment, Category, Discipline } = req.models;
    const planId = req.params.id;

    const plan = await Plan.findById(planId);
    if (!plan) {
        res.status(404);
        throw new Error('Plan no encontrado');
    }

    const [paymentsCount, enrollmentsCount, categoriesCount, disciplinesCount] = await Promise.all([
        Payment.countDocuments({ plan: planId }),
        Enrollment.countDocuments({ plan: planId }),
        Category.countDocuments({ planDefault: planId }),
        Discipline.countDocuments({ planDefault: planId }),
    ]);

    if (paymentsCount > 0) {
        res.status(400);
        throw new Error(
            'No se puede eliminar: hay cuotas históricas con este plan. Cambiá las inscripciones o dejá el plan sin usar.',
        );
    }
    if (enrollmentsCount > 0) {
        res.status(400);
        throw new Error(
            'No se puede eliminar: hay inscripciones que todavía tienen este plan asignado.',
        );
    }
    if (categoriesCount > 0 || disciplinesCount > 0) {
        res.status(400);
        throw new Error(
            'No se puede eliminar: es el plan por defecto de una categoría o disciplina. Cambiá el plan default primero.',
        );
    }

    await Plan.findByIdAndDelete(planId);
    res.json({ message: 'Plan eliminado.' });
});

export {
    createPlan,
    getPlans,
    generarCuotasMes,
    advanceAthletePayments,
    backfillAthletePayments,
    getAdvancePaymentsInfo,
    listSocialFees,
    createSocialFee,
    updateSocialFeeById,
    deleteSocialFeeById,
    assignSocialFee,
    getSocialFee,
    updateSocialFee,
    generarCuotaSocialMes,
    getAllPayments,
    getPaymentStats,
    registerManualPayment,
    registerBulkManualPayment,
    submitTransferProof,
    submitBulkTransferProof,
    getPendingTransferReviews,
    approveTransferPayment,
    rejectTransferPayment,
    approveTransferReviewBatch,
    rejectTransferReviewBatch,
    getTutorFamilyPayments,
    getAtletaPayments,
    getPaymentReceipt,
    getBulkPaymentReceipt,
    updatePlan,
    deletePlan,
    reactivatePlan,
    getSiblings,
    applySiblingDiscount,
    syncSiblingDiscounts,
    getGlobalFamilyDiscount,
    updateGlobalFamilyDiscount,
    getTransferBankSettings,
    updateTransferBankSettings,
    getAutoPaymentGeneration,
    updateAutoPaymentGeneration,
    checkOverdue,
    adjustPayment,
    deletePayment,
    getMorosidad,
    sendReminders,
};