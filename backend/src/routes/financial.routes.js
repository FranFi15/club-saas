import express from 'express';
import {
    createPlan,
    getPlans,
    updatePlan,
    deletePlan,
    reactivatePlan,
    generarCuotasMes,
    advanceAthletePayments,
    backfillAthletePayments,
    getAdvancePaymentsInfo,
    getSocialFee,
    updateSocialFee,
    generarCuotaSocialMes,
    listSocialFees,
    createSocialFee,
    updateSocialFeeById,
    deleteSocialFeeById,
    assignSocialFee,
    getAllPayments,
    getPaymentStats,
    registerManualPayment,
    registerBulkManualPayment,
    getTutorFamilyPayments,
    getAtletaPayments,
    getPaymentReceipt,
    getBulkPaymentReceipt,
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
    submitTransferProof,
    submitBulkTransferProof,
    getPendingTransferReviews,
    approveTransferReviewBatch,
    rejectTransferReviewBatch,
    approveTransferPayment,
    rejectTransferPayment,
} from '../controllers/financial.controller.js';
import {
    listPayrollStaff,
    listPayrollEntries,
    createPayrollEntry,
    updatePayrollEntry,
    deletePayrollEntry,
    listBills,
    createBill,
    updateBill,
    payBill,
    deleteBill,
} from '../controllers/payrollBills.controller.js';
import {
    listSponsors,
    createSponsor,
    updateSponsor,
    deleteSponsor,
    paySponsorMonth,
    unpaySponsorMonth,
    getMySponsorBenefits,
} from '../controllers/sponsor.controller.js';
import { getCaja, getCajaDia } from '../controllers/caja.controller.js';
import { protect, authorize, authorizeAnyRole } from '../middlewares/auth.middleware.js';

const router = express.Router();

// Planes de pago
router.get('/plans', protect, authorize('admin_club', 'dirigente', 'administrativo'), getPlans);
router.post('/plans', protect, authorize('admin_club'), createPlan);
router.put('/plans/:id', protect, authorize('admin_club'), updatePlan); // Para actualizar precios
router.delete('/plans/:id', protect, authorize('admin_club'), deletePlan); // Eliminar (si no hay historial)
router.patch('/plans/:id/reactivate', protect, authorize('admin_club'), reactivatePlan);

// Cuotas sociales (múltiples tipos + asignación)
router.get('/social-fees', protect, authorize('admin_club', 'dirigente', 'administrativo'), listSocialFees);
router.post('/social-fees/generate', protect, authorize('admin_club', 'administrativo'), generarCuotaSocialMes);
router.post('/social-fees', protect, authorize('admin_club'), createSocialFee);
router.patch('/social-fees/:id', protect, authorize('admin_club'), updateSocialFeeById);
router.delete('/social-fees/:id', protect, authorize('admin_club'), deleteSocialFeeById);
router.post('/social-fees/:id/assign', protect, authorize('admin_club', 'administrativo'), assignSocialFee);

// Legacy single-config endpoints (compat)
router.get('/social-fee', protect, authorize('admin_club', 'dirigente', 'administrativo'), getSocialFee);
router.patch('/social-fee', protect, authorize('admin_club'), updateSocialFee);
router.post('/social-fee/generate', protect, authorize('admin_club', 'administrativo'), generarCuotaSocialMes);

// Movimientos de dinero
router.get('/payments', protect, authorize('admin_club', 'dirigente', 'administrativo'), getAllPayments);
router.get('/payments/stats', protect, authorize('admin_club', 'dirigente', 'administrativo'), getPaymentStats);
router.post('/payments/generate', protect, authorize('admin_club', 'administrativo'), generarCuotasMes);
router.post('/payments/advance', protect, authorize('admin_club', 'administrativo'), advanceAthletePayments);
router.post('/payments/backfill', protect, authorize('admin_club', 'administrativo'), backfillAthletePayments);
router.get('/payments/advance-info/:atletaId', protect, authorize('admin_club', 'dirigente', 'administrativo'), getAdvancePaymentsInfo);
router.post('/payments/check-overdue', protect, authorize('admin_club', 'administrativo'), checkOverdue);
router.get('/payments/pending-review', protect, authorize('admin_club', 'dirigente', 'administrativo'), getPendingTransferReviews);
router.patch('/payments/transfer-review/approve', protect, authorize('admin_club', 'administrativo'), approveTransferReviewBatch);
router.patch('/payments/transfer-review/reject', protect, authorize('admin_club', 'administrativo'), rejectTransferReviewBatch);
router.post(
    '/payments/submit-transfer-bulk',
    protect,
    authorizeAnyRole('atleta', 'tutor', 'socio'),
    submitBulkTransferProof,
);
router.patch('/payments/pay-bulk', protect, authorize('admin_club', 'administrativo'), registerBulkManualPayment);
router.post(
    '/payments/recibo-bulk',
    protect,
    authorize('admin_club', 'dirigente', 'administrativo'),
    getBulkPaymentReceipt,
);
router.post(
    '/payments/:id/submit-transfer',
    protect,
    authorizeAnyRole('atleta', 'tutor', 'socio'),
    submitTransferProof,
);
router.patch('/payments/:id/approve-transfer', protect, authorize('admin_club', 'administrativo'), approveTransferPayment);
router.patch('/payments/:id/reject-transfer', protect, authorize('admin_club', 'administrativo'), rejectTransferPayment);
router.patch('/payments/:id/pay', protect, authorize('admin_club', 'administrativo'), registerManualPayment);
router.patch('/payments/:id/adjust', protect, authorize('admin_club', 'administrativo'), adjustPayment);
router.delete('/payments/:id', protect, authorize('admin_club', 'administrativo'), deletePayment);
router.get('/payments/tutor-family', protect, authorizeAnyRole('tutor'), getTutorFamilyPayments);
router.get('/payments/atleta/:atletaId', protect, getAtletaPayments);
router.get('/payments/:id/recibo', protect, getPaymentReceipt);

// Hermanos y descuentos
router.get('/family-discount/global', protect, authorize('admin_club', 'dirigente', 'administrativo'), getGlobalFamilyDiscount);
router.patch('/family-discount/global', protect, authorize('admin_club'), updateGlobalFamilyDiscount);
router.get('/transfer-bank', protect, authorize('admin_club', 'dirigente', 'administrativo'), getTransferBankSettings);
router.patch('/transfer-bank', protect, authorize('admin_club'), updateTransferBankSettings);
router.get(
    '/auto-payment-generation',
    protect,
    authorize('admin_club', 'dirigente', 'administrativo'),
    getAutoPaymentGeneration,
);
router.patch(
    '/auto-payment-generation',
    protect,
    authorize('admin_club', 'administrativo'),
    updateAutoPaymentGeneration,
);
router.get('/siblings', protect, authorize('admin_club', 'dirigente', 'administrativo'), getSiblings);
router.patch('/siblings/discount', protect, authorize('admin_club'), applySiblingDiscount);
router.post('/siblings/sync-discounts', protect, authorize('admin_club'), syncSiblingDiscounts);

// Dashboard de morosidad
router.get('/stats/morosidad', protect, authorize('admin_club', 'dirigente', 'administrativo'), getMorosidad);

// Caja del período (ingresos + egresos consolidados)
router.get('/caja/dia', protect, authorize('admin_club', 'dirigente'), getCajaDia);
router.get('/caja', protect, authorize('admin_club', 'dirigente'), getCaja);

// Notificaciones / Recordatorios
router.post('/notifications/send-reminders', protect, authorize('admin_club', 'administrativo'), sendReminders);

// Nómina
router.get('/payroll/staff', protect, authorize('admin_club', 'dirigente'), listPayrollStaff);
router.get('/payroll', protect, authorize('admin_club', 'dirigente'), listPayrollEntries);
router.post('/payroll', protect, authorize('admin_club'), createPayrollEntry);
router.patch('/payroll/:id', protect, authorize('admin_club'), updatePayrollEntry);
router.delete('/payroll/:id', protect, authorize('admin_club'), deletePayrollEntry);

// Gastos / facturas
router.get('/bills', protect, authorize('admin_club', 'dirigente'), listBills);
router.post('/bills', protect, authorize('admin_club'), createBill);
router.patch('/bills/:id/pay', protect, authorize('admin_club'), payBill);
router.patch('/bills/:id', protect, authorize('admin_club'), updateBill);
router.delete('/bills/:id', protect, authorize('admin_club'), deleteBill);

// Sponsors
router.get(
    '/sponsors/my-benefits',
    protect,
    authorizeAnyRole('atleta', 'tutor', 'socio'),
    getMySponsorBenefits,
);
router.get('/sponsors', protect, authorize('admin_club', 'dirigente', 'administrativo'), listSponsors);
router.post('/sponsors', protect, authorize('admin_club'), createSponsor);
router.patch('/sponsors/:id/pay-month', protect, authorize('admin_club', 'administrativo'), paySponsorMonth);
router.patch('/sponsors/:id/unpay-month', protect, authorize('admin_club'), unpaySponsorMonth);
router.patch('/sponsors/:id', protect, authorize('admin_club'), updateSponsor);
router.delete('/sponsors/:id', protect, authorize('admin_club'), deleteSponsor);

export default router;