import express from 'express';
import { protect, authorize, authorizeAnyRole } from '../middlewares/auth.middleware.js';
import {
    getMyClubEntryQr,
    scanClubEntryQr,
    confirmClubEntryScan,
    registerVisitorEntry,
    getTodayClubEntries,
    MEMBER_QR_ROLES,
    SCANNER_ROLES,
} from '../controllers/clubEntry.controller.js';

const router = express.Router();

// Multirrol: el QR de ingreso funciona desde cualquier shell si el usuario tiene rol de miembro.
router.get('/my-qr', protect, authorizeAnyRole(...MEMBER_QR_ROLES), getMyClubEntryQr);
router.post('/scan', protect, authorize(...SCANNER_ROLES), scanClubEntryQr);
router.post('/scan/confirm', protect, authorize(...SCANNER_ROLES), confirmClubEntryScan);
router.post('/visitor', protect, authorize(...SCANNER_ROLES), registerVisitorEntry);
router.get('/today', protect, authorize(...SCANNER_ROLES), getTodayClubEntries);

export default router;
