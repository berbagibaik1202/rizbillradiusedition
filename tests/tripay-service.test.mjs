import test from 'node:test';
import assert from 'node:assert/strict';
import tripayService from '../backend/tripayService.js';

test('tripayService.formatTransactionDetails normalizes QRIS payload for in-app payment view', () => {
    const raw = {
        reference: 'T123456789',
        merchant_ref: 'INV-2026-001',
        payment_selection_type: 'static',
        payment_method: 'QRIS',
        payment_name: 'QRIS (Customizable)',
        customer_name: 'Budi Santoso',
        amount: 150750,
        fee_merchant: 0,
        fee_customer: 750,
        total_fee: 750,
        amount_received: 150000,
        pay_code: null,
        pay_url: null,
        checkout_url: 'https://tripay.co.id/checkout/T123456789',
        status: 'unpaid',
        expired_time: 1800000000,
        qr_string: '000201010212...',
        qr_url: 'https://tripay.co.id/qr/T123456789',
        instructions: [
            {
                title: 'Pembayaran via QRIS',
                steps: ['Buka aplikasi e-wallet', 'Scan kode QR'],
            },
        ],
    };

    const result = tripayService.formatTransactionDetails(raw);
    assert.equal(result.reference, 'T123456789');
    assert.equal(result.merchantRef, 'INV-2026-001');
    assert.equal(result.paymentMethod, 'QRIS');
    assert.equal(result.paymentName, 'QRIS (Customizable)');
    assert.equal(result.amount, 150750);
    assert.equal(result.feeCustomer, 750);
    assert.equal(result.status, 'UNPAID');
    assert.equal(result.qrUrl, 'https://tripay.co.id/qr/T123456789');
    assert.equal(result.payCode, null);
    assert.equal(result.instructions.length, 1);
});

test('tripayService.formatTransactionDetails normalizes Virtual Account payload and handles null input', () => {
    assert.equal(tripayService.formatTransactionDetails(null), null);

    const rawVa = {
        reference: 'T987654321',
        merchant_ref: 'TOPUP-1700000000',
        payment_method: 'BRIVA',
        payment_name: 'BRI Virtual Account',
        amount: 54250,
        fee_customer: 4250,
        pay_code: '128080123456789',
        status: 'PAID',
        expired_time: 1800003600,
        instructions: [{ title: 'BRImo', steps: ['Pilih BRIVA', 'Masukkan <b>128080123456789</b>'] }],
    };

    const result = tripayService.formatTransactionDetails(rawVa);
    assert.equal(result.payCode, '128080123456789');
    assert.equal(result.status, 'PAID');
    assert.equal(result.qrUrl, null);
    assert.equal(result.instructions[0].title, 'BRImo');
});
