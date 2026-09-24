import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import nodemailer, { type Transporter } from 'nodemailer';

export interface OtpMail {
  to: string;
  code: string;
  purpose: 'password-reset';
  locale?: 'en' | 'ar';
  ttlMinutes: number;
}

/** One kind of stock alert in the daily digest, already worded. */
export interface StockDigestGroup {
  titleAr: string;
  titleEn: string;
  lines: string[];
}

export interface StockDigestMail {
  to: string;
  fullName: string;
  groups: StockDigestGroup[];
  appUrl?: string;
}

const escapeHtml = (v: string) =>
  v.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ] ?? c,
  );

/**
 * SMTP delivery via Nodemailer.
 *
 * Configured entirely from env, so the same code runs against Mailpit
 * locally, and against SES / SendGrid / Gmail / any SMTP relay in production
 * by changing MAIL_HOST alone.
 *
 * When SMTP is not configured the service does not pretend to send: it
 * reports itself unconfigured, and the caller decides. It never silently
 * swallows a delivery failure, because "the code was sent" is exactly the
 * thing a user acts on.
 */
@Injectable()
export class MailService implements OnModuleInit {
  private readonly logger = new Logger(MailService.name);
  private transporter?: Transporter;

  get isConfigured() {
    return !!this.transporter;
  }

  async onModuleInit() {
    const host = process.env.MAIL_HOST;
    if (!host) {
      this.logger.warn(
        'MAIL_HOST is not set — OTP emails cannot be sent. Set MAIL_HOST/MAIL_PORT ' +
          '(and MAIL_USER/MAIL_PASSWORD if the relay needs auth).',
      );
      return;
    }

    const port = Number(process.env.MAIL_PORT ?? 587);
    this.transporter = nodemailer.createTransport({
      host,
      port,
      // Implicit TLS on 465; STARTTLS is negotiated on the others.
      secure: process.env.MAIL_SECURE === 'true' || port === 465,
      auth: process.env.MAIL_USER
        ? { user: process.env.MAIL_USER, pass: process.env.MAIL_PASSWORD }
        : undefined,
    });

    try {
      await this.transporter.verify();
      this.logger.log(`SMTP ready at ${host}:${port}`);
    } catch (err) {
      // Kept configured deliberately: a relay can be briefly unreachable at
      // boot and fine later. Failures surface per-send instead.
      this.logger.error(
        `SMTP verify failed for ${host}:${port} — ${(err as Error).message}`,
      );
    }
  }

  async sendOtp(mail: OtpMail): Promise<void> {
    if (!this.transporter) {
      throw new Error('SMTP is not configured');
    }
    const isAr = mail.locale === 'ar';
    const subject = isAr
      ? 'رمز إعادة تعيين كلمة المرور'
      : 'Your password reset code';

    await this.transporter.sendMail({
      from: process.env.MAIL_FROM ?? 'Pest Control Ops <no-reply@ipcms.local>',
      to: mail.to,
      subject,
      text: this.text(mail, isAr),
      html: this.html(mail, isAr),
    });
  }

  private text(mail: OtpMail, isAr: boolean) {
    return isAr
      ? `رمز إعادة تعيين كلمة المرور هو: ${mail.code}\n\nصالح لمدة ${mail.ttlMinutes} دقيقة. إذا لم تطلب ذلك، تجاهل هذه الرسالة.`
      : `Your password reset code is: ${mail.code}\n\nIt expires in ${mail.ttlMinutes} minutes. If you did not request it, ignore this email.`;
  }

  private html(mail: OtpMail, isAr: boolean) {
    const dir = isAr ? 'rtl' : 'ltr';
    const heading = isAr
      ? 'رمز إعادة تعيين كلمة المرور'
      : 'Password reset code';
    const expiry = isAr
      ? `الرمز صالح لمدة ${mail.ttlMinutes} دقيقة.`
      : `This code expires in ${mail.ttlMinutes} minutes.`;
    const ignore = isAr
      ? 'إذا لم تطلب إعادة تعيين كلمة المرور، تجاهل هذه الرسالة.'
      : 'If you did not request a password reset, you can ignore this email.';

    // Inline styles and a table-free layout: mail clients strip <style>, and
    // the amber here is the accessible #B45309, not the display amber, since
    // it sits as text on white.
    return `<!doctype html>
<html dir="${dir}">
  <body style="margin:0;padding:24px;background:#f7f6f3;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;color:#1c1917">
    <div style="max-width:480px;margin:0 auto;background:#fff;border:1px solid #e2dfda;border-radius:8px;padding:24px">
      <h1 style="margin:0 0 8px;font-size:18px">${heading}</h1>
      <p style="margin:0 0 20px;color:#6b6560;font-size:14px">${expiry}</p>
      <p style="margin:0 0 20px;font-size:32px;font-weight:700;letter-spacing:6px;color:#b45309">${mail.code}</p>
      <p style="margin:0;color:#6b6560;font-size:13px">${ignore}</p>
    </div>
  </body>
</html>`;
  }

  /**
   * The daily stock digest (§11): what is running low, expiring or wrong in
   * stock, grouped by kind. Users carry no locale, so it is bilingual, the
   * Arabic section first.
   */
  async sendStockDigest(mail: StockDigestMail): Promise<void> {
    if (!this.transporter) throw new Error('SMTP is not configured');
    const count = mail.groups.reduce((n, g) => n + g.lines.length, 0);
    const link = mail.appUrl
      ? `${mail.appUrl.replace(/\/$/, '')}/ar/stock-alerts`
      : null;
    const text = [
      `ملخص تنبيهات المخزون — ${count} تنبيه`,
      ...mail.groups.flatMap((g) => [
        ``,
        g.titleAr,
        ...g.lines.map((l) => `- ${l}`),
      ]),
      ``,
      `Stock alert digest — ${count} alert(s)`,
      ...mail.groups.flatMap((g) => [
        ``,
        g.titleEn,
        ...g.lines.map((l) => `- ${l}`),
      ]),
      ...(link ? [``, link] : []),
    ].join('\n');
    const section = (
      dir: 'rtl' | 'ltr',
      title: string,
      pick: (g: StockDigestGroup) => string,
    ) =>
      `<div dir="${dir}" style="margin:0 0 20px">
        <h1 style="margin:0 0 12px;font-size:18px">${escapeHtml(title)}</h1>
        ${mail.groups
          .map(
            (
              g,
            ) => `<h2 style="margin:12px 0 4px;font-size:14px;color:#b45309">${escapeHtml(pick(g))} (${g.lines.length})</h2>
        <ul style="margin:0;padding-inline-start:20px;font-size:13px;color:#1c1917">${g.lines
          .map(
            (l) => `<li style="margin:2px 0" dir="auto">${escapeHtml(l)}</li>`,
          )
          .join('')}</ul>`,
          )
          .join('')}
      </div>`;
    const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f7f6f3;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;color:#1c1917">
    <div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e2dfda;border-radius:8px;padding:24px">
      ${section('rtl', `ملخص تنبيهات المخزون — ${count}`, (g) => g.titleAr)}
      <hr style="border:0;border-top:1px solid #e2dfda;margin:20px 0" />
      ${section('ltr', `Stock alert digest — ${count}`, (g) => g.titleEn)}
      ${link ? `<p style="margin:16px 0 0;font-size:13px"><a href="${escapeHtml(link)}" style="color:#b45309">${escapeHtml(link)}</a></p>` : ''}
    </div>
  </body>
</html>`;
    await this.transporter.sendMail({
      from: process.env.MAIL_FROM ?? 'Pest Control Ops <no-reply@ipcms.local>',
      to: mail.to,
      subject: `تنبيهات المخزون / Stock alerts (${count})`,
      text,
      html,
    });
  }
}
