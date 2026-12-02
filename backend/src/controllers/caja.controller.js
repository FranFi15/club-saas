import asyncHandler from 'express-async-handler';
import { getBecaPlanIds, excludeBecaPaymentsFilter } from '../services/becaPlan.service.js';
import { ensureSponsorPaymentsForMonth } from './sponsor.controller.js';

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

export { getCaja };
