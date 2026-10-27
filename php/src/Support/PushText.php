<?php
declare(strict_types=1);

namespace Ipcms\Support;

/**
 * Short ar/en system-notification text for a stored notification (kind + params),
 * mirroring frontend notification-text.ts and the notifications.* messages.
 */
final class PushText
{
    private const STOCK = [
        'en' => [
            'LOW_STOCK' => '{product} is running low: {quantity} {unit} left (reorder at {threshold})',
            'WAREHOUSE_LOW_STOCK' => '{product} is low in {warehouse}: {quantity} {unit} (reorder at {threshold})',
            'EXPIRING' => '{product} batch {batch} in {warehouse} expires on {date}',
            'EXPIRED' => '{product} batch {batch} in {warehouse} expired on {date} — do not use',
            'NEGATIVE_STOCK' => '{product} batch {batch} in {warehouse} shows a negative balance ({quantity} {unit})',
            'LEDGER_DRIFT' => '{product} batch {batch} in {warehouse}: balance {quantity} differs from the ledger ({threshold})',
        ],
        'ar' => [
            'LOW_STOCK' => '{product} قارب على النفاد: متبقٍ {quantity} {unit} (حد الطلب {threshold})',
            'WAREHOUSE_LOW_STOCK' => '{product} منخفض في {warehouse}: {quantity} {unit} (حد الطلب {threshold})',
            'EXPIRING' => 'التشغيلة {batch} من {product} في {warehouse} تنتهي في {date}',
            'EXPIRED' => 'التشغيلة {batch} من {product} في {warehouse} انتهت في {date} — لا تُستخدم',
            'NEGATIVE_STOCK' => 'التشغيلة {batch} من {product} في {warehouse} رصيدها سالب ({quantity} {unit})',
            'LEDGER_DRIFT' => 'التشغيلة {batch} من {product} في {warehouse}: الرصيد {quantity} يختلف عن السجل ({threshold})',
        ],
    ];
    private const UNITS = [
        'en' => ['LITRE' => 'L', 'MILLILITRE' => 'ml', 'KILOGRAM' => 'kg', 'GRAM' => 'g', 'PIECE' => 'pc', 'PACK' => 'pack'],
        'ar' => ['LITRE' => 'لتر', 'MILLILITRE' => 'مل', 'KILOGRAM' => 'كجم', 'GRAM' => 'جم', 'PIECE' => 'قطعة', 'PACK' => 'عبوة'],
    ];

    /**
     * @param array{kind:string,params?:mixed,href?:?string} $n
     * @return array{title:string,body:string,url:string,tag:string}
     */
    public static function payload(array $n, string $locale): array
    {
        $l = $locale === 'en' ? 'en' : 'ar';
        $p = is_array($n['params'] ?? null) ? $n['params'] : [];
        $body = '';
        $alertKind = (string)($p['alertKind'] ?? '');
        if (($n['kind'] ?? '') === 'STOCK_ALERT' && isset(self::STOCK[$l][$alertKind])) {
            $num = static fn ($v) => ($v !== null && $v !== '' && is_numeric($v)) ? rtrim(rtrim(number_format((float)$v, 3, '.', ''), '0'), '.') : '—';
            $unit = (string)($p['unit'] ?? '');
            $body = strtr(self::STOCK[$l][$alertKind], [
                '{product}' => (string)($l === 'ar' ? ($p['productNameAr'] ?? '') : ($p['productNameEn'] ?? '')),
                '{warehouse}' => ($p['warehouse'] ?? '') ?: '—',
                '{batch}' => ($p['batch'] ?? '') ?: '—',
                '{quantity}' => $num($p['quantity'] ?? null),
                '{threshold}' => $num($p['threshold'] ?? null),
                '{unit}' => self::UNITS[$l][$unit] ?? $unit,
                '{date}' => !empty($p['expiryDate']) ? substr((string)$p['expiryDate'], 0, 10) : '—',
            ]);
        }
        $href = (string)($n['href'] ?? '');
        return [
            'title' => $l === 'ar' ? 'الإشعارات' : 'Notifications',
            'body' => mb_substr($body, 0, 400),
            'url' => '/' . $l . ($href !== '' && $href[0] === '/' ? $href : '/'),
            'tag' => 'ipcms-' . ($n['kind'] ?? 'notification') . (isset($n['stockAlertId']) ? '-' . $n['stockAlertId'] : ''),
        ];
    }
}
