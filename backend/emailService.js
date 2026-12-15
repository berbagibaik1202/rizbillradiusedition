import nodemailer from 'nodemailer';
import {
    replacePlaceholders,
    formatRupiah,
    formatBillingPeriod,
    formatDateDisplay,
} from './utils.js';
import { generateInvoicePdfBuffer } from './invoicePdfService.js';

const normalize = (value) => String(value || '').trim();

const HTML_TAG_PATTERN = /<\s*(?:!doctype|html|head|body|table|thead|tbody|tfoot|tr|td|th|div|p|br|hr|a|span|strong|b|em|i|u|h[1-6]|ul|ol|li|img|style|section|header|footer|center|main|article)\b[^>]*>/i;

const escapeHtml = (value) =>
    String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

export const isHtmlContent = (value) => HTML_TAG_PATTERN.test(String(value || ''));

export const htmlToPlainText = (html) => {
    const raw = String(html || '');
    return raw
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(?:p|div|tr|li|h[1-6]|section|header|footer|table|blockquote)>/gi, '\n')
        .replace(/<li\b[^>]*>/gi, '- ')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
};

export const plainTextToHtml = (plainText) => {
    const escaped = escapeHtml(String(plainText || ''));
    const withLinks = escaped.replace(
        /(https?:\/\/[^\s<]+)/gi,
        '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>'
    );
    const withBreaks = withLinks.replace(/\r?\n/g, '<br />');
    return `<div style="font-family: Arial, Helvetica, sans-serif; font-size: 14px; line-height: 1.6; color: #1f2937;">${withBreaks}</div>`;
};

export const buildEmailBodies = (renderedBody) => {
    const raw = String(renderedBody || '');
    if (isHtmlContent(raw)) {
        return {
            html: raw,
            text: htmlToPlainText(raw),
        };
    }
    return {
        text: raw,
        html: plainTextToHtml(raw),
    };
};

const isEmailEnabled = (settings) => Boolean(settings?.email?.enabled);

const resolveSmtpHost = (settings) => normalize(settings?.email?.smtpHost);

const isEmailConfigured = (settings) => {
    const host = resolveSmtpHost(settings);
    const fromEmail = normalize(settings?.email?.fromEmail);
    const port = Number(settings?.email?.smtpPort);
    return Boolean(host && fromEmail && Number.isFinite(port) && port > 0);
};

const buildFromValue = (settings) => {
    const fromName = normalize(settings?.email?.fromName);
    const fromEmail = normalize(settings?.email?.fromEmail);
    if (!fromName) return fromEmail;
    return `"${fromName.replace(/"/g, '\\"')}" <${fromEmail}>`;
};

const buildTransport = (settings) => {
    const host = resolveSmtpHost(settings);
    const port = Number(settings?.email?.smtpPort || 587);
    const secure = Boolean(settings?.email?.smtpSecure);
    const user = normalize(settings?.email?.smtpUser);
    const pass = normalize(settings?.email?.smtpPass);

    const transportConfig = {
        host,
        port,
        secure,
    };

    if (user) {
        transportConfig.auth = { user, pass };
    }

    return nodemailer.createTransport(transportConfig);
};

export const sendInvoiceEmailNotification = async ({
    settings,
    customer,
    invoice,
    packageName = '',
    type = 'due',
    paymentMethod = '',
}) => {
    if (!isEmailEnabled(settings)) {
        return { success: false, skipped: true, reason: 'Email notifications disabled.' };
    }
    if (!isEmailConfigured(settings)) {
        return { success: false, skipped: true, reason: 'Email settings are incomplete.' };
    }

    const targetEmail = normalize(customer?.email);
    if (!targetEmail) {
        return { success: false, skipped: true, reason: 'Customer email is empty.' };
    }

    const billingPeriod = formatBillingPeriod(invoice?.billingPeriodStart, invoice?.billingPeriodEnd);
    const placeholders = {
        customerName: customer?.name || '',
        customerId: customer?.id || '',
        invoiceId: invoice?.id || '',
        amount: formatRupiah(Number(invoice?.amount || 0)),
        dueDate: formatDateDisplay(invoice?.dueDate),
        issueDate: formatDateDisplay(invoice?.issueDate),
        billingPeriod,
        packageName: packageName || 'N/A',
        paymentMethod: paymentMethod || 'Manual',
        status: type === 'paid' ? 'PAID' : 'DUE',
        paymentLink: settings?.app?.baseUrl ? `${settings.app.baseUrl.replace(/\/$/, '')}/#pay/${invoice?.id || ''}` : '',
    };

    const createdSubjectDefault = 'Invoice baru #{{invoiceId}} - {{customerName}}';
    const createdBodyDefault = 'Halo {{customerName}},\n\nInvoice #{{invoiceId}} sebesar {{amount}} untuk paket {{packageName}} (periode {{billingPeriod}}) telah diterbitkan pada {{issueDate}} dan jatuh tempo pada {{dueDate}}.\n\nLink pembayaran: {{paymentLink}}\n\nTerima kasih.';
    const dueSubjectDefault = 'Pengingat jatuh tempo invoice #{{invoiceId}} - {{customerName}}';
    const dueBodyDefault = 'Halo {{customerName}},\n\nInvoice #{{invoiceId}} sebesar {{amount}} untuk paket {{packageName}} (periode {{billingPeriod}}) jatuh tempo pada {{dueDate}}.\n\nLink pembayaran: {{paymentLink}}\n\nTerima kasih.';
    const paidSubjectDefault = 'Pembayaran berhasil invoice #{{invoiceId}} - {{customerName}}';
    const paidBodyDefault = 'Halo {{customerName}},\n\nPembayaran untuk invoice #{{invoiceId}} sebesar {{amount}} telah kami terima melalui {{paymentMethod}}.\n\nTerima kasih.';

    const subjectTemplate = type === 'paid'
        ? (settings?.email?.paidSubject || paidSubjectDefault)
        : type === 'created'
            ? (settings?.email?.createdSubject || createdSubjectDefault)
            : (settings?.email?.dueSubject || dueSubjectDefault);
    const bodyTemplate = type === 'paid'
        ? (settings?.email?.paidBody || paidBodyDefault)
        : type === 'created'
            ? (settings?.email?.createdBody || createdBodyDefault)
            : (settings?.email?.dueBody || dueBodyDefault);

    const subject = replacePlaceholders(subjectTemplate, placeholders);
    const renderedBody = replacePlaceholders(bodyTemplate, placeholders);
    const { text, html } = buildEmailBodies(renderedBody);
    const pdfBuffer = await generateInvoicePdfBuffer({
        settings,
        customer,
        invoice,
        packageName,
        notificationType: type,
        paymentMethod,
    });

    const transporter = buildTransport(settings);
    const attachmentPrefix = type === 'paid' ? 'faktur' : 'invoice';
    await transporter.sendMail({
        from: buildFromValue(settings),
        to: targetEmail,
        subject,
        text,
        html,
        attachments: [{
            filename: `${attachmentPrefix}-${invoice?.id || Date.now()}.pdf`,
            content: pdfBuffer,
            contentType: 'application/pdf',
        }],
    });

    return { success: true };
};

export const sendTestEmail = async ({ settings, to }) => {
    if (!isEmailConfigured(settings)) {
        throw new Error('Email settings are incomplete.');
    }
    const targetEmail = normalize(to);
    if (!targetEmail) {
        throw new Error('Target email is required.');
    }

    const transporter = buildTransport(settings);
    const testText = 'Jika Anda menerima email ini, konfigurasi SMTP pada ISP Billing sudah berhasil.';
    await transporter.sendMail({
        from: buildFromValue(settings),
        to: targetEmail,
        subject: 'Test koneksi Email ISP Billing',
        text: testText,
        html: plainTextToHtml(testText),
    });
};
