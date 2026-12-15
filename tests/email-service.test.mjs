import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEmailBodies, isHtmlContent } from '../backend/emailService.js';

test('emailService detects HTML template and produces html + clean plain-text fallback', () => {
    const htmlTemplate = `
        <!DOCTYPE html>
        <html>
        <head><style>.btn { color: #fff; }</style></head>
        <body>
            <h2>Tagihan Internet</h2>
            <p>Halo <strong>Budi</strong>,<br />Tagihan Anda sebesar Rp 150.000.</p>
            <a href="https://billing.example.com/#pay/INV-1">Bayar Sekarang</a>
        </body>
        </html>
    `;

    assert.equal(isHtmlContent(htmlTemplate), true);
    const { html, text } = buildEmailBodies(htmlTemplate);
    assert.equal(html, htmlTemplate);
    assert.ok(text.includes('Tagihan Internet'));
    assert.ok(text.includes('Halo Budi,'));
    assert.ok(text.includes('Tagihan Anda sebesar Rp 150.000.'));
    assert.equal(text.includes('<h2>'), false);
    assert.equal(text.includes('.btn'), false);
});

test('emailService keeps plain text intact and wraps safe clickable HTML version', () => {
    const plainTemplate = 'Halo Budi,\n\nLink pembayaran: https://billing.example.com/#pay/INV-1\nTerima kasih.';

    assert.equal(isHtmlContent(plainTemplate), false);
    const { html, text } = buildEmailBodies(plainTemplate);
    assert.equal(text, plainTemplate);
    assert.ok(html.includes('<br />'));
    assert.ok(html.includes('<a href="https://billing.example.com/#pay/INV-1"'));
});
