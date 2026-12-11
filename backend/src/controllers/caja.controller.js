import asyncHandler from 'express-async-handler';
import { getBecaPlanIds, excludeBecaPaymentsFilter } from '../services/becaPlan.service.js';
import { ensureSponsorPaymentsForMonth } from './sponsor.controller.js';
import {
    calendarPartsInTz,
    DEFAULT_CLUB_TIMEZONE,
    normalizeClubTimezone,
} from '../utils/timeHelper.js';

function parsePeriod(mes, anio) {
    const m = Number(mes);
    const a = Number(anio);
    if (!Number.isInteger(m) || m < 1 || m > 12) {
        const err = new Error('Mes inválido (1-12).');
        err.statusCode = 400;
        throw err;
    }
    if (!Number.isInteger(a) || a < 2000 || a > 2100) {
        const err = new Error('Año inválido.');
        err.statusCode = 400;
        throw err;
    }
    return { mes: m, anio: a };
}

function monthDateRange(mes, anio) {
    const from = new Date(anio, mes - 1, 1, 0, 0, 0, 0);
    const to = new Date(anio, mes, 1, 0, 0, 0, 0);
    return { from, to };
}

function round2(n) {
    return Math.round((Number(n) || 0) * 100) / 100;
}

function emptyMetodoBucket() {
    return { total: 0, cuotas: 0, sponsors: 0, eventos: 0, alquileres: 0 };
}

/** Normalize mixed enums (tickets use mercadopago, cuotas use mercado_pago). */
function normalizeMetodoKey(raw, origenPago) {
    const v = String(raw || '')
        .trim()
        .toLowerCase()
        .replace(/\s+/g, '_');
    if (v === 'mercadopago' || v === 'mercado_pago') return 'mercado_pago';
    if (v === 'efectivo' || v === 'transferencia' || v === 'otro') return v;
    if (String(origenPago || '') === 'mercado_pago') return 'mercado_pago';
    if (String(origenPago || '') === 'admin') return 'efectivo';
    return 'otro';
}

function addMetodo(porMetodo, key, moduleKey, amount) {
    const k = key || 'otro';
    if (!porMetodo[k]) porMetodo[k] = emptyMetodoBucket();
    const n = Number(amount) || 0;
    porMetodo[k][moduleKey] = round2((porMetodo[k][moduleKey] || 0) + n);
    porMetodo[k].total = round2((porMetodo[k].total || 0) + n);
}

function displayName(u) {
    if (!u) return 'Sin nombre';
    const full = [u.nombre, u.apellido].filter(Boolean).join(' ').trim();
    return full || u.email || 'Sin nombre';
}

function pad2(n) {
    return String(n).padStart(2, '0');
}

function ymdFromParts(year, month, day) {
    return `${year}-${pad2(month)}-${pad2(day)}`;
}

function parseFechaYmd(raw, tz) {
    const s = String(raw || '').trim();
    if (!s) {
        const p = calendarPartsInTz(new Date(), tz);
        return { year: p.year, month: p.month, day: p.day, ymd: ymdFromParts(p.year, p.month, p.day) };
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
        const [year, month, day] = s.split('-').map(Number);
        const dt = new Date(Date.UTC(year, month - 1, day));
        if (
            dt.getUTCFullYear() === year &&
            dt.getUTCMonth() === month - 1 &&
            dt.getUTCDate() === day
        ) {
            return { year, month, day, ymd: s };
        }
    }
    const err = new Error('Fecha inválida (YYYY-MM-DD).');
    err.statusCode = 400;
    throw err;
}

/** Instant UTC whose clock in `tz` matches the given civil datetime. */
function utcFromZoned(year, month, day, hour, minute, second, tz) {
    let utc = Date.UTC(year, month - 1, day, hour, minute, second);
    for (let i = 0; i < 4; i += 1) {
        const p = calendarPartsInTz(new Date(utc), tz);
        const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
        const wanted = Date.UTC(year, month - 1, day, hour, minute, second);
        utc += wanted - asUtc;
    }
    return new Date(utc);
}

function dayRangeInTz(year, month, day, tz) {
    const from = utcFromZoned(year, month, day, 0, 0, 0, tz);
    const next = new Date(Date.UTC(year, month - 1, day + 1));
    const to = utcFromZoned(
        next.getUTCFullYear(),
        next.getUTCMonth() + 1,
        next.getUTCDate(),
        0,
        0,
        0,
        tz,
    );
    return { from, to };
}

function paidOnDayMatch(dateField, from, to) {
    return {
        $or: [
            { [dateField]: { $gte: from, $lt: to } },
            {
                $and: [
                    { $or: [{ [dateField]: null }, { [dateField]: { $exists: false } }] },
                    { updatedAt: { $gte: from, $lt: to } },
                ],
            },
        ],
    };
}

function movementTime(doc, dateField) {
    return doc?.[dateField] || doc?.updatedAt || doc?.createdAt || null;
}

function formatHour(iso, tz) {
    if (!iso) return '';
    try {
        return new Date(iso).toLocaleTimeString('es-AR', {
            timeZone: tz,
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23',
        });
    } catch {
        return '';
    }
}

/**
 * Resumen de caja del período (mes/año) con las mismas reglas de cada módulo.
 * @route GET /api/financial/caja?mes=&anio=
 */
const getCaja = asyncHandler(async (req, res) => {
    const {
        Payment,
        SponsorPayment,
        Rental,
        ClubEvent,
        EventTicketOrder,
        PayrollEntry,
        Bill,
        User,
    } = req.models;

    const { mes, anio } = parsePeriod(req.query.mes, req.query.anio);
    const { from, to } = monthDateRange(mes, anio);

    // Alinea filas de sponsors (mensual vs anual) antes de sumar ingresos esperados/cobrados.
    await ensureSponsorPaymentsForMonth(req.models, mes, anio);

    const becaPlanIds = await getBecaPlanIds(req.models);
    const becaExclude = excludeBecaPaymentsFilter(becaPlanIds);
    const paymentMatch = becaExclude ? { $and: [{ mes, anio }, becaExclude] } : { mes, anio };
    const paidPaymentMatch = becaExclude
        ? { $and: [{ mes, anio, estado: 'pagado' }, becaExclude] }
        : { mes, anio, estado: 'pagado' };

    const rentalMatch = {
        estadoReserva: { $ne: 'cancelada' },
        fecha: { $gte: from, $lt: to },
    };

    const [
        cuotasRows,
        sponsorsRows,
        alquileresRows,
        eventIds,
        nominaRows,
        gastosRows,
        cuotasPorMetodo,
        sponsorsPorMetodo,
        cuotasPorVendedor,
        alquileresPorOrigen,
        alquileresPorVendedor,
    ] = await Promise.all([
        Payment.aggregate([
            { $match: paymentMatch },
            {
                $group: {
                    _id: { tipo: { $ifNull: ['$tipo', 'entrenamiento'] }, categoria: '$categoria' },
                    facturado: { $sum: { $ifNull: ['$montoFinal', 0] } },
                    cobrado: {
                        $sum: {
                            $cond: [{ $eq: ['$estado', 'pagado'] }, { $ifNull: ['$montoFinal', 0] }, 0],
                        },
                    },
                },
            },
        ]),
        SponsorPayment.aggregate([
            { $match: { mes, anio } },
            {
                $group: {
                    _id: null,
                    esperado: { $sum: { $ifNull: ['$monto', 0] } },
                    cobrado: {
                        $sum: {
                            $cond: [{ $eq: ['$estado', 'pagado'] }, { $ifNull: ['$monto', 0] }, 0],
                        },
                    },
                },
            },
        ]),
        Rental.aggregate([
            { $match: rentalMatch },
            {
                $group: {
                    _id: null,
                    facturado: { $sum: { $ifNull: ['$montoTotal', 0] } },
                    cobrado: { $sum: { $ifNull: ['$señaPagada', 0] } },
                },
            },
        ]),
        ClubEvent.find({ fechaInicio: { $gte: from, $lt: to } }).select('_id').lean(),
        PayrollEntry.aggregate([
            { $match: { mes, anio } },
            { $group: { _id: null, total: { $sum: { $ifNull: ['$monto', 0] } } } },
        ]),
        Bill.aggregate([
            { $match: { fecha: { $gte: from, $lt: to } } },
            {
                $group: {
                    _id: null,
                    total: { $sum: { $ifNull: ['$monto', 0] } },
                    pagado: {
                        $sum: {
                            $cond: [{ $eq: ['$estado', 'pagado'] }, { $ifNull: ['$monto', 0] }, 0],
                        },
                    },
                    pendiente: {
                        $sum: {
                            $cond: [{ $eq: ['$estado', 'pendiente'] }, { $ifNull: ['$monto', 0] }, 0],
                        },
                    },
                },
            },
        ]),
        Payment.aggregate([
            { $match: paidPaymentMatch },
            {
                $group: {
                    _id: { $ifNull: ['$metodoPago', 'otro'] },
                    total: { $sum: { $ifNull: ['$montoFinal', 0] } },
                },
            },
        ]),
        SponsorPayment.aggregate([
            { $match: { mes, anio, estado: 'pagado' } },
            {
                $group: {
                    _id: { $ifNull: ['$metodoPago', 'otro'] },
                    total: { $sum: { $ifNull: ['$monto', 0] } },
                },
            },
        ]),
        Payment.aggregate([
            { $match: { ...paidPaymentMatch, registradoPor: { $ne: null } } },
            {
                $group: {
                    _id: '$registradoPor',
                    cuotas: { $sum: { $ifNull: ['$montoFinal', 0] } },
                },
            },
        ]),
        Rental.aggregate([
            { $match: rentalMatch },
            { $unwind: '$historialPagos' },
            {
                $group: {
                    _id: {
                        origen: { $ifNull: ['$historialPagos.origenPago', 'admin'] },
                    },
                    total: { $sum: { $ifNull: ['$historialPagos.monto', 0] } },
                },
            },
        ]),
        Rental.aggregate([
            { $match: rentalMatch },
            { $unwind: '$historialPagos' },
            { $match: { 'historialPagos.registradoPor': { $ne: null } } },
            {
                $group: {
                    _id: '$historialPagos.registradoPor',
                    alquileres: { $sum: { $ifNull: ['$historialPagos.monto', 0] } },
                },
            },
        ]),
    ]);

    const ids = (eventIds || []).map((e) => e._id);
    let eventosCobrado = 0;
    let eventosOrdenes = 0;
    let eventosPorMetodo = [];
    let eventosPorVendedor = [];
    if (ids.length) {
        const [eventosAgg, eventosMetodoAgg, eventosVendedorAgg] = await Promise.all([
            EventTicketOrder.aggregate([
                {
                    $match: {
                        evento: { $in: ids },
                        estado: { $in: ['pagada', 'gratis'] },
                    },
                },
                {
                    $group: {
                        _id: null,
                        cobrado: { $sum: { $ifNull: ['$montoTotal', 0] } },
                        ordenes: { $sum: 1 },
                    },
                },
            ]),
            EventTicketOrder.aggregate([
                {
                    $match: {
                        evento: { $in: ids },
                        estado: { $in: ['pagada', 'gratis'] },
                    },
                },
                {
                    $group: {
                        _id: {
                            medio: { $ifNull: ['$medioPago', ''] },
                            origen: { $ifNull: ['$origenPago', null] },
                        },
                        total: { $sum: { $ifNull: ['$montoTotal', 0] } },
                    },
                },
            ]),
            EventTicketOrder.aggregate([
                {
                    $match: {
                        evento: { $in: ids },
                        estado: { $in: ['pagada', 'gratis'] },
                        registradoPor: { $ne: null },
                    },
                },
                {
                    $group: {
                        _id: '$registradoPor',
                        eventos: { $sum: { $ifNull: ['$montoTotal', 0] } },
                    },
                },
            ]),
        ]);
        eventosCobrado = eventosAgg[0]?.cobrado || 0;
        eventosOrdenes = eventosAgg[0]?.ordenes || 0;
        eventosPorMetodo = eventosMetodoAgg || [];
        eventosPorVendedor = eventosVendedorAgg || [];
    }

    const catIds = [...new Set(cuotasRows.map((r) => r._id?.categoria).filter(Boolean).map(String))];
    const catDocs = catIds.length
        ? await req.models.Category.find({ _id: { $in: catIds } }).select('nombre').lean()
        : [];
    const catName = new Map(catDocs.map((c) => [String(c._id), c.nombre]));

    const byTipo = { entrenamiento: { facturado: 0, cobrado: 0 }, social: { facturado: 0, cobrado: 0 } };
    const porCategoria = [];
    for (const row of cuotasRows) {
        const tipo = row._id?.tipo === 'social' ? 'social' : 'entrenamiento';
        byTipo[tipo].facturado += Number(row.facturado) || 0;
        byTipo[tipo].cobrado += Number(row.cobrado) || 0;
        if (tipo === 'entrenamiento') {
            const cid = row._id?.categoria ? String(row._id.categoria) : null;
            porCategoria.push({
                categoriaId: cid,
                categoriaNombre: cid ? catName.get(cid) || 'Sin nombre' : 'Sin categoría',
                facturado: round2(row.facturado),
                cobrado: round2(row.cobrado),
                pendiente: round2(Math.max(0, (Number(row.facturado) || 0) - (Number(row.cobrado) || 0))),
            });
        }
    }
    for (const k of Object.keys(byTipo)) {
        byTipo[k].facturado = round2(byTipo[k].facturado);
        byTipo[k].cobrado = round2(byTipo[k].cobrado);
        byTipo[k].pendiente = round2(Math.max(0, byTipo[k].facturado - byTipo[k].cobrado));
    }
    const cuotasFacturado = round2(byTipo.entrenamiento.facturado + byTipo.social.facturado);
    const cuotasCobrado = round2(byTipo.entrenamiento.cobrado + byTipo.social.cobrado);
    const cuotasPendiente = round2(Math.max(0, cuotasFacturado - cuotasCobrado));

    const sponsorsEsperado = round2(sponsorsRows[0]?.esperado);
    const sponsorsCobrado = round2(sponsorsRows[0]?.cobrado);

    const alquileresFacturado = round2(alquileresRows[0]?.facturado);
    const alquileresCobrado = round2(alquileresRows[0]?.cobrado);

    const eventosCobradoR = round2(eventosCobrado);

    const nominaTotal = round2(nominaRows[0]?.total);
    const gastosTotal = round2(gastosRows[0]?.total);
    const gastosPagado = round2(gastosRows[0]?.pagado);
    const gastosPendiente = round2(gastosRows[0]?.pendiente);

    const totalCobrado = round2(
        cuotasCobrado + sponsorsCobrado + alquileresCobrado + eventosCobradoR,
    );
    const totalFacturado = round2(
        cuotasFacturado + sponsorsEsperado + alquileresFacturado + eventosCobradoR,
    );
    const egresosTotal = round2(nominaTotal + gastosTotal);
    const resultado = round2(totalCobrado - egresosTotal);

    // --- Por medio de pago ---
    const porMetodoMap = {
        efectivo: emptyMetodoBucket(),
        transferencia: emptyMetodoBucket(),
        mercado_pago: emptyMetodoBucket(),
        otro: emptyMetodoBucket(),
    };
    for (const row of cuotasPorMetodo) {
        addMetodo(porMetodoMap, normalizeMetodoKey(row._id), 'cuotas', row.total);
    }
    for (const row of sponsorsPorMetodo) {
        addMetodo(porMetodoMap, normalizeMetodoKey(row._id), 'sponsors', row.total);
    }
    for (const row of eventosPorMetodo) {
        addMetodo(
            porMetodoMap,
            normalizeMetodoKey(row._id?.medio, row._id?.origen),
            'eventos',
            row.total,
        );
    }
    for (const row of alquileresPorOrigen) {
        addMetodo(
            porMetodoMap,
            normalizeMetodoKey('', row._id?.origen),
            'alquileres',
            row.total,
        );
    }
    const porMetodo = ['efectivo', 'transferencia', 'mercado_pago', 'otro'].map((key) => ({
        metodo: key,
        ...porMetodoMap[key],
    }));

    // --- Por vendedor (staff que registró) ---
    const sellerMap = new Map();
    const bumpSeller = (id, field, amount) => {
        if (!id) return;
        const key = String(id);
        if (!sellerMap.has(key)) {
            sellerMap.set(key, { userId: key, cuotas: 0, eventos: 0, alquileres: 0, total: 0 });
        }
        const row = sellerMap.get(key);
        const n = Number(amount) || 0;
        row[field] = round2(row[field] + n);
        row.total = round2(row.total + n);
    };
    for (const row of cuotasPorVendedor) bumpSeller(row._id, 'cuotas', row.cuotas);
    for (const row of eventosPorVendedor) bumpSeller(row._id, 'eventos', row.eventos);
    for (const row of alquileresPorVendedor) bumpSeller(row._id, 'alquileres', row.alquileres);

    const sellerIds = [...sellerMap.keys()];
    const sellerUsers = sellerIds.length
        ? await User.find({ _id: { $in: sellerIds } })
              .select('nombre apellido email')
              .lean()
        : [];
    const sellerName = new Map(sellerUsers.map((u) => [String(u._id), displayName(u)]));
    const porVendedor = [...sellerMap.values()]
        .map((row) => ({
            ...row,
            nombre: sellerName.get(row.userId) || 'Usuario',
        }))
        .sort((a, b) => b.total - a.total || a.nombre.localeCompare(b.nombre, 'es'));

    res.json({
        mes,
        anio,
        ingresos: {
            cuotas: {
                facturado: cuotasFacturado,
                cobrado: cuotasCobrado,
                pendiente: cuotasPendiente,
                porTipo: byTipo,
                porCategoria,
            },
            sponsors: {
                esperado: sponsorsEsperado,
                cobrado: sponsorsCobrado,
            },
            alquileres: {
                facturado: alquileresFacturado,
                cobrado: alquileresCobrado,
            },
            eventos: {
                cobrado: eventosCobradoR,
                ordenes: eventosOrdenes,
            },
            porMetodo,
            porVendedor,
            totalCobrado,
            totalFacturado,
        },
        egresos: {
            nomina: { total: nominaTotal },
            gastos: {
                total: gastosTotal,
                pagado: gastosPagado,
                pendiente: gastosPendiente,
            },
            total: egresosTotal,
        },
        resultado,
    });
});

/**
 * Movimientos de caja de un día (cobros y pagos según fecha real).
 * @route GET /api/financial/caja/dia?fecha=YYYY-MM-DD
 */
const getCajaDia = asyncHandler(async (req, res) => {
    const {
        Payment,
        SponsorPayment,
        Rental,
        EventTicketOrder,
        PayrollEntry,
        Bill,
    } = req.models;

    const tz = normalizeClubTimezone(req.clubTimezone || DEFAULT_CLUB_TIMEZONE);
    const { year, month, day, ymd } = parseFechaYmd(req.query.fecha, tz);
    const { from, to } = dayRangeInTz(year, month, day, tz);

    const becaPlanIds = await getBecaPlanIds(req.models);
    const becaExclude = excludeBecaPaymentsFilter(becaPlanIds);

    const paymentMatch = {
        estado: 'pagado',
        ...paidOnDayMatch('fechaPago', from, to),
    };
    if (becaExclude) {
        paymentMatch.$and = [becaExclude];
    }

    const [cuotas, sponsors, rentals, eventos, nominas, gastos] = await Promise.all([
        Payment.find(paymentMatch)
            .populate('atleta', 'nombre apellido email')
            .populate('plan', 'nombre')
            .populate('cuotaSocial', 'nombre')
            .populate('registradoPor', 'nombre apellido')
            .lean(),
        SponsorPayment.find({
            estado: 'pagado',
            ...paidOnDayMatch('fechaPago', from, to),
        })
            .populate('sponsor', 'nombre')
            .populate('registradoPor', 'nombre apellido')
            .lean(),
        Rental.find({
            estadoReserva: { $ne: 'cancelada' },
            'historialPagos.fecha': { $gte: from, $lt: to },
        })
            .populate('espacio', 'nombre')
            .populate('historialPagos.registradoPor', 'nombre apellido')
            .lean(),
        EventTicketOrder.find({
            estado: { $in: ['pagada', 'gratis'] },
            updatedAt: { $gte: from, $lt: to },
        })
            .populate('evento', 'titulo')
            .populate('registradoPor', 'nombre apellido')
            .lean(),
        PayrollEntry.find({
            fechaPago: { $gte: from, $lt: to },
        })
            .populate('staff', 'nombre apellido email')
            .populate('registradoPor', 'nombre apellido')
            .lean(),
        Bill.find({
            estado: 'pagado',
            ...paidOnDayMatch('fechaPago', from, to),
        })
            .populate('registradoPor', 'nombre apellido')
            .lean(),
    ]);

    const movimientos = [];

    for (const p of cuotas) {
        const at = movementTime(p, 'fechaPago');
        const tipoCuota = p.tipo === 'social' ? 'Cuota social' : 'Cuota deportiva';
        const plan = p.tipo === 'social' ? p.cuotaSocial?.nombre : p.plan?.nombre;
        movimientos.push({
            id: `cuota:${p._id}`,
            at,
            hora: formatHour(at, tz),
            flujo: 'ingreso',
            origen: 'cuota',
            concepto: tipoCuota,
            detalle: [displayName(p.atleta), plan, `${p.mes}/${p.anio}`].filter(Boolean).join(' · '),
            monto: round2(p.montoFinal),
            metodo: normalizeMetodoKey(p.metodoPago, p.origenPago),
            persona: displayName(p.atleta),
            registradoPor: p.registradoPor ? displayName(p.registradoPor) : null,
        });
    }

    for (const s of sponsors) {
        const at = movementTime(s, 'fechaPago');
        movimientos.push({
            id: `sponsor:${s._id}`,
            at,
            hora: formatHour(at, tz),
            flujo: 'ingreso',
            origen: 'sponsor',
            concepto: 'Sponsor',
            detalle: s.sponsor?.nombre || 'Sponsor',
            monto: round2(s.monto),
            metodo: normalizeMetodoKey(s.metodoPago),
            persona: s.sponsor?.nombre || 'Sponsor',
            registradoPor: s.registradoPor ? displayName(s.registradoPor) : null,
        });
    }

    for (const r of rentals) {
        for (const pago of r.historialPagos || []) {
            const at = pago.fecha;
            if (!at || at < from || at >= to) continue;
            movimientos.push({
                id: `alquiler:${r._id}:${pago._id || at}`,
                at,
                hora: formatHour(at, tz),
                flujo: 'ingreso',
                origen: 'alquiler',
                concepto: 'Alquiler',
                detalle: [r.nombreCliente, r.espacio?.nombre, pago.concepto]
                    .filter(Boolean)
                    .join(' · '),
                monto: round2(pago.monto),
                metodo: normalizeMetodoKey('', pago.origenPago),
                persona: r.nombreCliente || 'Cliente',
                registradoPor: pago.registradoPor ? displayName(pago.registradoPor) : null,
            });
        }
    }

    for (const o of eventos) {
        const at = o.updatedAt || o.createdAt;
        if (!at || new Date(at) < from || new Date(at) >= to) continue;
        const comprador = [o.comprador?.nombre, o.comprador?.apellido].filter(Boolean).join(' ');
        movimientos.push({
            id: `evento:${o._id}`,
            at,
            hora: formatHour(at, tz),
            flujo: 'ingreso',
            origen: 'evento',
            concepto: 'Evento',
            detalle: [o.evento?.titulo, comprador].filter(Boolean).join(' · '),
            monto: round2(o.montoTotal),
            metodo: normalizeMetodoKey(o.medioPago, o.origenPago),
            persona: comprador || 'Comprador',
            registradoPor: o.registradoPor ? displayName(o.registradoPor) : null,
        });
    }

    for (const n of nominas) {
        const at = n.fechaPago || n.createdAt;
        movimientos.push({
            id: `nomina:${n._id}`,
            at,
            hora: formatHour(at, tz),
            flujo: 'egreso',
            origen: 'nomina',
            concepto: 'Nómina',
            detalle: displayName(n.staff),
            monto: round2(n.monto),
            metodo: normalizeMetodoKey(n.metodoPago),
            persona: displayName(n.staff),
            registradoPor: n.registradoPor ? displayName(n.registradoPor) : null,
        });
    }

    for (const g of gastos) {
        const at = movementTime(g, 'fechaPago');
        movimientos.push({
            id: `gasto:${g._id}`,
            at,
            hora: formatHour(at, tz),
            flujo: 'egreso',
            origen: 'gasto',
            concepto: 'Gasto',
            detalle: g.concepto || 'Gasto',
            monto: round2(g.monto),
            metodo: normalizeMetodoKey(g.metodoPago),
            persona: g.concepto || 'Gasto',
            registradoPor: g.registradoPor ? displayName(g.registradoPor) : null,
        });
    }

    movimientos.sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0));

    const ingresosTotal = round2(
        movimientos.filter((m) => m.flujo === 'ingreso').reduce((s, m) => s + (m.monto || 0), 0),
    );
    const egresosTotal = round2(
        movimientos.filter((m) => m.flujo === 'egreso').reduce((s, m) => s + (m.monto || 0), 0),
    );

    const porOrigen = {};
    for (const m of movimientos) {
        if (!porOrigen[m.origen]) porOrigen[m.origen] = { origen: m.origen, flujo: m.flujo, total: 0, cantidad: 0 };
        porOrigen[m.origen].total = round2(porOrigen[m.origen].total + (m.monto || 0));
        porOrigen[m.origen].cantidad += 1;
    }

    const porMetodoMap = {
        efectivo: 0,
        transferencia: 0,
        mercado_pago: 0,
        otro: 0,
    };
    for (const m of movimientos) {
        if (m.flujo !== 'ingreso') continue;
        const k = porMetodoMap[m.metodo] != null ? m.metodo : 'otro';
        porMetodoMap[k] = round2(porMetodoMap[k] + (m.monto || 0));
    }

    res.json({
        fecha: ymd,
        movimientos,
        ingresos: {
            total: ingresosTotal,
            porOrigen: Object.values(porOrigen).filter((r) => r.flujo === 'ingreso'),
            porMetodo: Object.entries(porMetodoMap).map(([metodo, total]) => ({ metodo, total })),
        },
        egresos: {
            total: egresosTotal,
            porOrigen: Object.values(porOrigen).filter((r) => r.flujo === 'egreso'),
        },
        resultado: round2(ingresosTotal - egresosTotal),
        cantidad: movimientos.length,
    });
});

export { getCaja, getCajaDia };
