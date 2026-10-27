<?php
declare(strict_types=1);

namespace Ipcms\Support;

use Ipcms\Orm\Orm;

/** The lead pipeline's rules (port of backend/src/marketing/lead-rules.ts). */
final class LeadRules
{
    /** Manual moves the status endpoint allows. */
    public const TRANSITIONS = [
        'NEW' => ['CONTACTED', 'QUALIFIED', 'LOST'],
        'CONTACTED' => ['QUALIFIED', 'LOST'],
        'QUALIFIED' => ['CONTACTED', 'LOST'],
        'QUOTED' => ['QUALIFIED', 'WON', 'LOST'],
        'WON' => [],
        'LOST' => ['NEW', 'CONTACTED'],
    ];
    public const OPEN_STATUSES = ['NEW', 'CONTACTED', 'QUALIFIED', 'QUOTED'];
    public const CONTACT_KINDS = ['CALL', 'WHATSAPP', 'EMAIL', 'MEETING', 'SITE_VISIT'];

    /** The last 10 digits of a phone number (Arabic-Indic and Persian digits folded to ASCII). */
    public static function normalizePhone(?string $phone): string
    {
        $s = (string)$phone;
        $s = preg_replace_callback('/[\x{0660}-\x{0669}]/u', fn ($m) => (string)(mb_ord($m[0]) - 0x0660), $s);
        $s = preg_replace_callback('/[\x{06F0}-\x{06F9}]/u', fn ($m) => (string)(mb_ord($m[0]) - 0x06F0), $s);
        $digits = preg_replace('/\D/', '', $s);
        return substr($digits, -10);
    }

    private const ORDER = ['CONTACTED', 'QUALIFIED', 'QUOTED', 'WON'];
    private const STAMP = ['CONTACTED' => 'contactedAt', 'QUALIFIED' => 'qualifiedAt', 'QUOTED' => 'quotedAt', 'WON' => 'wonAt', 'LOST' => 'lostAt'];

    /** Stage timestamps to write when a lead reaches $to; skipped stages are back-filled, set stamps never move. */
    public static function stageStamps(array $lead, string $to, ?\DateTimeImmutable $now = null): array
    {
        $now ??= Orm::now();
        if ($to === 'LOST') return ['lostAt' => $now];
        $out = [];
        $upto = array_search($to, self::ORDER, true);
        for ($i = 0; $i <= $upto; $i++) {
            $key = self::STAMP[self::ORDER[$i]];
            if (empty($lead[$key])) $out[$key] = $now;
        }
        return $out;
    }

    /** Moves a lead to QUOTED or WON inside the caller's transaction, with the STATUS_CHANGE row the timeline shows. */
    public static function advanceLead(Orm $tx, string $leadId, string $to, string $userId, string $note): ?array
    {
        $lead = $tx->lead->findUnique(['where' => ['id' => $leadId]]);
        if (!$lead) return null;
        if ($lead['status'] === 'WON') return $lead;
        if ($to === 'QUOTED' && $lead['status'] === 'QUOTED') return $lead;
        $updated = $tx->lead->update([
            'where' => ['id' => $leadId],
            'data' => ['status' => $to] + self::stageStamps($lead, $to) + ($lead['status'] === 'LOST' ? ['lostAt' => null, 'lostReason' => null] : []),
        ]);
        $tx->marketingActivity->create(['data' => [
            'kind' => 'STATUS_CHANGE', 'userId' => $userId, 'leadId' => $leadId, 'customerId' => $lead['customerId'],
            'occurredAt' => Orm::now(), 'fromStatus' => $lead['status'], 'toStatus' => $to, 'notes' => $note,
        ]]);
        return $updated;
    }
}
