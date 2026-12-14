
import express from 'express';
import pool from '../db.js';
import { getSettings } from '../utils.js';
import tripayService from '../tripayService.js';

const router = express.Router();

// Middleware to ensure the user is a reseller
router.use((req, res, next) => {
    if (req.user.role !== 'reseller') {
        return res.status(403).json({ message: 'Forbidden: Access denied.' });
    }
    next();
});

router.get('/me', async (req, res) => {
    try {
        const [[user]] = await pool.query("SELECT id, username, balance FROM users WHERE id = ? AND role = 'reseller'", [req.user.id]);
        if (!user) return res.status(404).json({ message: 'Reseller tidak ditemukan.' });
        res.json(user);
    } catch { res.status(500).json({ message: 'Gagal memuat saldo reseller.' }); }
});

// POST /api/reseller/request-topup
router.post('/request-topup', async (req, res) => {
    const resellerId = req.user.id;
    const { amount, method } = req.body;

    if (!amount || isNaN(amount) || amount <= 0) {
        return res.status(400).json({ message: 'Invalid top-up amount.' });
    }
    if (!method) {
        return res.status(400).json({ message: 'Payment method is required.' });
    }

    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();

        // Use a different prefix for reseller top-ups to distinguish them in the callback
        const topupId = `RTOPUP-${Date.now()}`;
        
        // We reuse the topup_requests table.
        // FIX: Store reseller ID in user_id, leave customer_id NULL.
        const newTopupRequest = {
            id: topupId,
            customer_id: null,
            user_id: resellerId,
            amount: amount,
            status: 'pending',
        };
        await connection.query('INSERT INTO topup_requests SET ?', newTopupRequest);
        
        const [[reseller]] = await connection.query('SELECT * FROM users WHERE id = ?', [resellerId]);
        if (!reseller) throw new Error('Reseller account not found.');

        const settings = await getSettings();
        const returnUrl = `${settings.app.baseUrl.replace(/\/$/, '')}/#admin`; // Return to reseller dashboard

        // Create a dummy invoice object for Tripay service
        const dummyInvoice = { id: topupId, amount: amount };

        // Create a dummy customer object for Tripay service from reseller data
        const dummyCustomer = { 
            name: reseller.username, 
            email: `reseller-${reseller.id}@yourdomain.com`, // Create a dummy email
            phone: reseller.phone 
        };

        const tripayResponse = await tripayService.createTransaction(dummyInvoice, dummyCustomer, returnUrl, method);

        await connection.query('UPDATE topup_requests SET tripay_reference = ? WHERE id = ?', [tripayResponse.reference, topupId]);
        
        await connection.commit();
        
        res.json({
            topupId,
            paymentUrl: tripayResponse.checkout_url,
            paymentDetails: tripayService.formatTransactionDetails(tripayResponse),
        });

    } catch (error) {
        if (connection) await connection.rollback();
        console.error("Error requesting reseller top-up:", error);
        res.status(500).json({ message: error.message || 'Failed to request top-up.' });
    } finally {
        if (connection) connection.release();
    }
});

router.get('/topup/:topupId/status', async (req, res) => {
    const resellerId = req.user.id;
    const { topupId } = req.params;
    try {
        const [[topup]] = await pool.query(
            'SELECT id, status, amount, tripay_reference FROM topup_requests WHERE id = ? AND user_id = ?',
            [topupId, resellerId]
        );
        if (!topup) {
            return res.status(404).json({ message: 'Permintaan top-up tidak ditemukan.' });
        }

        if (topup.status === 'paid') {
            return res.json({ topupStatus: 'paid', paymentDetails: null });
        }

        if (!topup.tripay_reference) {
            return res.json({ topupStatus: topup.status, paymentDetails: null });
        }

        try {
            const tripayDetail = await tripayService.getTransactionDetail(topup.tripay_reference);
            return res.json({
                topupStatus: topup.status,
                paymentDetails: tripayService.formatTransactionDetails(tripayDetail),
            });
        } catch (tripayErr) {
            console.warn(`[Reseller TopUp Status] Could not fetch Tripay detail for ${topup.tripay_reference}:`, tripayErr.message);
            return res.json({ topupStatus: topup.status, paymentDetails: null });
        }
    } catch (error) {
        console.error('Error checking reseller top-up status:', error);
        res.status(500).json({ message: error.message || 'Gagal memeriksa status top-up.' });
    }
});

export default router;
